import type { OpenHandsEvent } from "#/types/agent-server/core";
import {
  isActionEvent,
  isInterruptionEvent,
  isObservationEvent,
} from "#/types/agent-server/type-guards";

/**
 * Ids of the actions a pause cut short: no observation ever came and the run
 * was interrupted after them. The runtime sends an `InterruptEvent` (or a
 * `PauseEvent` when nothing was in flight) and answers the action with an
 * `AgentErrorEvent`, never an observation, so without this such a step reads
 * as still running for ever.
 */
export function findInterruptedActionIds(
  events: readonly OpenHandsEvent[],
): ReadonlySet<string> {
  const open = new Set<string>();
  const interrupted = new Set<string>();
  for (const event of events) {
    if (isActionEvent(event)) {
      open.add(event.id);
    } else if (isObservationEvent(event)) {
      open.delete(event.action_id);
      interrupted.delete(event.action_id);
    } else if (isInterruptionEvent(event)) {
      open.forEach((id) => interrupted.add(id));
      open.clear();
    }
  }
  return interrupted;
}
