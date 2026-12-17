import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { shouldRenderEvent } from "#/components/conversation-events/chat/event-content-helpers/should-render-event";
import { UNREAD_MESSAGE_PROMPT } from "#/constants/unread-message";
import { useUnreadMessageRecovery } from "#/hooks/use-unread-message-recovery";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { useEventStore } from "#/stores/use-event-store";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";

// Timings taken from a real run: the final reply's model call began 15 ms
// before the user's follow-up landed, so the agent never saw it.
const LANDED_AT = Date.parse("2026-12-15T14:29:39.504Z");
const iso = (ms: number) => new Date(ms).toISOString();

const userMessage = (text: string, at = LANDED_AT) =>
  ({
    id: `user-${at}-${text.length}`,
    timestamp: iso(at),
    source: "user",
    llm_message: { role: "user", content: [{ type: "text", text }] },
    activated_microagents: [],
    extended_content: [],
  }) as unknown as OpenHandsEvent;

const finishAction = (at: number) =>
  ({
    id: "finish",
    timestamp: iso(at),
    source: "agent",
    thought: [],
    action: { kind: "FinishAction", message: "Done." },
    tool_name: "finish",
    tool_call_id: "call-1",
    llm_response_id: "response-1",
  }) as unknown as OpenHandsEvent;

const stats = (latencySeconds: number) =>
  ({
    id: "stats",
    timestamp: iso(LANDED_AT + 1_655),
    source: "environment",
    kind: "ConversationStateUpdateEvent",
    key: "stats",
    value: {
      usage_to_metrics: {
        default: {
          costs: [],
          token_usages: [
            {
              response_id: "response-1",
              prompt_tokens: 1,
              completion_tokens: 1,
            },
          ],
          response_latencies: [
            { response_id: "response-1", latency: latencySeconds },
          ],
        },
      },
    },
  }) as unknown as OpenHandsEvent;

const show = (events: OpenHandsEvent[], status = ExecutionStatus.FINISHED) => {
  useEventStore.getState().clearEvents();
  useEventStore.getState().addEvents(events);
  useConversationStateStore.setState({ execution_status: status });
};

describe("useUnreadMessageRecovery", () => {
  let sendMessage: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(LANDED_AT + 2_000);
    sendMessage = vi
      .spyOn(AgentServerConversationService, "sendMessage")
      .mockResolvedValue({} as never);
  });

  afterEach(() => {
    useEventStore.getState().clearEvents();
    useConversationStateStore.setState({ execution_status: null });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const settle = () => act(() => vi.advanceTimersByTimeAsync(10_000));

  it("does not ask about a studio's receipt when its finished chat is opened from the sidebar", async () => {
    show([
      userMessage('[synth result] {"status":"ok","completed":true}'),
      finishAction(LANDED_AT + 1_654),
      stats(1.669),
    ]);

    renderHook(() => useUnreadMessageRecovery("conv-1"));
    await settle();

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("asks once, out of sight, for an answer to a message the final reply could not have read", async () => {
    const message = userMessage("run printf done");
    show([message, finishAction(LANDED_AT + 1_654), stats(1.669)]);
    const { rerender } = renderHook(() => useUnreadMessageRecovery("conv-1"));

    await settle();
    rerender();
    await settle();

    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("conv-1", {
      role: "user",
      content: [{ type: "text", text: UNREAD_MESSAGE_PROMPT }],
    });
    expect(shouldRenderEvent(message)).toBe(true);
    expect(shouldRenderEvent(userMessage(UNREAD_MESSAGE_PROMPT))).toBe(false);
  });

  it.each([
    {
      why: "the reply started after the message landed",
      events: () => [
        userMessage("hello"),
        finishAction(LANDED_AT + 1_654),
        stats(1.6),
      ],
    },
    {
      why: "the reply's duration is unknown",
      events: () => [userMessage("hello"), finishAction(LANDED_AT + 1_654)],
    },
    {
      why: "the unread message is this prompt itself",
      events: () => [
        userMessage(UNREAD_MESSAGE_PROMPT),
        finishAction(LANDED_AT + 1_654),
        stats(1.669),
      ],
    },
  ])("stays quiet when $why", async ({ events }) => {
    show(events());
    renderHook(() => useUnreadMessageRecovery("conv-1"));

    await settle();

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("stays quiet for an old chat and for a run the user paused", async () => {
    const unread = [
      userMessage("hello"),
      finishAction(LANDED_AT + 1_654),
      stats(1.669),
    ];
    show(unread, ExecutionStatus.PAUSED);
    renderHook(() => useUnreadMessageRecovery("conv-1"));
    await settle();

    vi.setSystemTime(LANDED_AT + 10 * 60_000);
    act(() => show(unread));
    await settle();

    expect(sendMessage).not.toHaveBeenCalled();
  });
});
