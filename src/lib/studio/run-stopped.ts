import type { OpenHandsEvent } from "#/types/agent-server/core";
import { agentClosingText, handsTurnToUser } from "./turn-handoff";

/** Conversation states in which the agent does nothing until it is told to. */
const STOPPED_EXECUTION_STATUSES = new Set([
  "idle",
  "finished",
  "error",
  "stuck",
  "paused",
]);

export function agentHasStopped(
  executionStatus: string | null | undefined,
): boolean {
  return (
    Boolean(executionStatus) && STOPPED_EXECUTION_STATUSES.has(executionStatus!)
  );
}

/**
 * Whether the agent stopped while it was asking the user something in plain
 * words: its question is the way on, so no "it stopped" notice is needed.
 */
export function stoppedToAsk(
  executionStatus: string | null | undefined,
  events: readonly OpenHandsEvent[],
): boolean {
  return (
    (executionStatus === "idle" || executionStatus === "finished") &&
    handsTurnToUser(agentClosingText(events))
  );
}

/**
 * Sent when the runtime's repetition detector ended the run: a plain
 * "continue" would only repeat what got it stopped.
 */
export const STUDIO_STUCK_MESSAGE =
  "The runtime stopped you for repeating the same action. Do not repeat it: call describe, read what the last receipt or command said, change approach, then continue with the next step.";

/** Sent by the Continue button of a studio whose agent stopped too early. */
export const STUDIO_CONTINUE_AFTER_STOP_MESSAGE =
  "You stopped before the work was complete. Call describe first: the studio may not have recorded what you did while it was not listening. Then continue with the next step until a card needs me or complete succeeds.";
