import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STUDIO_ASKED_DELAY_MS,
  STUDIO_STOPPED_DELAY_MS,
  StudioStoppedNotice,
} from "#/components/features/studio/studio-stopped-notice";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { STUDIO_CONTINUE_AFTER_STOP_MESSAGE } from "#/lib/studio/run-stopped";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { useEventStore } from "#/stores/use-event-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { isSynthReceiptEvent } from "#/utils/synth-receipt";
import { isTestReceiptEvent } from "#/utils/test-receipt";
import type { OpenHandsEvent } from "#/types/agent-server/core";

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({
    default: { resumeConversation: vi.fn(), sendMessage: vi.fn() },
  }),
);

const api = vi.mocked(AgentServerConversationService);
const setStatus = (execution_status: ExecutionStatus) =>
  act(() => useConversationStateStore.setState({ execution_status }));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("StudioStoppedNotice", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    api.resumeConversation.mockResolvedValue(true);
    api.sendMessage.mockResolvedValue(undefined as never);
  });
  afterEach(() => vi.useRealTimers());

  it.each([ExecutionStatus.ERROR, ExecutionStatus.STUCK, ExecutionStatus.IDLE])(
    "offers a way on when the agent ended as %s with work left",
    async (status) => {
      setStatus(status);
      render(<StudioStoppedNotice conversationId="c1" unfinished />);
      expect(screen.queryByTestId("studio-continue")).toBeNull();
      await wait(STUDIO_STOPPED_DELAY_MS + 10);

      const button = screen.getByTestId("studio-continue");
      fireEvent.click(button);
      fireEvent.click(button);
      await wait(0);
      expect(api.sendMessage).toHaveBeenCalledTimes(1);
      expect(api.sendMessage).toHaveBeenCalledWith("c1", {
        role: "user",
        content: [{ type: "text", text: STUDIO_CONTINUE_AFTER_STOP_MESSAGE }],
      });
    },
  );

  it("Continue leaves it to another tab that just pressed it (BF-521)", async () => {
    const tails = new Map<string, Promise<unknown>>();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (name: string, work: () => Promise<unknown>) => {
          const run = (tails.get(name) ?? Promise.resolve()).then(() => work());
          tails.set(
            name,
            run.catch(() => {}),
          );
          return run;
        },
      },
    });
    setStatus(ExecutionStatus.ERROR);
    render(<StudioStoppedNotice conversationId="c1" unfinished />);
    await wait(STUDIO_STOPPED_DELAY_MS + 10);
    // The other tab's press, as the shared record holds it.
    localStorage.setItem(
      "neodevex-studio-go-presses",
      JSON.stringify({ c1: { tab: "other-tab", at: Date.now() } }),
    );
    fireEvent.click(screen.getByTestId("studio-continue"));
    await wait(0);
    expect(api.sendMessage).not.toHaveBeenCalled();

    localStorage.clear();
    fireEvent.click(screen.getByTestId("studio-continue"));
    await wait(0);
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(navigator, "locks");
  });

  it("stays away while the agent works, and when nothing is left to do", async () => {
    setStatus(ExecutionStatus.RUNNING);
    const { rerender } = render(
      <StudioStoppedNotice conversationId="c1" unfinished />,
    );
    await wait(STUDIO_STOPPED_DELAY_MS * 2);
    expect(screen.queryByTestId("studio-stopped-notice")).toBeNull();
    setStatus(ExecutionStatus.ERROR);
    rerender(<StudioStoppedNotice conversationId="c1" unfinished={false} />);
    await wait(STUDIO_STOPPED_DELAY_MS * 2);
    expect(screen.queryByTestId("studio-stopped-notice")).toBeNull();
  });

  // @spec BF-517 — Neo asked in the chat, and the full-width studio hid it
  it("points to a question in a chat that is out of sight", async () => {
    useEventStore.setState({
      events: [
        {
          id: "q",
          timestamp: "2026-12-23T15:22:00Z",
          source: "agent",
          llm_message: {
            role: "assistant",
            content: [{ type: "text", text: "Which do you want?" }],
          },
        } as unknown as OpenHandsEvent,
      ],
    });
    setStatus(ExecutionStatus.FINISHED);
    const onShowChat = vi.fn();
    const { rerender } = render(
      <StudioStoppedNotice
        conversationId="c1"
        unfinished
        onShowChat={onShowChat}
      />,
    );
    await wait(STUDIO_ASKED_DELAY_MS + 10);
    fireEvent.click(screen.getByTestId("studio-show-chat"));
    expect(onShowChat).toHaveBeenCalledTimes(1);

    rerender(<StudioStoppedNotice conversationId="c1" unfinished />);
    await wait(STUDIO_STOPPED_DELAY_MS * 2);
    expect(screen.queryByRole("status")).toBeNull();
    useEventStore.setState({ events: [] });
  });

  it("its message is plumbing: no studio shows it in the chat", () => {
    const event = {
      id: "e",
      timestamp: "2026-10-30T10:00:00Z",
      source: "user",
      llm_message: {
        role: "user",
        content: [{ type: "text", text: STUDIO_CONTINUE_AFTER_STOP_MESSAGE }],
      },
    } as unknown as OpenHandsEvent;
    expect(isTestReceiptEvent(event)).toBe(true);
    expect(isSynthReceiptEvent(event)).toBe(true);
  });
});
