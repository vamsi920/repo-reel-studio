import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import type {
  ConversationErrorEvent,
  ServerErrorEvent,
} from "#/types/agent-server/core/events/conversation-state-event";
import {
  isConversationErrorEvent,
  isConversationStateUpdateEvent,
  isServerErrorEvent,
} from "#/types/agent-server/type-guards";

/**
 * The error a conversation is still stopped on, or null when the run moved on
 * after its last error (or never had one). State updates other than the
 * execution status (stats, message ids) say nothing about recovery, and the
 * runtime may report `error` again after the error event itself.
 */
export function findUnresolvedConversationError(
  events: readonly OpenHandsEvent[],
): ConversationErrorEvent | ServerErrorEvent | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (isConversationErrorEvent(event) || isServerErrorEvent(event)) {
      return event;
    }
    const saysNothing =
      isConversationStateUpdateEvent(event) &&
      (event.key !== "execution_status" ||
        event.value === ExecutionStatus.ERROR);
    if (!saysNothing) return null;
  }
  return null;
}
