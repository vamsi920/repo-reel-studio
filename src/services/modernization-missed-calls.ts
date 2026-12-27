import { MODERNIZATION_RESULT_PREFIX } from "#/constants/modernization-control";
import { isModernizationControlActionEvent } from "#/types/agent-server/type-guards";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { unansweredCallAge } from "#/services/studio-action-freshness";
import {
  hasIdentifiedReceipts,
  settledStudioCallIds,
} from "#/services/studio-call-receipts";
import { recordOnlyPoster } from "#/services/client-tool-receipts";
import {
  findProjectForConversation,
  handleModernizationControlAction,
  withNextStep,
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
 * An older one (the tab was frozen in the background, the laptop slept, the
 * page was closed for more than ten minutes: BF-560) is applied too, so the
 * studio shows the plan, progress and questions the agent really made, but
 * its receipt is recorded without starting the agent: opening an old project
 * must not wake it or spend. The agent reads those receipts on its next run
 * (a card answer, Continue). Only in conversations whose receipts name their
 * calls; older ones keep the "history is never answered" rule.
 * Safe to call repeatedly: the dispatcher runs each call at most once per tab,
 * and a recorded receipt settles the call for every later visit.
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
  const lateAllowed = hasIdentifiedReceipts(
    events,
    MODERNIZATION_RESULT_PREFIX,
  );
  const recordOnly = recordOnlyPoster(context.conversationId!, withNextStep);
  const replayed: string[] = [];
  const runs: Promise<void>[] = [];
  for (const event of events) {
    if (
      !isModernizationControlActionEvent(event) ||
      // `log` lines have no receipt by design.
      event.action?.command === "log" ||
      settled.has(String(event.id))
    )
      continue;
    const age = unansweredCallAge(event.timestamp, now, lateAllowed);
    if (age === "history") continue;
    // Queued synchronously, in history order: the dispatcher runs one call
    // at a time per conversation, so set_plan lands before the
    // update_progress after it, and before any live call queued next.
    runs.push(
      handleModernizationControlAction(event.action, {
        ...context,
        actionId: String(event.id),
        actionAt: event.timestamp,
        ...(age === "late" ? { lateReplay: true, postResult: recordOnly } : {}),
      }),
    );
    replayed.push(String(event.id));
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
