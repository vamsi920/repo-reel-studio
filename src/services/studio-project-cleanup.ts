import { pauseConversation } from "#/hooks/mutation/conversation-mutation-utils";

/**
 * Stop the agent of a studio project the user just deleted (Neo ME, Synth,
 * Neo Test). Without this the agent kept running and spending with no studio
 * page left to pause it. Best effort, reversible: the chat and its files stay,
 * and it can be resumed from the conversation list.
 */
export async function stopDeletedProjectAgent(
  conversationId: string | null | undefined,
): Promise<void> {
  if (!conversationId) return;
  await pauseConversation(conversationId).catch(() => {});
}
