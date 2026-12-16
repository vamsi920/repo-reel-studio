import { BaseEvent } from "../base/event";

// Pause event - indicates that agent execution was paused by user request
export interface PauseEvent extends BaseEvent {
  kind?: "PauseEvent";

  /**
   * The source is always "user" for pause events
   */
  source: "user";
}

// Interrupt event - the user stopped the agent in the middle of a step. The
// step's action gets an AgentErrorEvent and never an observation.
export interface InterruptEvent extends BaseEvent {
  source: "user";
  kind: "InterruptEvent";
}
