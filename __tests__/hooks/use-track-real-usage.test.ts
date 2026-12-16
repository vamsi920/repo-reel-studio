import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import useMetricsStore from "#/stores/metrics-store";
import useRealUsageStore from "#/stores/real-usage-store";
import { useEventStore } from "#/stores/use-event-store";
import { useTrackRealUsage } from "#/hooks/use-track-real-usage";
import { resetUsageTracking } from "#/lib/real-usage/track-usage";

const route = vi.hoisted(() => ({ conversationId: "conv-1" }));

vi.mock("#/hooks/use-conversation-id", () => ({
  useOptionalConversationId: () => ({ conversationId: route.conversationId }),
}));
vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => ({ backend: { id: "backend-1" }, orgId: null }),
}));
vi.mock("#/hooks/query/use-active-conversation", () => ({
  useActiveConversation: () => ({
    data: { workspace: { working_dir: "/w/a" } },
  }),
}));
vi.mock("#/hooks/query/use-settings", () => ({
  useSettings: () => ({ data: { llm_model: "m" } }),
}));

function metrics(promptTokens: number) {
  return {
    cost: promptTokens / 1000,
    max_budget_per_task: null,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      context_window: 0,
      per_turn_token: 0,
    },
  };
}

function recorded() {
  return Object.values(useRealUsageStore.getState().eventsByWorkspace)
    .flat()
    .map((event) => [event.conversationId, event.usage.promptTokens]);
}

describe("useTrackRealUsage", () => {
  beforeEach(() => {
    resetUsageTracking();
    useRealUsageStore.setState({ eventsByWorkspace: {} });
    route.conversationId = "conv-1";
    useEventStore.setState({ loadedConversationId: "conv-1" });
    useMetricsStore.getState().setMetrics(metrics(500));
  });

  it("never files the previous conversation's totals under the one just opened", () => {
    const { rerender } = renderHook(() => useTrackRealUsage());
    expect(recorded()).toEqual([["conv-1", 500]]);

    // The route already points at conv-2, the live stores are still conv-1's.
    route.conversationId = "conv-2";
    rerender();
    expect(recorded()).toEqual([["conv-1", 500]]);

    act(() => {
      useEventStore.setState({ loadedConversationId: "conv-2" });
      useMetricsStore.getState().setMetrics(metrics(20));
    });
    expect(recorded()).toEqual([
      ["conv-1", 500],
      ["conv-2", 20],
    ]);
  });
});
