import { isMessageEvent } from "#/types/agent-server/type-guards";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { parseMessageFromEvent } from "#/components/conversation-events/chat/event-content-helpers/parse-message-from-event";

/**
 * Which studio client-tool calls in a conversation's history were answered
 * (BF-399). Shared by the Neo ME, Synth, Test and Bots catch-ups.
 *
 * A studio applies a call only when it arrives on the live socket. Calls the
 * agent made while the page was reloading, closed, or not yet connected (a
 * warm server answers the first calls in the same second the conversation
 * starts) reach the page only through the loaded history, and the catch-up
 * has to tell them apart from calls already answered.
 *
 * Every receipt a dispatcher posts names the call it answers (`action_id`),
 * so the match is exact. "The agent did something after the call" is not
 * proof: client tools are fire-and-forget, so the agent always moves on, and
 * that rule silently dropped every call made before the socket opened.
 *
 * Conversations from before receipts carried ids (some receipts, none with an
 * id) keep the old rule: a call is settled once a receipt or any later agent
 * event follows it, so opening an old project never re-answers its history.
 */

/** The `action_id` a receipt names, `""` for a receipt without one, or null. */
export function receiptActionId(
  event: OpenHandsEvent,
  prefix: string,
): string | null {
  if (!isMessageEvent(event) || event.source !== "user") return null;
  const text = parseMessageFromEvent(event).trimStart();
  if (!text.startsWith(prefix.trimStart())) return null;
  try {
    const payload = JSON.parse(text.slice(prefix.trimStart().length));
    const id =
      payload && typeof payload === "object"
        ? (payload as { action_id?: unknown }).action_id
        : undefined;
    return typeof id === "string" ? id : "";
  } catch {
    return "";
  }
}

/** Adds the answered call's id to a receipt payload when it is known. */
export function withActionId(
  payload: Record<string, unknown>,
  actionId: string | undefined,
): Record<string, unknown> {
  return actionId ? { ...payload, action_id: actionId } : payload;
}

/**
 * True when at least one receipt in the history names the call it answers,
 * so a call without a matching receipt was really never answered (BF-560).
 */
export function hasIdentifiedReceipts(
  events: readonly OpenHandsEvent[],
  receiptPrefix: string,
): boolean {
  return events.some((event) => Boolean(receiptActionId(event, receiptPrefix)));
}

export function settledStudioCallIds(
  events: readonly OpenHandsEvent[],
  isCall: (event: OpenHandsEvent) => boolean,
  receiptPrefix: string,
): Set<string> {
  const answered = new Set<string>();
  let receipts = 0;
  events.forEach((event) => {
    const id = receiptActionId(event, receiptPrefix);
    if (id === null) return;
    receipts += 1;
    if (id) answered.add(id);
  });
  const legacy = receipts > 0 && answered.size === 0;
  if (!legacy) {
    const settled = new Set<string>();
    events.forEach((event) => {
      if (isCall(event) && answered.has(String(event.id)))
        settled.add(String(event.id));
    });
    return settled;
  }
  const settled = new Set<string>();
  let answeredLater = false;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (isCall(event)) {
      if (answeredLater) settled.add(String(event.id));
    } else if (
      receiptActionId(event, receiptPrefix) !== null ||
      event.source === "agent"
    ) {
      answeredLater = true;
    }
  }
  return settled;
}
