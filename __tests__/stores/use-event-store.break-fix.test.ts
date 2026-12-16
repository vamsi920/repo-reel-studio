import { beforeEach, describe, expect, it } from "vitest";
import { useEventStore } from "#/stores/use-event-store";
import {
  ActionEvent,
  MessageEvent,
  ObservationEvent,
  SecurityRisk,
} from "#/types/agent-server/core";
import { StreamingDeltaEvent } from "#/types/agent-server/core/events/streaming-delta-event";

const makeAction = (id: string, timestamp: string): ActionEvent => ({
  id,
  timestamp,
  source: "agent",
  thought: [],
  thinking_blocks: [],
  action: {
    kind: "ExecuteBashAction",
    command: "echo hello",
    is_input: false,
    timeout: null,
    reset: false,
  },
  tool_name: "execute_bash",
  tool_call_id: `call-${id}`,
  tool_call: {
    id: `call-${id}`,
    type: "function",
    function: { name: "execute_bash", arguments: "{}" },
  },
  llm_response_id: "response-1",
  security_risk: SecurityRisk.UNKNOWN,
});

const makeObservation = (
  id: string,
  actionId: string,
  timestamp: string,
): ObservationEvent => ({
  id,
  timestamp,
  source: "environment",
  tool_name: "execute_bash",
  tool_call_id: `call-${actionId}`,
  observation: {
    kind: "ExecuteBashObservation",
    content: [{ type: "text", text: "hello\n" }],
    command: "echo hello",
    exit_code: 0,
    error: false,
    timeout: false,
    metadata: {
      exit_code: 0,
      pid: 1,
      username: "user",
      hostname: "localhost",
      working_dir: "/w",
      py_interpreter_path: null,
      prefix: "",
      suffix: "",
    },
  },
  action_id: actionId,
});

const makeMessage = (
  id: string,
  source: "user" | "agent",
  text: string,
  timestamp: string,
): MessageEvent => ({
  id,
  timestamp,
  source,
  llm_message: {
    role: source === "user" ? "user" : "assistant",
    content: [{ type: "text", text }],
  },
  activated_microagents: [],
  extended_content: [],
});

const makeDelta = (
  id: string,
  content: string,
  timestamp: string,
): StreamingDeltaEvent => ({
  id,
  timestamp,
  source: "agent",
  kind: "StreamingDeltaEvent",
  content,
  reasoning_content: null,
});

describe("useEventStore (break-fix)", () => {
  beforeEach(() => {
    useEventStore.getState().clearEventsForConversation("conv-1");
  });

  it("supersedes an action with its observation when the action arrives in an older page", () => {
    // Arrange: the tail page ends with the observation; its action is the
    // 51st-newest event and only arrives when the user scrolls up.
    const action = makeAction("a-1", "2026-01-01T00:00:01.000000");
    const observation = makeObservation(
      "o-1",
      "a-1",
      "2026-01-01T00:00:02.000000",
    );
    useEventStore.getState().addEvents([observation]);

    // Act
    useEventStore.getState().addEvents([action]);

    // Assert: the completed action must not render as a second, forever-running card.
    expect(useEventStore.getState().uiEvents.map((e) => e.id)).toEqual(["o-1"]);
  });

  it("does not strip the live streamed reply when an older agent message is backfilled", () => {
    // Arrange: a turn is streaming live.
    const { addEvent, addEvents } = useEventStore.getState();
    addEvent(
      makeMessage(
        "u-2",
        "user",
        "second question",
        "2026-01-01T00:10:00.000000",
      ),
    );
    addEvent(
      makeDelta("d-1", "Streaming answer", "2026-01-01T00:10:01.000000"),
    );

    // Act: the user scrolls up and an older page with an earlier agent reply lands.
    addEvents([
      makeMessage("m-old", "agent", "old answer", "2026-01-01T00:00:01.000000"),
    ]);

    // Assert: the live delta is still rendered.
    expect(useEventStore.getState().uiEvents.map((e) => e.id)).toContain("d-1");
  });

  it("orders events chronologically when ISO timestamps differ only in fractional precision", () => {
    // Arrange: same second, one with and one without fractional part (UTC 'Z').
    const later = makeMessage(
      "later",
      "agent",
      "later",
      "2026-01-01T00:00:00.500Z",
    );
    const earlier = makeMessage(
      "earlier",
      "user",
      "earlier",
      "2026-01-01T00:00:00Z",
    );

    // Act
    useEventStore.getState().addEvents([later, earlier]);

    // Assert
    expect(useEventStore.getState().events.map((e) => e.id)).toEqual([
      "earlier",
      "later",
    ]);
  });
});

describe("order of parallel steps", () => {
  beforeEach(() => useEventStore.getState().clearEvents());

  it("shows parallel results in the order the agent asked for them, not the order they finished", () => {
    const { addEvents } = useEventStore.getState();

    addEvents([
      makeAction("page", "2026-01-01T00:00:01.000Z"),
      makeAction("notes", "2026-01-01T00:00:02.000Z"),
      makeObservation("notes-done", "notes", "2026-01-01T00:00:03.000Z"),
      makeObservation("page-done", "page", "2026-01-01T00:00:04.000Z"),
    ]);

    expect(useEventStore.getState().uiEvents.map((event) => event.id)).toEqual([
      "page-done",
      "notes-done",
    ]);
  });

  it("falls back to its own time when the action is not loaded", () => {
    const { addEvents } = useEventStore.getState();

    addEvents([
      makeMessage("later", "user", "hi", "2026-01-01T00:00:05.000Z"),
      makeObservation("orphan", "gone", "2026-01-01T00:00:04.000Z"),
    ]);

    expect(useEventStore.getState().uiEvents.map((event) => event.id)).toEqual([
      "orphan",
      "later",
    ]);
  });
});
