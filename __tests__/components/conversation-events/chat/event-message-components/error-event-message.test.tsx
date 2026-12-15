import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "test-utils";
import { ErrorEventMessage } from "#/components/conversation-events/chat/event-message-components/error-event-message";
import type { AgentErrorEvent } from "#/types/agent-server/core";

const errorEvent = (error: string) =>
  ({
    id: "error-1",
    timestamp: "2026-12-15T14:33:05.000000",
    source: "agent",
    tool_name: "terminal",
    tool_call_id: "call-1",
    error,
  }) as unknown as AgentErrorEvent;

describe("ErrorEventMessage", () => {
  it("shows a command the user stopped as stopped, not as an agent error", () => {
    renderWithProviders(
      <ErrorEventMessage
        event={errorEvent(
          "Tool call interrupted before completion. The conversation was paused.",
        )}
      />,
    );

    expect(screen.getByText("COMMON$STOPPED")).toBeInTheDocument();
    expect(screen.queryByText(/interrupted before/)).not.toBeInTheDocument();
  });

  it("still reports any other tool failure as an error", () => {
    renderWithProviders(
      <ErrorEventMessage event={errorEvent("Tool crashed")} />,
    );

    expect(screen.queryByText("COMMON$STOPPED")).not.toBeInTheDocument();
  });
});
