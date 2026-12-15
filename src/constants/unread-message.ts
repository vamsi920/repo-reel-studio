/**
 * Start of the message that asks the agent to answer one it never read (see
 * `lib/agent/unread-message.ts`). Addressed to the agent, hidden in the chat.
 */
export const UNREAD_MESSAGE_PREFIX = "[unread-message] ";

export const UNREAD_MESSAGE_PROMPT = `${UNREAD_MESSAGE_PREFIX}The previous message arrived while you were already writing your last reply, so that reply did not take it into account. Act on it now.`;
