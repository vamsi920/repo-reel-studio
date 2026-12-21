/**
 * The bug this guards against: "all workspaces" mode either showing nothing
 * (the original report) or showing one workspace's conflict text while the
 * user thinks they're looking at everything. Neither is acceptable.
 */
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  resetWorkspaceMemoryStorage,
  writeRecords,
} from "#/api/workspace-memory/workspace-memory-store.api";
import { resetMirrorQueue } from "#/api/workspace-memory/workspace-memory-mirror";
import { computeWorkspaceId, type SavingsSample } from "#/lib/workspace-memory";
import { makeRecord } from "#/lib/workspace-memory/test-fixtures";
import type { RealUsageEvent } from "#/lib/real-usage/types";
import useWorkspaceMemoryStore from "#/stores/workspace-memory-store";
import useRealUsageStore from "#/stores/real-usage-store";

import { useUsageData } from "./use-usage-data";

const WORKSPACE_A = computeWorkspaceId("backend-1", "/w/a")!;
const WORKSPACE_B = computeWorkspaceId("backend-1", "/w/b")!;

function sample(
  workspaceId: string,
  overrides: Partial<SavingsSample> = {},
): SavingsSample {
  return {
    workspaceId,
    conversationId: "conv-1",
    at: new Date().toISOString(),
    candidateRawTokens: 1000,
    selectedTokensBeforeCompression: 500,
    finalContextTokens: 400,
    cachedTokensReused: 0,
    compressionRatio: 0.2,
    model: "claude-sonnet-4-5",
    fromCache: false,
    ...overrides,
  };
}

function usageEvent(
  workspaceId: string,
  overrides: Partial<RealUsageEvent> = {},
): RealUsageEvent {
  return {
    id: `evt-${Math.random().toString(36).slice(2)}`,
    workspaceId,
    conversationId: "conv-1",
    at: new Date().toISOString(),
    costUsd: 0.01,
    usage: {
      promptTokens: 100,
      completionTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    model: "claude-sonnet-4-5",
    ...overrides,
  };
}

beforeEach(() => {
  resetWorkspaceMemoryStorage();
  resetMirrorQueue();
  useWorkspaceMemoryStore.setState({
    activeWorkspaceId: null,
    activity: [],
    samplesByWorkspace: {},
    evictedSavingsByWorkspace: {},
    lastMirrorByWorkspace: {},
  });
  useRealUsageStore.setState({ eventsByWorkspace: {} });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useUsageData", () => {
  it("sums both workspaces in all mode and lists each in the breakdown", () => {
    const conflictedA = makeRecord({
      subject: "payments:transport",
      statement: "Payments uses REST.",
      provenance: {
        source: "repository-evidence",
        conversationId: "conv-1",
        observedAt: "2026-03-01T12:00:00.000Z",
        filePath: "docs/a.md",
        commitSha: "aaa",
      },
    });
    const conflictedAPeer = makeRecord({
      subject: "payments:transport",
      statement: "Payments uses gRPC.",
      provenance: {
        source: "repository-evidence",
        conversationId: "conv-1",
        observedAt: "2026-03-01T12:00:30.000Z",
        filePath: "docs/b.md",
        commitSha: "aaa",
      },
    });
    writeRecords(WORKSPACE_A, [
      {
        ...conflictedA,
        workspaceId: WORKSPACE_A,
        status: "conflicted",
        conflictsWith: [conflictedAPeer.id],
      },
      {
        ...conflictedAPeer,
        workspaceId: WORKSPACE_A,
        status: "conflicted",
        conflictsWith: [conflictedA.id],
      },
    ]);
    writeRecords(WORKSPACE_B, [
      {
        ...makeRecord({
          subject: "billing:transport",
          statement: "Billing uses REST.",
        }),
        workspaceId: WORKSPACE_B,
      },
    ]);
    useWorkspaceMemoryStore.getState().recordSavings(sample(WORKSPACE_A));
    useWorkspaceMemoryStore.getState().recordSavings(sample(WORKSPACE_B));

    const { result } = renderHook(() => useUsageData({ all: true }));

    expect(result.current.workspaceId).toBeNull();
    expect(result.current.allTime.samples).toBe(2);
    expect(result.current.health.total).toBe(3);
    expect(result.current.health.conflicted).toBe(2);
    expect(result.current.health.byWorkspace).toHaveLength(2);
    expect(
      result.current.health.byWorkspace.find(
        (r) => r.workspaceId === WORKSPACE_A,
      )?.conflicted,
    ).toBe(2);

    // The load-bearing assertion: no record text leaks into the aggregate view.
    expect(result.current.health.conflicts).toEqual([]);
    expect(result.current.records).toEqual([]);
  });

  it("scopes to exactly one workspace, with full conflict detail, when selected", () => {
    writeRecords(WORKSPACE_A, [
      {
        ...makeRecord({
          subject: "payments:transport",
          statement: "Payments uses REST.",
        }),
        workspaceId: WORKSPACE_A,
      },
    ]);
    writeRecords(WORKSPACE_B, [
      {
        ...makeRecord({
          subject: "billing:transport",
          statement: "Billing uses REST.",
        }),
        workspaceId: WORKSPACE_B,
      },
    ]);

    const { result } = renderHook(() =>
      useUsageData({ workspaceId: WORKSPACE_A }),
    );

    expect(result.current.workspaceId).toBe(WORKSPACE_A);
    expect(result.current.records).toHaveLength(1);
    expect(result.current.records[0].statement).toContain("Payments");
    expect(result.current.health.byWorkspace).toEqual([]);
  });

  it("populates tokensUsed and cost from real usage alone, with zero memory samples", () => {
    // This is the actual bug report: heavy real use, but the memory-savings
    // mechanism never triggered, so the old data source stayed empty forever.
    useRealUsageStore.getState().recordUsageEvent(usageEvent(WORKSPACE_A));
    useRealUsageStore
      .getState()
      .recordUsageEvent(usageEvent(WORKSPACE_A, { costUsd: 0.02 }));

    const { result } = renderHook(() =>
      useUsageData({ workspaceId: WORKSPACE_A }),
    );

    expect(result.current.allTime.tokensUsed).toBe(300); // (100+50) * 2
    expect(result.current.allTime.costWithOptimization).toBeCloseTo(0.03, 10);
    // No memory compression ever ran: nothing fabricated for these.
    expect(result.current.allTime.tokensAvoided).toBe(0);
    expect(result.current.allTime.estimatedCostAvoided).toBeNull();
  });

  it("counts cached input once: it is already part of the input tokens", () => {
    useRealUsageStore.getState().recordUsageEvent(
      usageEvent(WORKSPACE_A, {
        usage: {
          promptTokens: 10_000,
          completionTokens: 500,
          cacheReadTokens: 8_000,
          cacheWriteTokens: 1_500,
        },
      }),
    );

    const { result } = renderHook(() =>
      useUsageData({ workspaceId: WORKSPACE_A }),
    );

    // The same total the conversation's own Usage panel shows.
    expect(result.current.allTime.tokensUsed).toBe(10_500);
  });

  it("says so when part of the real usage has no known cost", () => {
    const { recordUsageEvent } = useRealUsageStore.getState();
    recordUsageEvent(usageEvent(WORKSPACE_A, { costUsd: 0.5 }));
    const { result, rerender } = renderHook(() =>
      useUsageData({ workspaceId: WORKSPACE_A }),
    );
    expect(result.current.allTime.hasUnpricedSamples).toBe(false);

    recordUsageEvent(usageEvent(WORKSPACE_A, { costUsd: null }));
    rerender();

    expect(result.current.allTime.costWithOptimization).toBe(0.5);
    expect(result.current.allTime.hasUnpricedSamples).toBe(true);
  });

  it("starts 'this month' at the viewer's own midnight, not the UTC one", () => {
    vi.useFakeTimers({ now: new Date(2026, 3, 2, 12) });
    const at = (date: Date) => date.toISOString();
    const { recordUsageEvent } = useRealUsageStore.getState();
    recordUsageEvent(
      usageEvent(WORKSPACE_A, {
        at: at(new Date(2026, 2, 31, 23, 45)),
        costUsd: 5,
      }),
    );
    recordUsageEvent(
      usageEvent(WORKSPACE_A, {
        at: at(new Date(2026, 3, 1, 0, 15)),
        costUsd: 2,
      }),
    );

    const { result } = renderHook(() =>
      useUsageData({ workspaceId: WORKSPACE_A }),
    );

    expect(result.current.thisMonth.costWithOptimization).toBe(2);
  });

  it("never lets one workspace's real usage count toward another's total", () => {
    useRealUsageStore.getState().recordUsageEvent(usageEvent(WORKSPACE_A));
    useRealUsageStore.getState().recordUsageEvent(usageEvent(WORKSPACE_B));

    const { result } = renderHook(() =>
      useUsageData({ workspaceId: WORKSPACE_A }),
    );

    expect(result.current.allTime.tokensUsed).toBe(150);
  });

  it("adds memory's estimated saving on top of real cost for costWithoutOptimization", () => {
    useRealUsageStore
      .getState()
      .recordUsageEvent(usageEvent(WORKSPACE_A, { costUsd: 1 }));
    useWorkspaceMemoryStore.getState().recordSavings(
      sample(WORKSPACE_A, {
        candidateRawTokens: 1000,
        finalContextTokens: 100,
        model: "claude-sonnet-4-5",
      }),
    );

    const { result } = renderHook(() =>
      useUsageData({ workspaceId: WORKSPACE_A }),
    );

    const { allTime } = result.current;
    expect(allTime.costWithOptimization).toBeCloseTo(1, 10);
    expect(allTime.estimatedCostAvoided).toBeGreaterThan(0);
    expect(allTime.costWithoutOptimization).toBeCloseTo(
      allTime.costWithOptimization! + allTime.estimatedCostAvoided!,
      10,
    );
  });

  it("keeps counting savings once old samples are dropped, all time and this month", () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 15, 12) });
    const { recordSavings } = useWorkspaceMemoryStore.getState();
    const inMay = new Date(2026, 4, 10).toISOString();
    for (let i = 0; i < 50; i += 1)
      recordSavings(sample(WORKSPACE_A, { at: inMay, fromCache: true }));
    for (let i = 0; i < 250; i += 1) recordSavings(sample(WORKSPACE_A));
    recordSavings(sample(WORKSPACE_B));

    const one = renderHook(() => useUsageData({ workspaceId: WORKSPACE_A }))
      .result.current;
    const all = renderHook(() => useUsageData({ all: true })).result.current;

    // 600 tokens avoided per sample.
    expect(one.allTime.tokensAvoided).toBe(300 * 600);
    expect(one.allTime.retrievalCount).toBe(300);
    expect(one.allTime.cacheHitRate).toBeCloseTo(50 / 300);
    expect(one.thisMonth.tokensAvoided).toBe(250 * 600);
    expect(all.allTime.tokensAvoided).toBe(301 * 600);
    expect(
      useWorkspaceMemoryStore.getState().samplesByWorkspace[WORKSPACE_A],
    ).toHaveLength(200);
  });

  it("keeps the estimated dollars of dropped samples", () => {
    const { recordSavings } = useWorkspaceMemoryStore.getState();
    recordSavings(sample(WORKSPACE_A));
    const saved = () =>
      renderHook(() => useUsageData({ workspaceId: WORKSPACE_A })).result
        .current.allTime.estimatedCostAvoided!;
    const perSample = saved();

    for (let i = 0; i < 299; i += 1) recordSavings(sample(WORKSPACE_A));

    expect(perSample).toBeGreaterThan(0);
    expect(saved()).toBeCloseTo(perSample * 300, 10);
  });

  it("goes on from what an older version saved, counting each sample once", async () => {
    localStorage.setItem(
      "neo-workspace-memory-telemetry",
      JSON.stringify({
        version: 0,
        state: {
          activeWorkspaceId: null,
          activity: [],
          lastMirrorByWorkspace: {},
          samplesByWorkspace: {
            [WORKSPACE_A]: Array.from({ length: 200 }, () =>
              sample(WORKSPACE_A),
            ),
          },
        },
      }),
    );
    await useWorkspaceMemoryStore.persist.rehydrate();
    const avoided = () =>
      renderHook(() => useUsageData({ workspaceId: WORKSPACE_A })).result
        .current.allTime.tokensAvoided;
    expect(avoided()).toBe(200 * 600);

    useWorkspaceMemoryStore.getState().recordSavings(sample(WORKSPACE_A));
    await useWorkspaceMemoryStore.persist.rehydrate();

    expect(avoided()).toBe(201 * 600);
  });

  it("keeps the savings another tab recorded since this one was opened", () => {
    const key = "neo-workspace-memory-telemetry";
    const store = useWorkspaceMemoryStore.getState();
    store.setActiveWorkspace(WORKSPACE_A);
    store.recordSavings(sample(WORKSPACE_A));
    // The other tab adds a sample and works in another workspace.
    const saved = JSON.parse(localStorage.getItem(key)!);
    saved.state.samplesByWorkspace[WORKSPACE_A].push(sample(WORKSPACE_A));
    saved.state.activeWorkspaceId = WORKSPACE_B;
    localStorage.setItem(key, JSON.stringify(saved));

    store.recordSavings(sample(WORKSPACE_A));

    const written = JSON.parse(localStorage.getItem(key)!).state;
    expect(written.samplesByWorkspace[WORKSPACE_A]).toHaveLength(3);
    expect(useWorkspaceMemoryStore.getState().activeWorkspaceId).toBe(
      WORKSPACE_A,
    );
  });
});
