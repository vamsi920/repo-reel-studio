import {
  BOT_CHECK_IN_PREFIX,
  BOT_RESULT_PREFIX,
} from "#/constants/bot-control";
import { BOT_CONTINUE_MESSAGE } from "#/services/bot-control";
import { LLM_RECOVERY_MESSAGE } from "#/lib/llm-recovery";
import { isMessageEvent } from "#/types/agent-server/type-guards";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { parseMessageFromEvent } from "#/components/conversation-events/chat/event-content-helpers/parse-message-from-event";

/**
 * Receipts the studio posts back to a bot ("[neobot result] {...}") are
 * plumbing: the deck already showed the outcome. Hide them, the runtime's
 * own nudges and the page's continue message from the bot's transcript.
 */
export function isBotReceiptEvent(event: OpenHandsEvent): boolean {
  if (!isMessageEvent(event)) return false;
  if (event.source === "environment") return true;
  const text = parseMessageFromEvent(event).trim();
  if (text === BOT_CONTINUE_MESSAGE || text === LLM_RECOVERY_MESSAGE)
    return true;
  return [BOT_RESULT_PREFIX, BOT_CHECK_IN_PREFIX].some((prefix) =>
    text.startsWith(prefix.trim()),
  );
}
