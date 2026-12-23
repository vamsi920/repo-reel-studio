import { pauseConversation } from "#/hooks/mutation/conversation-mutation-utils";
import { newBotId } from "#/lib/bots/model";
import { useBotsStore } from "#/stores/bots-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";

/**
 * Stops a working bot that has spent its budget.
 *
 * The dispatcher refuses its studio actions, but most of a bot's work happens
 * in its own terminal, which never asks the studio: a bot with a $0.30 budget
 * went on editing files and spending for as long as its job lasted.
 *
 * @spec NB-006 — Budget
 */

/**
 * What a bot may spend past its budget each time it is woken again, as a share
 * of it: enough to answer the person who wrote to it, not to go on working.
 */
export const OVER_BUDGET_REPLY_SHARE = 0.1;

/** What each chat had cost when its bot was last stopped (0: never). */
const stoppedAt = new Map<string, number>();

/** Returns whether the bot was stopped. */
export async function stopWhenOverBudget(
  botId: string,
  conversationId: string,
  status: string | null | undefined,
  costUsd: number | null,
): Promise<boolean> {
  const budget = useBotsStore.getState().bots[botId]?.budgetUsd ?? null;
  if (budget === null || costUsd === null || costUsd < budget) return false;
  if (status !== ExecutionStatus.RUNNING) return false;
  const before = stoppedAt.get(conversationId) ?? 0;
  if (before > 0 && costUsd < before + budget * OVER_BUDGET_REPLY_SHARE)
    return false;
  stoppedAt.set(conversationId, costUsd);
  try {
    await pauseConversation(conversationId);
  } catch {
    // Still working: the next look tries again.
    stoppedAt.set(conversationId, before);
    return false;
  }
  const store = useBotsStore.getState();
  store.setMood(botId, "alert");
  store.appendActivity(botId, {
    id: newBotId("act"),
    at: new Date().toISOString(),
    kind: "refused",
    text: `Budget of $${budget} is spent; stopped working`,
  });
  return true;
}
