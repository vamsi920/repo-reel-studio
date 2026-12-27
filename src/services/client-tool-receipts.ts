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

/**
 * Receipts on their way out, kept in this browser until the runtime has
 * them (BF-572). The studios mark a call done for the browser as soon as it
 * has run, so two tabs never run it twice; a receipt still in flight when the
 * tab closed (or still refused after the last try) was then lost for good:
 * the next page's catch-up skipped the call as done, and the agent never
 * heard the answer. Only receipts that name their call (`action_id`) are
 * kept, so the history can tell whether one arrived after all.
 */
const OUTBOX_KEY = "neodevex-receipt-outbox";
const OUTBOX_MAX = 100;
/** Younger entries may still be on their way from another tab. */
export const OUTBOX_MIN_AGE_MS = 15_000;
/** Older entries are dropped: the late catch-up stops at seven days too. */
const OUTBOX_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

interface OutboxEntry {
  key: string;
  conversationId: string;
  actionId: string;
  text: string;
  at: number;
}

function readOutbox(): OutboxEntry[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]");
    return Array.isArray(saved)
      ? (saved as OutboxEntry[]).filter(
          (entry) =>
            entry &&
            typeof entry.key === "string" &&
            typeof entry.text === "string" &&
            typeof entry.conversationId === "string",
        )
      : [];
  } catch {
    return [];
  }
}

function writeOutbox(entries: OutboxEntry[]): void {
  try {
    localStorage.setItem(
      OUTBOX_KEY,
      JSON.stringify(entries.slice(-OUTBOX_MAX)),
    );
  } catch {
    // Storage full or blocked: delivery still tries as before.
  }
}

function removeFromOutbox(key: string): void {
  const entries = readOutbox();
  if (entries.some((entry) => entry.key === key))
    writeOutbox(entries.filter((entry) => entry.key !== key));
}

const ACTION_ID_PATTERN = /"action_id":"([^"\\]+)"/;

/** Posts a receipt, trying again when the request is refused. Never throws. */
export async function deliverReceipt(
  conversationId: string,
  text: string,
  attempt = 0,
  options: DeliverReceiptOptions = {},
  outboxKey?: string,
): Promise<void> {
  let key = outboxKey;
  if (attempt === 0 && key === undefined) {
    const actionId = ACTION_ID_PATTERN.exec(text)?.[1];
    if (actionId) {
      key = `${conversationId}:${actionId}:${Date.now()}:${Math.random()}`;
      writeOutbox([
        ...readOutbox(),
        { key, conversationId, actionId, text, at: Date.now() },
      ]);
    }
  }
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
    if (key) removeFromOutbox(key);
  } catch {
    // After the last try the outbox keeps it for the next page load.
    if (attempt >= RECEIPT_RETRY_DELAYS_MS.length) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, RECEIPT_RETRY_DELAYS_MS[attempt]);
    });
    await deliverReceipt(conversationId, text, attempt + 1, options, key);
  }
}

/**
 * Sends the receipts a closed or offline page never delivered (BF-572),
 * once the catch-up has the conversation's history: a receipt whose call
 * already has one in the history is dropped, the rest are recorded without
 * starting the agent (opening a project never spends), which reads them on
 * its next run. Returns how many were sent.
 */
export async function flushReceiptOutbox(
  conversationId: string,
  history: readonly OpenHandsEvent[],
  receiptPrefix: string,
  now: number = Date.now(),
): Promise<number> {
  const mine = readOutbox().filter(
    (entry) =>
      entry.conversationId === conversationId &&
      entry.text.startsWith(receiptPrefix.trimStart()),
  );
  if (mine.length === 0) return 0;
  const delivered = new Set<string>();
  history.forEach((event) => {
    if (!isMessageEvent(event) || event.source !== "user") return;
    const said = event.llm_message.content
      .map((part) => ("text" in part ? part.text : ""))
      .join("");
    if (!said.startsWith(receiptPrefix.trimStart())) return;
    const id = ACTION_ID_PATTERN.exec(said)?.[1];
    if (id) delivered.add(id);
  });
  let sent = 0;
  for (const entry of mine) {
    const age = now - entry.at;
    if (age < OUTBOX_MIN_AGE_MS) continue;
    removeFromOutbox(entry.key);
    if (delivered.has(entry.actionId) || age > OUTBOX_MAX_AGE_MS) continue;
    delivered.add(entry.actionId);
    sent += 1;
    await deliverReceipt(conversationId, entry.text, 0, { run: false });
  }
  return sent;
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
