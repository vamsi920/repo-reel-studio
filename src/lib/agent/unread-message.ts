import { UNREAD_MESSAGE_PREFIX } from "#/constants/unread-message";
import { buildResponseMetrics } from "#/components/features/thinking-graph/step-metrics";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { isMessageEvent } from "#/types/agent-server/type-guards";
import { agentServerTimestampMs } from "#/utils/agent-server-timestamp";

/** Older messages belong to a past visit; opening a chat must not spend. */
export const UNREAD_MESSAGE_WINDOW_MS = 120_000;

/**
 * The id of the newest user message the agent finished without reading, or
 * null. The agent server ends a run as soon as the agent finishes, even when a
 * message landed while that last reply was already being written, and nothing
 * starts another run for it.
 *
 * Measured, not guessed: the runtime reports how long each model call took, so
 * a reply's start is its timestamp minus that. A message is unread only when
 * every reply after it had started before it landed. An unmeasured reply
 * (no response id or latency) counts as having read it.
 */
export function unreadUserMessageId(
  events: readonly OpenHandsEvent[],
  now: number,
): string | null {
  let index = events.length - 1;
  while (index >= 0) {
    const event = events[index];
    if (isMessageEvent(event) && event.source === "user") break;
    index -= 1;
  }
  const message = events[index];
  if (!message || !isMessageEvent(message)) return null;
  const isOwnPrompt = message.llm_message.content.some(
    (part) => "text" in part && part.text.startsWith(UNREAD_MESSAGE_PREFIX),
  );
  if (isOwnPrompt) return null;

  const landedAt = agentServerTimestampMs(message.timestamp ?? "");
  if (!(now - landedAt <= UNREAD_MESSAGE_WINDOW_MS)) return null;

  const replies = events
    .slice(index + 1)
    .filter(
      (event) =>
        event.source === "agent" &&
        (isMessageEvent(event) || "llm_response_id" in event),
    );
  if (replies.length === 0) return null;

  const metrics = buildResponseMetrics(events);
  const allStartedBefore = replies.every((event) => {
    const responseId =
      "llm_response_id" in event ? String(event.llm_response_id) : "";
    const latencyMs = metrics.get(responseId)?.latencyMs;
    if (latencyMs === undefined) return false;
    return agentServerTimestampMs(event.timestamp ?? "") - latencyMs < landedAt;
  });
  return allStartedBefore ? String(message.id) : null;
}
