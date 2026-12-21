import { beforeEach, describe, expect, it } from "vitest";

import type { RealUsageEvent } from "#/lib/real-usage/types";

import useRealUsageStore from "./real-usage-store";

function event(overrides: Partial<RealUsageEvent> = {}): RealUsageEvent {
  return {
    id: "evt-1",
    workspaceId: "ws_a",
    conversationId: "conv-1",
    at: "2026-03-01T00:00:00.000Z",
    costUsd: 0.01,
    usage: {
      promptTokens: 10,
      completionTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    model: "claude-sonnet-4-5",
    ...overrides,
  };
}

beforeEach(() => {
  useRealUsageStore.setState({ eventsByWorkspace: {} });
});

describe("real-usage-store", () => {
  it("appends distinct events", () => {
    useRealUsageStore.getState().recordUsageEvent(event({ id: "a" }));
    useRealUsageStore.getState().recordUsageEvent(event({ id: "b" }));
    expect(useRealUsageStore.getState().eventsByWorkspace.ws_a).toHaveLength(2);
  });

  it("upserts by id rather than duplicating", () => {
    useRealUsageStore
      .getState()
      .recordUsageEvent(event({ id: "a", costUsd: 0.01 }));
    useRealUsageStore
      .getState()
      .recordUsageEvent(event({ id: "a", costUsd: 0.02 }));

    const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
    expect(events).toHaveLength(1);
    expect(events[0].costUsd).toBe(0.02);
  });

  it("patches a client-generated id to the server id without duplicating", () => {
    useRealUsageStore.getState().recordUsageEvent(event({ id: "local-1" }));
    useRealUsageStore.getState().patchEventId("ws_a", "local-1", "server-1");

    const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe("server-1");

    // A same-tab Realtime echo arrives keyed by the server id: upserts into
    // the same slot instead of appending a duplicate.
    useRealUsageStore.getState().recordUsageEvent(event({ id: "server-1" }));
    expect(useRealUsageStore.getState().eventsByWorkspace.ws_a).toHaveLength(1);
  });

  it("patches a client-generated id without duplicating when the Realtime echo arrives first", () => {
    // Arrival order between the insert's own response (which triggers
    // patchEventId) and its Realtime echo (which calls recordUsageEvent) is
    // not guaranteed -- this covers the reverse of the case above.
    useRealUsageStore.getState().recordUsageEvent(event({ id: "local-2" }));
    useRealUsageStore.getState().recordUsageEvent(event({ id: "server-2" }));
    useRealUsageStore.getState().patchEventId("ws_a", "local-2", "server-2");

    const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe("server-2");
  });

  it("keeps the totals right after the oldest events are folded away", () => {
    const { recordUsageEvent } = useRealUsageStore.getState();
    const total = 620;
    for (let i = 0; i < total; i += 1) {
      recordUsageEvent(
        event({
          id: `e${i}`,
          conversationId: i % 2 ? "conv-1" : "conv-2",
          at: i < 100 ? "2026-02-10T12:00:00.000Z" : "2026-03-10T12:00:00.000Z",
          costUsd: i % 3 === 0 ? null : 1,
        }),
      );
    }

    const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
    const tokens = (list: RealUsageEvent[]) =>
      list.reduce((sum, e) => sum + e.usage.promptTokens, 0);

    expect(events.length).toBeLessThanOrEqual(500);
    expect(tokens(events)).toBe(total * 10);
    expect(events.reduce((sum, e) => sum + (e.costUsd ?? 0), 0)).toBe(413);
    // Unknown cost stays unknown instead of melting into a known one.
    expect(tokens(events.filter((e) => e.costUsd === null))).toBe(207 * 10);
    expect(tokens(events.filter((e) => e.at.startsWith("2026-02")))).toBe(1000);
    expect(tokens(events.filter((e) => e.conversationId === "conv-1"))).toBe(
      3100,
    );
  });

  it("keeps workspaces isolated", () => {
    useRealUsageStore
      .getState()
      .recordUsageEvent(event({ id: "a", workspaceId: "ws_a" }));
    useRealUsageStore
      .getState()
      .recordUsageEvent(event({ id: "b", workspaceId: "ws_b" }));

    expect(useRealUsageStore.getState().eventsByWorkspace.ws_a).toHaveLength(1);
    expect(useRealUsageStore.getState().eventsByWorkspace.ws_b).toHaveLength(1);
  });

  it("clears only the targeted workspace", () => {
    useRealUsageStore
      .getState()
      .recordUsageEvent(event({ id: "a", workspaceId: "ws_a" }));
    useRealUsageStore
      .getState()
      .recordUsageEvent(event({ id: "b", workspaceId: "ws_b" }));

    useRealUsageStore.getState().clearWorkspace("ws_a");

    expect(useRealUsageStore.getState().eventsByWorkspace.ws_a).toBeUndefined();
    expect(useRealUsageStore.getState().eventsByWorkspace.ws_b).toHaveLength(1);
  });
});
