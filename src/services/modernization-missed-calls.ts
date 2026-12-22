import { MODERNIZATION_RESULT_PREFIX } from "#/constants/modernization-control";
import { isModernizationControlActionEvent } from "#/types/agent-server/type-guards";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import {
  NO_PROJECT_REPLY_MAX_AGE_MS,
  isFreshAction,
} from "#/services/studio-action-freshness";
import { settledStudioCallIds } from "#/services/studio-call-receipts";
import {
  findProjectForConversation,
  handleModernizationControlAction,
  type DispatchContext,
} from "#/services/modernization-control";

/**
 * Catch-up for modernization_control calls the page never handled (BF-399):
 * a reload during a call, or calls made in the seconds before the socket
 * opened, reach the page only through the loaded history, which the socket
 * never dispatches. The agent then believed its plan was recorded while the
 * studio showed nothing, and the run stalled.
 *
 * Every recent call no receipt has answered is dispatched in history order.
 * Calls older than the dispatcher's history window are left alone (opening
 * an old project must not wake its agent); the Continue button covers those.
 * Safe to call repeatedly: the dispatcher runs each call at most once per tab.
 */
export async function replayMissedModernizationCalls(
  events: readonly OpenHandsEvent[],
  context: Omit<DispatchContext, "actionId" | "actionAt">,
): Promise<string[]> {
  if (!findProjectForConversation(context.conversationId)) return [];
  const settled = settledStudioCallIds(
    events,
    isModernizationControlActionEvent,
    MODERNIZATION_RESULT_PREFIX,
  );
  const now = (context.now ?? Date.now)();
  const replayed: string[] = [];
  const runs: Promise<void>[] = [];
  for (const event of events) {
    if (
      isModernizationControlActionEvent(event) &&
      // `log` lines have no receipt by design.
      event.action?.command !== "log" &&
      !settled.has(String(event.id)) &&
      isFreshAction(event.timestamp, now, NO_PROJECT_REPLY_MAX_AGE_MS)
    ) {
      // Queued synchronously, in history order: the dispatcher runs one call
      // at a time per conversation, so set_plan lands before the
      // update_progress after it, and before any live call queued next.
      runs.push(
        handleModernizationControlAction(event.action, {
          ...context,
          actionId: String(event.id),
          actionAt: event.timestamp,
        }),
      );
      replayed.push(String(event.id));
    }
  }
  await Promise.all(runs);
  return replayed;
}

/**
 * Live path: a call that arrives on the socket is dispatched only after any
 * earlier call the page missed. Otherwise a live set_plan ran before the
 * record_discovery the agent made before the socket opened, and was refused.
 */
export function dispatchLiveModernizationCall(
  event: OpenHandsEvent,
  history: readonly OpenHandsEvent[],
  context: Omit<DispatchContext, "actionId" | "actionAt">,
): Promise<void> {
  if (!isModernizationControlActionEvent(event)) return Promise.resolve();
  const id = String(event.id);
  const at = history.findIndex((e) => String(e.id) === id);
  const earlier = (at >= 0 ? history.slice(0, at) : history).filter(
    (e) => String(e.id) !== id,
  );
  const caughtUp = replayMissedModernizationCalls(earlier, context);
  const live = handleModernizationControlAction(event.action, {
    ...context,
    actionId: id,
    actionAt: event.timestamp,
  });
  return Promise.all([caughtUp, live]).then(() => undefined);
}
