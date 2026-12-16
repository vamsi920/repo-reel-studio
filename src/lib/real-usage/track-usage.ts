/**
 * Turns a raw metrics snapshot into a recorded usage event: diffs it against
 * what was last seen for this conversation, and if there's a genuine
 * increment, writes it to the local store (instant, always available) and
 * fire-and-forgets it to Supabase (durable, cross-tab).
 *
 * Framework-agnostic on purpose -- the caller (a hook subscribed to
 * `metrics-store`) supplies the identity (workspace, conversation, model);
 * this module only knows how to diff and where to put the result.
 */
import {
  resolveRegisteredWorkspaceId,
  usageRepository,
} from "#/lib/data-platform";
import useRealUsageStore from "#/stores/real-usage-store";

import { diffCost, diffUsageSnapshot } from "./diff-usage";
import type { LlmUsageSnapshot, RealUsageEvent } from "./types";
import {
  highest,
  readBaseline,
  resetUsageBaselines,
  sumEvents,
  writeBaseline,
} from "./usage-baselines";
import { usageEventFromRow } from "./usage-event-row";

const NO_USAGE: LlmUsageSnapshot = {
  promptTokens: 0,
  completionTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

function newEventId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID)
    return crypto.randomUUID();
  return `usage-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export interface TrackUsageInput {
  workspaceId: string | null;
  /** Where the workspace is, which is what registers it in the database. */
  backendId: string | null;
  workspacePath: string | null;
  /** Null outside a conversation route -- nothing to track without one. */
  conversationId: string | null;
  cost: number | null;
  usage: LlmUsageSnapshot | null;
  model: string | null;
}

function recordedEvents(conversationId: string): RealUsageEvent[] {
  return Object.values(useRealUsageStore.getState().eventsByWorkspace)
    .flat()
    .filter((event) => event.conversationId === conversationId);
}

/**
 * This browser has never seen the conversation, but another one may have
 * recorded part of it already. Takes over those rows and leaves only what is
 * missing, so the same spend is never in the database twice.
 *
 * Returns null when there is nothing left to post, or when the database could
 * not say what it holds -- the local record stays either way.
 */
async function withoutAlreadyRecorded(
  event: RealUsageEvent,
  registeredId: string,
): Promise<RealUsageEvent | null> {
  const rows = await usageRepository.listConversationEvents(
    registeredId,
    event.conversationId ?? "",
  );
  if (!rows) return null;
  const known = rows.map((row) => usageEventFromRow(row, event.workspaceId));
  const recorded = sumEvents(known);
  if (!recorded) return event;

  const usage = diffUsageSnapshot(recorded.usage, event.usage);
  const costUsd = diffCost(recorded.cost, event.costUsd);
  const rest =
    usage || costUsd !== null
      ? { ...event, usage: usage ?? NO_USAGE, costUsd }
      : null;
  useRealUsageStore
    .getState()
    .replaceEvent(event.workspaceId, event.id, rest ? [...known, rest] : known);
  return rest;
}

async function postEvent(
  event: RealUsageEvent,
  location: { backendId: string; path: string },
  isFirstSight: boolean,
): Promise<void> {
  const registeredId = await resolveRegisteredWorkspaceId(location);
  if (!registeredId) return;

  const toPost = isFirstSight
    ? await withoutAlreadyRecorded(event, registeredId)
    : event;
  if (!toPost) return;

  const remoteId = await usageRepository.recordEvent({
    workspaceId: registeredId,
    source: "conversation",
    runId: toPost.conversationId ?? undefined,
    costUsd: toPost.costUsd ?? undefined,
    tokens: { ...toPost.usage, model: toPost.model },
  });
  if (remoteId) {
    useRealUsageStore
      .getState()
      .patchEventId(event.workspaceId, event.id, remoteId);
  }
}

/**
 * One post at a time per conversation: the first one may compare itself with
 * what the database already holds, and a later increment must not be in there.
 */
const postQueues = new Map<string, Promise<void>>();

function enqueuePost(conversationId: string, post: () => Promise<void>): void {
  const previous = postQueues.get(conversationId) ?? Promise.resolve();
  const next = previous.then(post).catch((): void => undefined);
  postQueues.set(conversationId, next);
  void next.then(() => {
    if (postQueues.get(conversationId) === next) {
      postQueues.delete(conversationId);
    }
  });
}

/**
 * Call on every `metrics-store` change. No-ops silently whenever there is
 * nothing to attribute the usage to (no workspace, no conversation, no
 * usage payload yet) or nothing new happened since the last call.
 *
 * Usage is cumulative per conversation, so each conversation is diffed against
 * its own saved totals (`usage-baselines.ts`), never against another one's.
 */
export function trackRealUsage(input: TrackUsageInput): void {
  const { workspaceId, conversationId, usage, cost } = input;
  if (!workspaceId || !conversationId || !usage) return;

  const current = { usage, cost };
  const saved = readBaseline(conversationId);
  // No saved totals but recorded events: a conversation from before totals
  // were saved, or one that dropped off the bounded list.
  const previous = saved ?? sumEvents(recordedEvents(conversationId));
  const usageDelta = diffUsageSnapshot(previous?.usage, usage);
  const costDelta = diffCost(previous?.cost, cost);

  // Only saved totals can be higher than the truth's latest snapshot for a
  // good reason (an out-of-date snapshot). A recorded sum can be too high
  // because reloads used to record the same usage twice: start from the truth.
  if (!saved || usageDelta || costDelta !== null) {
    writeBaseline(conversationId, saved ? highest(saved, current) : current);
  }

  if (!usageDelta && costDelta === null) return;

  const event: RealUsageEvent = {
    id: newEventId(),
    workspaceId,
    conversationId,
    at: new Date().toISOString(),
    costUsd: costDelta,
    usage: usageDelta ?? NO_USAGE,
    model: input.model,
  };

  useRealUsageStore.getState().recordUsageEvent(event);

  const { backendId, workspacePath: path } = input;
  if (!backendId || !path) return;
  enqueuePost(conversationId, () =>
    postEvent(event, { backendId, path }, previous === null),
  );
}

/** Test-only. */
export function resetUsageTracking(): void {
  postQueues.clear();
  resetUsageBaselines();
}
