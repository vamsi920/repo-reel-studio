import { expect, it } from "vitest";
import { buildResponseMetrics } from "#/components/features/thinking-graph/step-metrics";
import type { OpenHandsEvent } from "#/types/agent-server/core";

const stats = (metrics: Record<string, unknown>) =>
  ({
    kind: "ConversationStateUpdateEvent",
    key: "stats",
    value: { usage_to_metrics: { default: metrics } },
  }) as unknown as OpenHandsEvent;

it("reports each response, and nothing for a summary without per-call lists", () => {
  const detailed = stats({
    accumulated_cost: 0.5,
    costs: [{ model: "m", cost: 0.5, timestamp: 1 }],
    response_latencies: [{ model: "m", latency: 2, response_id: "r1" }],
    token_usages: [
      { response_id: "r1", prompt_tokens: 10, completion_tokens: 5 },
    ],
  });

  expect(buildResponseMetrics([detailed]).get("r1")).toEqual({
    tokens: 15,
    latencyMs: 2000,
    costUsd: 0.5,
  });
  expect(buildResponseMetrics([stats({ accumulated_cost: 0.5 })]).size).toBe(0);
});
