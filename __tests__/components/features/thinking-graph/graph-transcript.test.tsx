import { describe, expect, it } from "vitest";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { renderWithProviders } from "test-utils";
import { screen, within } from "@testing-library/react";
import { ChatSurfaceProvider } from "#/context/chat-surface-context";
import { isSynthReceiptEvent } from "#/utils/synth-receipt";
import { SYNTH_RESULT_PREFIX } from "#/constants/synth-control";
import {
  GraphTranscript,
  isTurnOutputEvent,
  splitIntoTurns,
} from "#/components/features/thinking-graph/graph-transcript";

const message = (id: string, role: "user" | "assistant") =>
  ({
    id,
    timestamp: "2026-01-01T00:00:00Z",
    source: role === "user" ? "user" : "agent",
    llm_message: { role, content: [{ type: "text", text: id }] },
  }) as unknown as OpenHandsEvent;

const action = (id: string, kind: string) =>
  ({
    id,
    timestamp: "2026-01-01T00:00:00Z",
    source: "agent",
    thought: [],
    action: { kind, message: "done" },
    tool_name: kind,
    tool_call_id: `call-${id}`,
  }) as unknown as OpenHandsEvent;

describe("splitIntoTurns", () => {
  it("starts a new turn at every user message and keeps a leading turn for older history", () => {
    const turns = splitIntoTurns([
      action("old", "ExecuteBashAction"),
      message("u1", "user"),
      action("a1", "ExecuteBashAction"),
      message("u2", "user"),
      action("a2", "FinishAction"),
    ]);

    expect(turns.map((turn) => turn.events.map((e) => e.id))).toEqual([
      ["old"],
      ["u1", "a1"],
      ["u2", "a2"],
    ]);
  });
});

describe("isTurnOutputEvent", () => {
  it("treats the agent's finish and replies as output, not tool steps", () => {
    expect(isTurnOutputEvent(action("f", "FinishAction"))).toBe(true);
    expect(isTurnOutputEvent(message("r", "assistant"))).toBe(true);
    expect(isTurnOutputEvent(action("b", "ExecuteBashAction"))).toBe(false);
    expect(isTurnOutputEvent(message("u", "user"))).toBe(false);
  });
});

describe("GraphTranscript in a studio", () => {
  it("keeps the steps around a hidden receipt in one turn", () => {
    const events = [
      message("build the data", "user"),
      action("a1", "ExecuteBashAction"),
      message(`${SYNTH_RESULT_PREFIX} {"status":"ok"}`, "user"),
      action("a2", "ExecuteBashAction"),
    ];

    renderWithProviders(
      <ChatSurfaceProvider
        value={{ showGitControls: false, hideEvent: isSynthReceiptEvent }}
      >
        <GraphTranscript
          renderableEvents={events.filter((e) => !isSynthReceiptEvent(e))}
          allEvents={events}
          isAgentRunning={false}
        />
      </ChatSurfaceProvider>,
    );

    expect(screen.getAllByTestId("thinking-panel")).toHaveLength(1);
  });
});

describe("GraphTranscript after a stopped turn", () => {
  const stop = {
    id: "stop",
    timestamp: "2026-01-01T00:00:00Z",
    source: "user",
    kind: "InterruptEvent",
  } as unknown as OpenHandsEvent;

  it("marks only the turn the user stopped, not the one that was answered", () => {
    const events = [
      message("first", "user"),
      action("a1", "ExecuteBashAction"),
      stop,
      message("second", "user"),
      action("a2", "ExecuteBashAction"),
      message("answer", "assistant"),
    ];

    renderWithProviders(
      <GraphTranscript
        renderableEvents={events}
        allEvents={events}
        isAgentRunning={false}
      />,
    );

    const [stopped, answered] = screen.getAllByTestId("thinking-panel");
    expect(
      within(stopped).getByTestId("thinking-panel-stopped"),
    ).toBeInTheDocument();
    expect(
      within(answered).queryByTestId("thinking-panel-stopped"),
    ).not.toBeInTheDocument();
  });
});
