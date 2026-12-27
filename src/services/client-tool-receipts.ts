/**
 * Receipts: how the app answers a client tool.
 *
 * The runtime acknowledges a client tool at once, so the real answer arrives
 * later as a "[... result] {...}" user message. Two things then go wrong
 * without help: the one request carrying the answer is refused, or it lands
 * while the agent is ending its turn ("I'll be back with a question in a
 * moment") and starts no new run. Either way the agent sits idle for good.
 */
import { unreadUserMessageId } from "#/lib/agent/unread-message";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import {
  isActionEvent,
  isMessageEvent,
} from "#/types/agent-server/type-guards";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { agentServerTimestampMs } from "#/utils/agent-server-timestamp";

/** Waits between tries at delivering a receipt. */
export const RECEIPT_RETRY_DELAYS_MS = [1_000, 4_000, 10_000];

/**
 * Studios register checks that say a conversation's run is on hold by the
 * user (Neo ME's Pause, a spend checkpoint). A receipt is an ordinary user
 * message, and a user message starts the agent: delivered during a hold it
 * woke a paused run (break/fix 2026-12-26). While held, receipts are
 * recorded without starting the agent, which reads them when resumed.
 */
type ReceiptHold = (conversationId: string) => boolean;
const receiptHolds = new Set<ReceiptHold>();

export function registerReceiptHold(hold: ReceiptHold): () => void {
  receiptHolds.add(hold);
  return () => {
    receiptHolds.delete(hold);
  };
}

export function isReceiptHeld(conversationId: string): boolean {
  for (const hold of receiptHolds) {
    try {
      if (hold(conversationId)) return true;
    } catch {
      // A broken check never blocks delivery.
    }
  }
  return false;
}

export interface DeliverReceiptOptions {
  /**
   * false records the receipt without starting the agent, whatever the
   * holds say (late catch-up after the tab was away, BF-560).
   */
  run?: boolean;
}

/**
 * A poster that records receipts without starting the agent, for calls the
 * catch-up applies late (BF-560). `wrap` adds the studio's next-step text.
 */
export function recordOnlyPoster(
  conversationId: string,
  wrap: (message: string) => string = (m) => m,
): (message: string) => void {
  return (message: string) => {
    void deliverReceipt(conversationId, wrap(message), 0, { run: false });
  };
}

/** Posts a receipt, trying again when the request is refused. Never throws. */
export async function deliverReceipt(
  conversationId: string,
  text: string,
  attempt = 0,
  options: DeliverReceiptOptions = {},
): Promise<void> {
  try {
    await AgentServerConversationService.sendMessage(
      conversationId,
      {
        role: "user",
        content: [{ type: "text", text }],
      },
      null,
      // Checked on every try: a Resume between tries lets it run again.
      { run: options.run !== false && !isReceiptHeld(conversationId) },
    );
  } catch {
    // After the last try the screen still shows the outcome.
    if (attempt >= RECEIPT_RETRY_DELAYS_MS.length) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, RECEIPT_RETRY_DELAYS_MS[attempt]);
    });
    await deliverReceipt(conversationId, text, attempt + 1, options);
  }
}

/**
 * A reply this soon after a receipt was already being written when the
 * receipt landed, so the agent has not read it.
 */
const IN_FLIGHT_REPLY_MS = 4_000;
/** Older receipts belong to a past visit; opening the page must not spend. */
export const RECEIPT_CONTINUE_WINDOW_MS = 120_000;

export interface ReceiptKind {
  prefix: string;
  /**
   * Receipts the agent may rightly stop on: they wait for the user, or need
   * no reaction once it has replied.
   */
  isSettled: (text: string, replied: boolean) => boolean;
}

/** The id of the newest receipt the agent stopped without acting on, or null. */
export function findUnansweredReceipt(
  events: readonly OpenHandsEvent[],
  now: number,
  { prefix, isSettled }: ReceiptKind,
): string | null {
  let replyAt: number | null = null;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    const said = isMessageEvent(event)
      ? event.llm_message.content
          .map((part) => ("text" in part ? part.text : ""))
          .join("")
      : "";
    if (isMessageEvent(event) && event.source === "user") {
      if (!said.startsWith(prefix)) return null;
      if (isSettled(said, replyAt !== null)) return null;
      const landedAt = agentServerTimestampMs(event.timestamp ?? "");
      const recent = now - landedAt <= RECEIPT_CONTINUE_WINDOW_MS;
      const unread =
        replyAt === null ||
        replyAt - landedAt < IN_FLIGHT_REPLY_MS ||
        // A slow model call can be in flight for longer than that: the
        // runtime reports how long each one took.
        unreadUserMessageId(events, now) === String(event.id);
      return recent && unread ? String(event.id) : null;
    }
    if (isActionEvent(event) && event.action.kind !== "FinishAction")
      return null;
    if (isActionEvent(event) || (said && event.source === "agent"))
      replyAt = agentServerTimestampMs(event.timestamp ?? "");
  }
  return null;
}
