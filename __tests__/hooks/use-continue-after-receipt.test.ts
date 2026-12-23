import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useContinueAfterReceipt } from "#/hooks/use-continue-after-receipt";
import {
  ONBOARDING_CONTINUE_MESSAGE,
  unansweredOnboardingReceiptId,
} from "#/services/onboarding-control";
import { useEventStore } from "#/stores/use-event-store";
import type { OpenHandsEvent } from "#/types/agent-server/core";

const conversationApi = vi.hoisted(() => ({ sendMessage: vi.fn() }));
vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: conversationApi }),
);

const NOW = Date.parse("2026-12-15T17:37:00Z");

const message = (id: string, source: "user" | "agent", text: string) =>
  ({
    id,
    kind: "MessageEvent",
    source,
    timestamp: new Date(NOW).toISOString(),
    llm_message: {
      role: source === "agent" ? "assistant" : "user",
      content: [{ type: "text", text }],
    },
  }) as unknown as OpenHandsEvent;

const open = () =>
  renderHook(
    ({ agentIdle }) =>
      useContinueAfterReceipt({
        conversationId: "setup-1",
        agentIdle,
        findReceiptId: unansweredOnboardingReceiptId,
        message: ONBOARDING_CONTINUE_MESSAGE,
      }),
    { initialProps: { agentIdle: true } },
  );

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  conversationApi.sendMessage.mockReset().mockResolvedValue(undefined);
  useEventStore.getState().clearEvents();
});
afterEach(() => vi.useRealTimers());

describe("useContinueAfterReceipt in the setup studio", () => {
  it("asks once when the same chat is open in two tabs", async () => {
    const held = new Set<string>();
    vi.stubGlobal("navigator", {
      locks: {
        request: async (
          name: string,
          _options: unknown,
          work: (lock: object | null) => Promise<unknown>,
        ) => {
          if (held.has(name)) return work(null);
          held.add(name);
          return work({}).finally(() => held.delete(name));
        },
      },
    });
    useEventStore
      .getState()
      .addEvents([
        message("r9", "user", '[onboarding result] {"status":"ok"}'),
      ]);
    open();
    open();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    vi.unstubAllGlobals();

    expect(conversationApi.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("wakes an agent that promised a question and went idle, once", async () => {
    useEventStore
      .getState()
      .addEvents([
        message("a1", "agent", "I'll be back with a question in a moment."),
        message("r1", "user", '[onboarding result] {"status":"ok"}'),
      ]);
    const { rerender } = open();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    rerender({ agentIdle: false });
    rerender({ agentIdle: true });
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(conversationApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(conversationApi.sendMessage.mock.calls[0][1].content[0].text).toBe(
      ONBOARDING_CONTINUE_MESSAGE,
    );
  });

  it.each([
    ["had started before the answer landed", 11, 1],
    ["was started by the answer", 8, 0],
  ])(
    "counts a reply that took seconds to write as unread only when it %s",
    async (_case, latency, nudges) => {
      const reply = {
        ...message("a1", "agent", "Let me check what is set up first."),
        timestamp: new Date(NOW + 9_000).toISOString(),
        llm_response_id: "response-1",
      };
      const stats = {
        id: "stats",
        kind: "ConversationStateUpdateEvent",
        source: "environment",
        timestamp: new Date(NOW + 9_001).toISOString(),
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
              response_latencies: [{ response_id: "response-1", latency }],
            },
          },
        },
      };
      vi.setSystemTime(NOW + 10_000);
      useEventStore
        .getState()
        .addEvents([
          message("r1", "user", '[onboarding result] {"status":"ok"}'),
          reply as unknown as OpenHandsEvent,
          stats as unknown as OpenHandsEvent,
        ]);
      open();

      await act(() => vi.advanceTimersByTimeAsync(5_000));

      expect(conversationApi.sendMessage).toHaveBeenCalledTimes(nudges);
    },
  );

  it.each([
    ["the form is waiting for the user", '{"status":"awaiting_user"}'],
    ["setup is complete", '{"status":"completed"}'],
  ])("stays quiet when %s", async (_case, payload) => {
    useEventStore
      .getState()
      .addEvents([message("r1", "user", `[onboarding result] ${payload}`)]);
    open();

    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(conversationApi.sendMessage).not.toHaveBeenCalled();
  });
});
