import { useQuery, useQueryClient } from "@tanstack/react-query";
import EventService from "#/api/event-service/event-service.api";
import { useUserConversation } from "#/hooks/query/use-user-conversation";
import { useEventStore } from "#/stores/use-event-store";
import type { OpenHandsEvent } from "#/types/agent-server/core";

/**
 * Number of events to load on the initial REST history fetch and on each
 * subsequent "scroll-up" page. The agent server caps `limit` at 100.
 */
export const INITIAL_HISTORY_PAGE_SIZE = 50;

/** Page size and page limit when catching up on events missed while away. */
const CATCH_UP_PAGE_SIZE = 100;
const MAX_CATCH_UP_PAGES = 20;

export interface ConversationHistoryPage {
  /** Events in chronological (oldest → newest) order. */
  events: OpenHandsEvent[];
  /** True when the server has more events older than this page. */
  hasMore: boolean;
  /** Optional `next_page_id` from the server for keyset pagination. */
  nextPageId: string | null;
}

/**
 * Loads the most recent conversation events via REST. The server query is
 * sorted `TIMESTAMP_DESC` so we can request just the tail of the conversation;
 * we reverse the result to chronological order before handing it to callers.
 *
 * Older events are loaded on demand by `useLoadOlderEvents` once the user
 * scrolls up. The WebSocket then connects with `resend_mode='since'` using
 * the latest event's timestamp so we don't re-receive history we already have.
 */
export const useConversationHistory = (conversationId?: string) => {
  const queryClient = useQueryClient();
  const { data: conversation } = useUserConversation(conversationId ?? null);

  return useQuery<ConversationHistoryPage>({
    queryKey: [
      "conversation-history",
      conversationId,
      // Include the conversation's host + key so a backend swap (or a
      // re-provisioned cloud sandbox with a new URL) re-fetches.
      conversation?.conversation_url ?? null,
      conversation?.session_api_key ?? null,
    ],
    enabled: !!conversationId && !!conversation,
    queryFn: async ({ queryKey }) => {
      if (!conversationId) {
        return { events: [], hasMore: false, nextPageId: null };
      }

      const fetchPage = async (
        limit: number,
        older?: { pageId: string | null; timestampLt?: string },
      ) => {
        // Prefer the server's cursor: paging by timestamp skips the event a
        // runtime stamps just after its own state update (BF-573).
        let olderFilter = {};
        if (older?.pageId) olderFilter = { pageId: older.pageId };
        else if (older?.timestampLt)
          olderFilter = { timestampLt: older.timestampLt };
        const page = await EventService.searchEvents(
          conversationId,
          conversation?.conversation_url ?? null,
          conversation?.session_api_key ?? null,
          {
            limit,
            sortOrder: "TIMESTAMP_DESC",
            ...olderFilter,
          },
        );
        if (!Array.isArray(page.items)) {
          throw new Error(
            "Invalid conversation history response: expected page.items to be an array.",
          );
        }
        return {
          items: page.items,
          nextPageId: page.next_page_id ?? null,
          hasMore: !!page.next_page_id || page.items.length >= limit,
        };
      };

      // Events the chat already shows, or is about to show from the cache.
      const cached =
        queryClient.getQueryData<ConversationHistoryPage>(queryKey);
      const store = useEventStore.getState();
      const knownIds = new Set<string | number | undefined>([
        ...(cached?.events.map((event) => event.id) ?? []),
        ...(store.loadedConversationId === conversationId
          ? store.eventIds
          : []),
      ]);

      let page = await fetchPage(INITIAL_HISTORY_PAGE_SIZE);
      const newestFirst = [...page.items];

      // When more than a page of events arrived while the user was away, the
      // new tail does not reach the events already shown. Nothing else would
      // ever load what lies between: scrolling up starts from the oldest
      // event and the socket resends only what is newer than this tail.
      for (
        let caughtUp = 0;
        knownIds.size > 0 &&
        page.hasMore &&
        caughtUp < MAX_CATCH_UP_PAGES &&
        !page.items.some((event) => knownIds.has(event.id));
        caughtUp += 1
      ) {
        const oldestTimestamp = page.items.at(-1)?.timestamp;
        if (!page.nextPageId && !oldestTimestamp) break;
        page = await fetchPage(CATCH_UP_PAGE_SIZE, {
          pageId: page.nextPageId,
          timestampLt: oldestTimestamp,
        });
        newestFirst.push(...page.items);
      }

      return {
        // Reverse so callers can append in chronological order.
        events: newestFirst.reverse(),
        hasMore: page.hasMore,
        nextPageId: page.nextPageId,
      };
    },
    // Keep the cached page so returning to a conversation renders the
    // last-known discussion instantly (no skeleton). But refetch the tail on
    // mount so events produced while we were away — e.g. an active /goal loop
    // that keeps emitting user + agent turns while we're on another
    // conversation — arrive in one batched REST page instead of being
    // back-filled one event at a time over the WebSocket `since` replay. The
    // cached tail's newest timestamp never advances on its own, so without this
    // refetch every return replays the entire post-first-load history over the
    // socket (and it gets worse the longer the goal has been running).
    //
    // refetchOnWindowFocus is disabled because the WebSocket connection is
    // gated on this query settling (see conversation-websocket-context.tsx); a
    // focus-driven refetch would otherwise needlessly drop and reconnect it.
    staleTime: 0,
    gcTime: 30 * 60 * 1000, // 30 minutes — keep cached data to render instantly on return
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
};
