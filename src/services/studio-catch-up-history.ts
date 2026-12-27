import type { OpenHandsEvent } from "#/types/agent-server/core";
import { hasIdentifiedReceipts } from "#/services/studio-call-receipts";
import { LATE_REPLAY_MAX_AGE_MS } from "#/services/studio-action-freshness";
import { agentServerTimestampMs } from "#/utils/agent-server-timestamp";

/**
 * History the studio catch-ups (Neo ME, Synth, Neo Test, Bots) need to find
 * the calls the agent made while the page was away (BF-570, BF-573).
 *
 * A page load fetches only the newest INITIAL_HISTORY_PAGE_SIZE (50) events.
 * While the page is away nobody posts receipts, so after a real absence
 * (a Neo ME run makes 200+ tool calls an hour) the newest 50 events often
 * hold no receipt at all, and the calls the agent made earlier in the
 * absence are not loaded. The catch-up then either never saw those calls or,
 * with no receipt naming a call in sight, could not tell an unanswered call
 * from an old one and dropped them as history: the plan never moved and the
 * agent's question never showed.
 *
 * The events the chat loaded are not enough either: it pages back by
 * "timestamp older than the oldest event shown", and the runtime writes the
 * state update after a studio call with a timestamp a fraction of a
 * millisecond EARLIER than the call. When a page ends on that update, the
 * call itself is in neither page (seen on the local stack: the agent's
 * "migrate: active" call never reached the studio).
 *
 * So this walks the server's own cursor (`page_id`) from the newest event
 * back until a page holds a receipt that names its call (the page was
 * listening then, so everything older was handled), the conversation's
 * start, events older than the late-replay window, or
 * MAX_CATCH_UP_HISTORY_PAGES pages (1,000 events: an hour-long Neo ME run is
 * about 500-700). The events are used only by the catch-up; the chat keeps
 * its own pagination.
 */

export const CATCH_UP_HISTORY_PAGE_SIZE = 100;
export const MAX_CATCH_UP_HISTORY_PAGES = 10;

export interface HistoryPage {
  /** The page's events, in chronological order. */
  items: OpenHandsEvent[];
  /** Cursor for the next (older) page, or null at the conversation's start. */
  nextPageId: string | null;
}

/** Fetches up to CATCH_UP_HISTORY_PAGE_SIZE events, newest first by page. */
export type SearchHistoryPage = (pageId: string | null) => Promise<HistoryPage>;

function mergeChronological(
  older: readonly OpenHandsEvent[],
  events: readonly OpenHandsEvent[],
): OpenHandsEvent[] {
  const byId = new Map<string, OpenHandsEvent>();
  [...older, ...events].forEach((event) => {
    byId.set(String(event.id), event);
  });
  // Stable sort: equal timestamps keep the order they came in.
  return [...byId.values()].sort(
    (a, b) =>
      agentServerTimestampMs(a.timestamp ?? "") -
      agentServerTimestampMs(b.timestamp ?? ""),
  );
}

async function loadRecent(
  receiptPrefix: string,
  searchPage: SearchHistoryPage,
  now: number,
): Promise<{ recent: OpenHandsEvent[]; failed: boolean }> {
  let recent: OpenHandsEvent[] = [];
  let pageId: string | null = null;
  const seenCursors = new Set<string>();
  for (let page = 0; page < MAX_CATCH_UP_HISTORY_PAGES; page += 1) {
    let result: HistoryPage;
    try {
      result = await searchPage(pageId);
    } catch {
      return { recent, failed: true };
    }
    if (!Array.isArray(result.items) || result.items.length === 0) break;
    recent = mergeChronological(result.items, recent);
    const oldest = result.items[0]?.timestamp;
    if (
      hasIdentifiedReceipts(result.items, receiptPrefix) ||
      !result.nextPageId ||
      seenCursors.has(result.nextPageId) ||
      (oldest && now - agentServerTimestampMs(oldest) > LATE_REPLAY_MAX_AGE_MS)
    )
      break;
    seenCursors.add(result.nextPageId);
    pageId = result.nextPageId;
  }
  return { recent, failed: false };
}

/**
 * Returns `events` merged with the conversation's recent history, back to
 * the last receipt that names its call. Never throws: on a failed request it
 * returns what it has.
 */
export async function extendHistoryToLastReceipt(
  events: readonly OpenHandsEvent[],
  receiptPrefix: string,
  searchPage: SearchHistoryPage,
  now: number = Date.now(),
): Promise<OpenHandsEvent[]> {
  const { recent } = await loadRecent(receiptPrefix, searchPage, now);
  return mergeChronological(recent, events);
}

/**
 * One loader per studio page: the history is fetched once and merged into
 * every later catch-up, which runs again each time the loaded events grow.
 * A failed fetch (runtime still starting) is tried again on the next call.
 */
export function createCatchUpHistoryLoader(
  receiptPrefix: string,
  searchPage: SearchHistoryPage,
  now: () => number = Date.now,
): (events: readonly OpenHandsEvent[]) => Promise<OpenHandsEvent[]> {
  let cached: OpenHandsEvent[] | null = null;
  let pending: Promise<OpenHandsEvent[]> | null = null;
  return async (events) => {
    if (cached === null) {
      pending ??= loadRecent(receiptPrefix, searchPage, now()).then(
        ({ recent, failed }) => {
          if (failed) pending = null;
          else cached = recent;
          return recent;
        },
      );
      const recent = await pending;
      return mergeChronological(recent, events);
    }
    return mergeChronological(cached, events);
  };
}
