import { beforeEach, describe, expect, it, vi } from "vitest";

import useRealUsageStore from "#/stores/real-usage-store";

const recordEvent = vi.fn(async (_input: unknown) => "server-1");
const listConversationEvents = vi.fn(
  async (_workspaceId: string, _runId: string): Promise<unknown[] | null> => [],
);
const registerWorkspace = vi.fn(
  async (_input: unknown): Promise<string | null> => "org-1_ws_a",
);

vi.mock("#/lib/data-platform", () => ({
  usageRepository: {
    recordEvent: (input: unknown) => recordEvent(input),
    listConversationEvents: (workspaceId: string, runId: string) =>
      listConversationEvents(workspaceId, runId),
  },
  resolveRegisteredWorkspaceId: (input: unknown) => registerWorkspace(input),
}));

import {
  resetUsageTracking,
  trackRealUsage as track,
  type TrackUsageInput,
} from "./track-usage";

const LOCATION = { backendId: "backend-1", workspacePath: "/w/a" };

function trackRealUsage(
  input: Omit<TrackUsageInput, "backendId" | "workspacePath">,
) {
  track({ ...LOCATION, ...input });
}

/** What a page reload does: module memory is gone, localStorage is not. */
async function reloadModule() {
  vi.resetModules();
  const fresh = await import("./track-usage");
  const store = (await import("#/stores/real-usage-store")).default;
  return {
    track: (input: Omit<TrackUsageInput, "backendId" | "workspacePath">) =>
      fresh.trackRealUsage({ ...LOCATION, ...input }),
    events: () => store.getState().eventsByWorkspace.ws_a ?? [],
    store,
  };
}

function usage(overrides: Partial<{ promptTokens: number }> = {}) {
  return {
    promptTokens: 0,
    completionTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...overrides,
  };
}

beforeEach(() => {
  resetUsageTracking();
  localStorage.clear();
  recordEvent.mockClear();
  listConversationEvents.mockReset().mockResolvedValue([]);
  registerWorkspace.mockReset().mockResolvedValue("org-1_ws_a");
  useRealUsageStore.setState({ eventsByWorkspace: {} });
});

describe("trackRealUsage", () => {
  it("records exactly one event for a genuine increase", async () => {
    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.01,
      usage: usage({ promptTokens: 10 }),
      model: "claude-sonnet-4-5",
    });

    const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
    expect(events).toHaveLength(1);
    expect(events[0].usage.promptTokens).toBe(10);
    expect(events[0].costUsd).toBeCloseTo(0.01, 10);
    await vi.waitFor(() => expect(recordEvent).toHaveBeenCalledTimes(1));
  });

  it("records nothing when workspace or conversation is unknown", () => {
    trackRealUsage({
      workspaceId: null,
      conversationId: "conv-1",
      cost: 0.01,
      usage: usage({ promptTokens: 10 }),
      model: null,
    });
    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: null,
      cost: 0.01,
      usage: usage({ promptTokens: 10 }),
      model: null,
    });

    expect(useRealUsageStore.getState().eventsByWorkspace.ws_a).toBeUndefined();
    expect(recordEvent).not.toHaveBeenCalled();
  });

  it("records nothing when metrics have not changed since the last call", async () => {
    const input = {
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.01,
      usage: usage({ promptTokens: 10 }),
      model: null,
    };
    trackRealUsage(input);
    trackRealUsage(input);

    expect(useRealUsageStore.getState().eventsByWorkspace.ws_a).toHaveLength(1);
    await vi.waitFor(() => expect(recordEvent).toHaveBeenCalledTimes(1));
  });

  it("records the genuine increment on a second real update", () => {
    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.01,
      usage: usage({ promptTokens: 10 }),
      model: null,
    });
    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.03,
      usage: usage({ promptTokens: 25 }),
      model: null,
    });

    const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
    expect(events).toHaveLength(2);
    expect(events[1].usage.promptTokens).toBe(15);
    expect(events[1].costUsd).toBeCloseTo(0.02, 10);
  });

  it("treats a new conversation's first update as a full delta, not diffed against a prior conversation", () => {
    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.5,
      usage: usage({ promptTokens: 1000 }),
      model: null,
    });
    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-2",
      cost: 0.01,
      usage: usage({ promptTokens: 10 }),
      model: null,
    });

    const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
    expect(events).toHaveLength(2);
    expect(events[1].usage.promptTokens).toBe(10);
    expect(events[1].costUsd).toBeCloseTo(0.01, 10);
  });

  it("patches the local event id once the remote insert resolves", async () => {
    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.01,
      usage: usage({ promptTokens: 10 }),
      model: null,
    });

    await vi.waitFor(() => {
      const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
      expect(events[0].id).toBe("server-1");
    });
  });

  it("records remotely under the registered workspace, not the local id", async () => {
    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.01,
      usage: usage({ promptTokens: 10 }),
      model: null,
    });

    await vi.waitFor(() => expect(recordEvent).toHaveBeenCalledTimes(1));
    expect(registerWorkspace).toHaveBeenCalledWith({
      backendId: "backend-1",
      path: "/w/a",
    });
    expect(recordEvent.mock.calls[0][0]).toMatchObject({
      workspaceId: "org-1_ws_a",
      runId: "conv-1",
    });
  });

  it("keeps the local record and posts nothing when the workspace cannot be registered", async () => {
    registerWorkspace.mockResolvedValue(null);

    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.01,
      usage: usage({ promptTokens: 10 }),
      model: null,
    });
    await vi.waitFor(() => expect(registerWorkspace).toHaveBeenCalled());
    await Promise.resolve();

    expect(recordEvent).not.toHaveBeenCalled();
    expect(useRealUsageStore.getState().eventsByWorkspace.ws_a).toHaveLength(1);
  });

  it("adds nothing when an old conversation is reopened after a reload", async () => {
    const snapshot = {
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.5,
      usage: usage({ promptTokens: 1000 }),
      model: null,
    };
    trackRealUsage(snapshot);

    const tab = await reloadModule();
    tab.track(snapshot);
    expect(tab.events()).toHaveLength(1);

    tab.track({ ...snapshot, cost: 0.6, usage: usage({ promptTokens: 1100 }) });
    expect(tab.events()).toHaveLength(2);
    expect(tab.events()[1].usage.promptTokens).toBe(100);
  });

  it("sees what another open tab already recorded, and does not erase it", async () => {
    const first = {
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.1,
      usage: usage({ promptTokens: 100 }),
      model: null,
    };
    const otherTab = await reloadModule();
    trackRealUsage(first);

    otherTab.track(first);
    otherTab.track({ ...first, conversationId: "conv-2" });

    expect(otherTab.events().map((event) => event.conversationId)).toEqual([
      "conv-1",
      "conv-2",
    ]);
    await vi.waitFor(() => expect(recordEvent).toHaveBeenCalledTimes(2));
  });

  it("uses the recorded sum as the baseline when no totals were saved", () => {
    const recorded = {
      workspaceId: "ws_a",
      conversationId: "conv-1",
      at: "2026-12-01T00:00:00.000Z",
      costUsd: 0.2,
      usage: usage({ promptTokens: 400 }),
      model: null,
    };
    useRealUsageStore.getState().recordUsageEvent({ ...recorded, id: "a" });
    useRealUsageStore.getState().recordUsageEvent({ ...recorded, id: "b" });

    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.5,
      usage: usage({ promptTokens: 1000 }),
      model: null,
    });

    const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
    expect(events).toHaveLength(3);
    expect(events[2].usage.promptTokens).toBe(200);
    expect(events[2].costUsd).toBeCloseTo(0.1, 10);
  });

  it("does not record the same usage again after a lower snapshot", () => {
    const track100 = {
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.1,
      usage: usage({ promptTokens: 100 }),
      model: null,
    };
    trackRealUsage(track100);
    trackRealUsage({
      ...track100,
      cost: 0.02,
      usage: usage({ promptTokens: 20 }),
    });
    trackRealUsage(track100);

    expect(useRealUsageStore.getState().eventsByWorkspace.ws_a).toHaveLength(1);
  });

  it("only adds the missing part of a conversation another device already recorded", async () => {
    listConversationEvents.mockResolvedValue([
      {
        id: "remote-1",
        workspaceId: "org-1_ws_a",
        source: "conversation",
        runId: "conv-1",
        costUsd: 0.4,
        tokens: { promptTokens: 900 },
        occurredAt: "2026-12-01T00:00:00.000Z",
      },
    ]);

    trackRealUsage({
      workspaceId: "ws_a",
      conversationId: "conv-1",
      cost: 0.5,
      usage: usage({ promptTokens: 1000 }),
      model: null,
    });

    await vi.waitFor(() => expect(recordEvent).toHaveBeenCalledTimes(1));
    expect(recordEvent.mock.calls[0][0]).toMatchObject({
      tokens: { promptTokens: 100 },
    });
    const events = useRealUsageStore.getState().eventsByWorkspace.ws_a;
    expect(
      events.reduce((sum, event) => sum + event.usage.promptTokens, 0),
    ).toBe(1000);
  });
});
