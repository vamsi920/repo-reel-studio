import { describe, expect, it } from "vitest";

import {
  applyBudgetApproval,
  buildWorkspaceBudget,
  computeSpend,
  dayStart,
  defaultHeadroomUsd,
  evaluateBudgets,
  isToolAllowed,
  meetsRiskThreshold,
  monthStart,
  projectMonthlySpend,
  requiresConfirmationMode,
  resolveApprovedHeadroomUsd,
  summarize,
} from "../../scripts/agentops/policy.mjs";

const NOW = "2026-01-15T12:00:00.000Z";

function run(overrides: Record<string, unknown> = {}) {
  return {
    runId: "run-1",
    workspaceId: "/workspace/project",
    agentName: "OpenHands Agent",
    status: "running",
    costUsd: 1,
    errorCount: 0,
    tokens: { total: 1000 },
    updatedAt: NOW,
    ...overrides,
  };
}

describe("period boundaries", () => {
  it("computes UTC month and day starts", () => {
    expect(monthStart(NOW)).toBe("2026-01-01T00:00:00.000Z");
    expect(dayStart(NOW)).toBe("2026-01-15T00:00:00.000Z");
  });
});

describe("computeSpend", () => {
  it("sums only real reported cost and counts runs that reported none", () => {
    const spend = computeSpend([
      run({ runId: "a", costUsd: 1.5 }),
      run({ runId: "b", costUsd: 0 }),
      run({ runId: "c", costUsd: 2.5, workspaceId: "/other" }),
    ]);
    expect(spend.usedUsd).toBe(4);
    expect(spend.runCount).toBe(3);
    expect(spend.runsWithoutCost).toBe(1);
  });

  it("filters by workspace, agent and period", () => {
    const runs = [
      run({ runId: "a", costUsd: 1 }),
      run({ runId: "b", costUsd: 3, workspaceId: "/other" }),
      run({ runId: "c", costUsd: 5, updatedAt: "2025-12-01T00:00:00.000Z" }),
    ];
    expect(
      computeSpend(runs, {
        workspaceId: "/workspace/project",
        since: monthStart(NOW),
      }).usedUsd,
    ).toBe(1);
    expect(computeSpend(runs, { agentName: "OpenHands Agent" }).usedUsd).toBe(
      9,
    );
  });
});

describe("projectMonthlySpend", () => {
  it("extrapolates the current burn rate to month end", () => {
    // 14 days elapsed of a 31-day month, $14 spent → ~$31 projected.
    const projected = projectMonthlySpend(14, "2026-01-15T00:00:00.000Z");
    expect(projected).toBeCloseTo(31, 1);
  });

  it("returns null before an hour of the month has elapsed", () => {
    expect(projectMonthlySpend(5, "2026-01-01T00:30:00.000Z")).toBeNull();
  });
});

describe("evaluateBudgets", () => {
  const policy = {
    monthlyBudgetUsd: 100,
    runBudgetUsd: 2,
    warnThresholdPct: [50, 80, 100],
  };

  it("breaches the run budget when the run's real cost reaches it", () => {
    const { breaches } = evaluateBudgets({
      run: run({ costUsd: 2 }),
      policy,
      agentBudgetUsd: null,
      workspaceSpend: 10,
      agentSpend: 10,
    });
    expect(breaches).toHaveLength(1);
    expect(breaches[0].scope).toBe("run");
  });

  it("warns at the highest crossed workspace threshold without breaching", () => {
    const { breaches, warnings } = evaluateBudgets({
      run: run({ costUsd: 0.5 }),
      policy,
      agentBudgetUsd: null,
      workspaceSpend: 85,
      agentSpend: 0,
    });
    expect(breaches).toHaveLength(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].thresholdPct).toBe(80);
  });

  it("breaches the workspace budget at 100% and stops warning", () => {
    const { breaches, warnings } = evaluateBudgets({
      run: run({ costUsd: 0.5 }),
      policy,
      agentBudgetUsd: null,
      workspaceSpend: 100,
      agentSpend: 0,
    });
    expect(breaches.map((b: { scope: string }) => b.scope)).toContain(
      "workspace",
    );
    expect(warnings).toHaveLength(0);
  });

  it("breaches an agent budget independently of the workspace budget", () => {
    const { breaches } = evaluateBudgets({
      run: run({ costUsd: 0.1 }),
      policy: {
        monthlyBudgetUsd: null,
        runBudgetUsd: null,
        warnThresholdPct: [],
      },
      agentBudgetUsd: 20,
      workspaceSpend: 5,
      agentSpend: 25,
    });
    expect(breaches).toHaveLength(1);
    expect(breaches[0].scope).toBe("agent");
  });

  it("never breaches when no budget is configured", () => {
    const { breaches, warnings } = evaluateBudgets({
      run: run({ costUsd: 999 }),
      policy: {
        monthlyBudgetUsd: null,
        runBudgetUsd: null,
        warnThresholdPct: [],
      },
      agentBudgetUsd: null,
      workspaceSpend: 999,
      agentSpend: 999,
    });
    expect(breaches).toHaveLength(0);
    expect(warnings).toHaveLength(0);
  });

  it("uses a run's own approved override instead of the workspace-wide run budget", () => {
    // Regression test: an approved override must raise the ceiling for THIS
    // run only, never silently widen `policy.runBudgetUsd` for every run in
    // the workspace (see `applyBudgetApproval`'s doc comment).
    const { breaches } = evaluateBudgets({
      run: run({ costUsd: 2.5 }),
      policy,
      agentBudgetUsd: null,
      workspaceSpend: 10,
      agentSpend: 10,
      runBudgetOverrideUsd: 3.5,
    });
    expect(breaches).toHaveLength(0);
  });

  it("still breaches the override once the run's cost passes it too", () => {
    const { breaches } = evaluateBudgets({
      run: run({ costUsd: 3.5 }),
      policy,
      agentBudgetUsd: null,
      workspaceSpend: 10,
      agentSpend: 10,
      runBudgetOverrideUsd: 3.5,
    });
    expect(breaches).toHaveLength(1);
    expect(breaches[0]).toMatchObject({ scope: "run", limitUsd: 3.5 });
  });

  it("a sibling run with no override of its own is unaffected by the workspace's plain runBudgetUsd", () => {
    // Same workspace `policy` (runBudgetUsd: 2) as the override case above,
    // no `runBudgetOverrideUsd` passed for this run: it still breaches at
    // the original, un-raised limit.
    const { breaches } = evaluateBudgets({
      run: run({ runId: "run-2", costUsd: 2.5 }),
      policy,
      agentBudgetUsd: null,
      workspaceSpend: 10,
      agentSpend: 10,
    });
    expect(breaches).toHaveLength(1);
    expect(breaches[0]).toMatchObject({ scope: "run", limitUsd: 2 });
  });
});

describe("policy helpers", () => {
  it("maps risk levels onto the approval threshold", () => {
    expect(meetsRiskThreshold("HIGH", "MEDIUM")).toBe(true);
    expect(meetsRiskThreshold("LOW", "HIGH")).toBe(false);
    expect(meetsRiskThreshold("nonsense", "HIGH")).toBe(false);
  });

  it("treats a null allowedTools list as allow-all", () => {
    expect(isToolAllowed("execute_bash", { allowedTools: null })).toBe(true);
    expect(isToolAllowed("execute_bash", { allowedTools: ["glob"] })).toBe(
      false,
    );
    expect(isToolAllowed("glob", { allowedTools: ["glob"] })).toBe(true);
  });

  it("turns confirmation mode on for anything short of full autonomy", () => {
    expect(requiresConfirmationMode({ autonomyLevel: "supervised" })).toBe(
      true,
    );
    expect(requiresConfirmationMode({ autonomyLevel: "assisted" })).toBe(true);
    expect(requiresConfirmationMode({ autonomyLevel: "autonomous" })).toBe(
      false,
    );
  });
});

describe("summarize", () => {
  it("derives the overview tiles from stored runs and approvals", () => {
    const runs = [
      run({
        runId: "a",
        status: "running",
        costUsd: 1,
        tokens: { total: 100 },
      }),
      run({
        runId: "b",
        status: "finished",
        costUsd: 2,
        tokens: { total: 200 },
        agentName: "Other Agent",
      }),
      run({ runId: "c", status: "error", costUsd: 0, tokens: { total: 0 } }),
      run({
        runId: "d",
        status: "finished",
        costUsd: 5,
        updatedAt: "2025-12-01T00:00:00.000Z",
      }),
    ];
    const summary = summarize(
      runs,
      [{ state: "pending" }, { state: "approved" }],
      NOW,
    );

    expect(summary.activeAgents).toBe(1);
    expect(summary.runsToday).toBe(3);
    expect(summary.waitingForApproval).toBe(1);
    expect(summary.failures).toBe(1);
    expect(summary.tokensToday).toBe(300);
    expect(summary.costTodayUsd).toBe(3);
    // The zero-cost errored run is reported, not silently treated as free.
    expect(summary.runsTodayWithoutReportedCost).toBe(1);
  });

  it("counts today from the viewer's local midnight when given", () => {
    // 21:00 in New York on the 31st is already the 1st in UTC; a run that
    // finished at 19:00 local time is still "today" for that viewer.
    const now = "2026-11-01T01:00:00.000Z";
    const localMidnight = "2026-10-31T04:00:00.000Z";
    const runs = [
      run({ runId: "evening", updatedAt: "2026-10-31T23:00:00.000Z" }),
    ];

    expect(summarize(runs, [], now).runsToday).toBe(0);
    expect(summarize(runs, [], now, localMidnight).runsToday).toBe(1);
  });

  it("does not call a finished run a failure because one of its commands failed", () => {
    const summary = summarize(
      [run({ runId: "f", status: "finished", errorCount: 2 })],
      [],
      NOW,
    );
    expect(summary.failures).toBe(0);
  });

  it("counts a stuck run as a failure and not as an active agent", () => {
    const summary = summarize(
      [run({ runId: "s", status: "stuck", agentName: "Looping Agent" })],
      [],
      NOW,
    );
    expect(summary.activeAgents).toBe(0);
    expect(summary.activeRuns).toBe(0);
    expect(summary.failures).toBe(1);
  });
});

describe("defaultHeadroomUsd", () => {
  it("defaults to the breach's own limit", () => {
    expect(defaultHeadroomUsd({ limitUsd: 5 })).toBe(5);
  });

  it("falls back to $1 when the breach has no positive limit", () => {
    expect(defaultHeadroomUsd(null)).toBe(1);
    expect(defaultHeadroomUsd({ limitUsd: 0 })).toBe(1);
    expect(defaultHeadroomUsd({ limitUsd: -5 })).toBe(1);
    expect(defaultHeadroomUsd({})).toBe(1);
  });
});

describe("resolveApprovedHeadroomUsd", () => {
  // Regression: `/approvals/:id/approve` used to trust `body.additionalBudgetUsd`
  // outright, defaulting a missing value straight to 0. Approving with zero
  // headroom raises the limit to exactly what's already been spent, which
  // `evaluateBudgets` breaches on `>=` — the collector halted the same run
  // again on its very next tick, even though the operator had just approved
  // past the breach. The UI already prevents this (`headroomIsValid` in
  // approvals-queue.tsx disables Approve), but the endpoint itself must not
  // rely on that — anything that can send a request reaches it.
  it("defaults a missing amount to the breach's own limit, never to 0", () => {
    const result = resolveApprovedHeadroomUsd(undefined, { limitUsd: 5 });
    expect(result).toEqual({ ok: true, additionalUsd: 5 });
  });

  it("defaults a null amount the same way", () => {
    expect(resolveApprovedHeadroomUsd(null, { limitUsd: 2 })).toEqual({
      ok: true,
      additionalUsd: 2,
    });
  });

  it("falls back to $1 when there is no breach to size the default from", () => {
    expect(resolveApprovedHeadroomUsd(undefined, null)).toEqual({
      ok: true,
      additionalUsd: 1,
    });
  });

  it("accepts an explicit positive amount", () => {
    expect(resolveApprovedHeadroomUsd(10, { limitUsd: 5 })).toEqual({
      ok: true,
      additionalUsd: 10,
    });
  });

  // `null`/`undefined` are valid "not supplied" sentinels, covered above;
  // everything else that isn't a finite positive number must be refused,
  // not silently coerced (to 0, or to "no limit").
  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY, "10"])(
    "rejects a non-positive or non-numeric amount: %p",
    (invalid) => {
      const result = resolveApprovedHeadroomUsd(invalid, { limitUsd: 5 });
      expect(result.ok).toBe(false);
      expect(result).toMatchObject({
        error: expect.stringContaining("positive number"),
      });
    },
  );
});

describe("applyBudgetApproval", () => {
  it("never lowers or brings back a limit changed while the approval waited", () => {
    const approval = {
      workspaceId: "/ws",
      agentName: "Agent",
      breaches: [
        { scope: "workspace", usedUsd: 10, limitUsd: 10 },
        { scope: "agent", usedUsd: 10, limitUsd: 10 },
      ],
    };

    const updated = applyBudgetApproval(
      {
        workspaces: { "/ws": { monthlyBudgetUsd: 500 } },
        agents: { Agent: { agentBudgetUsd: null } },
      },
      approval,
      5,
    );

    expect(updated.workspaces["/ws"].monthlyBudgetUsd).toBe(500);
    expect(updated.agents.Agent.agentBudgetUsd).toBeNull();
  });

  it("raises every shared scope that breached simultaneously, not just the first", () => {
    const policies = {
      workspaces: {
        "/workspace/project": { runBudgetUsd: 2, monthlyBudgetUsd: 100 },
      },
      agents: { "OpenHands Agent": { agentBudgetUsd: 20 } },
    };
    const approval = {
      workspaceId: "/workspace/project",
      agentName: "OpenHands Agent",
      breaches: [
        { scope: "run", usedUsd: 2.5, limitUsd: 2 },
        { scope: "workspace", usedUsd: 100.5, limitUsd: 100 },
        { scope: "agent", usedUsd: 20.5, limitUsd: 20 },
      ],
    };

    // additionalUsd=1 was resolved against breaches[0] (the "run" breach,
    // limitUsd: 2) — it must not also be reused verbatim for the workspace
    // and agent breaches, which are a completely different order of
    // magnitude. Each gets raised, but by its own magnitude-appropriate
    // default headroom instead.
    const updated = applyBudgetApproval(policies, approval, 1);

    expect(updated.workspaces["/workspace/project"].monthlyBudgetUsd).toBe(
      200.5,
    );
    expect(updated.agents["OpenHands Agent"].agentBudgetUsd).toBe(40.5);
  });

  it("regression: a headroom sized for a small run breach does not silently mis-size a much larger shared budget", () => {
    // This is the exact failure mode the fix addresses: a run costs $2.50
    // against a $2 run cap at the same moment the workspace has already
    // spent $100.50 against its $100 monthly cap. Approving with the UI's
    // own suggested default (sized off the $2 run breach) used to bump the
    // $100 monthly workspace budget by only $2 — re-breaching within the
    // next tick or two for some unrelated run.
    const policies = {
      workspaces: {
        "/workspace/project": { runBudgetUsd: 2, monthlyBudgetUsd: 100 },
      },
      agents: {},
    };
    const approval = {
      workspaceId: "/workspace/project",
      agentName: "OpenHands Agent",
      breaches: [
        { scope: "run", usedUsd: 2.5, limitUsd: 2 },
        { scope: "workspace", usedUsd: 100.5, limitUsd: 100 },
      ],
    };

    // additionalUsd: 2 mirrors defaultHeadroomUsd's own default for the run
    // breach (its $2 limit) — the exact value the UI would have suggested.
    const updated = applyBudgetApproval(policies, approval, 2);

    const raisedTo = updated.workspaces["/workspace/project"].monthlyBudgetUsd;
    expect(raisedTo).toBe(200.5);
    // However it got raised, it must clear the collector's own `>=` breach
    // check by more than a sliver — otherwise the fix is cosmetic.
    expect(raisedTo - approval.breaches[1].usedUsd).toBeGreaterThan(10);
  });

  it("never raises the workspace-wide runBudgetUsd for a 'run' scope breach", () => {
    // Regression test: `runBudgetUsd` is one workspace-wide setting, so
    // raising it to wave through a single over-budget run used to silently
    // raise the ceiling for every other run in the same workspace too. The
    // run-scope raise is applied elsewhere, scoped to just that run (see
    // evaluateBudgets' `runBudgetOverrideUsd` and its regression tests).
    const policies = {
      workspaces: {
        "/workspace/project": { runBudgetUsd: 2, monthlyBudgetUsd: 100 },
      },
      agents: {},
    };
    const approval = {
      workspaceId: "/workspace/project",
      agentName: "OpenHands Agent",
      breaches: [{ scope: "run", usedUsd: 2.5, limitUsd: 2 }],
    };

    const updated = applyBudgetApproval(policies, approval, 1);

    expect(updated.workspaces["/workspace/project"].runBudgetUsd).toBe(2);
    expect(updated.workspaces["/workspace/project"].monthlyBudgetUsd).toBe(100);
  });

  it("raises only the breached shared scope, leaving the other limits untouched", () => {
    const policies = {
      workspaces: {
        "/workspace/project": { runBudgetUsd: 2, monthlyBudgetUsd: 100 },
      },
      agents: {},
    };
    const approval = {
      workspaceId: "/workspace/project",
      agentName: "OpenHands Agent",
      breaches: [{ scope: "workspace", usedUsd: 100.5, limitUsd: 100 }],
    };

    const updated = applyBudgetApproval(policies, approval, 0);

    expect(updated.workspaces["/workspace/project"].runBudgetUsd).toBe(2);
    expect(updated.workspaces["/workspace/project"].monthlyBudgetUsd).toBe(
      100.5,
    );
  });

  it("does not mutate the policies object it was given", () => {
    const policies = {
      workspaces: { "/workspace/project": { monthlyBudgetUsd: 100 } },
      agents: {},
    };
    applyBudgetApproval(
      policies,
      {
        workspaceId: "/workspace/project",
        breaches: [{ scope: "workspace", usedUsd: 100.5 }],
      },
      0,
    );
    expect(policies.workspaces["/workspace/project"].monthlyBudgetUsd).toBe(
      100,
    );
  });
});

describe("buildWorkspaceBudget", () => {
  it("derives one workspace's month from an already-listed run set", () => {
    const runs = [
      run({ runId: "a", costUsd: 1.5 }),
      run({ runId: "b", costUsd: 0 }),
      run({ runId: "c", workspaceId: "/elsewhere", costUsd: 9 }),
      run({ runId: "d", costUsd: 4, updatedAt: "2025-12-31T23:59:59.000Z" }),
    ];
    const budget = buildWorkspaceBudget({
      workspaceId: "/workspace/project",
      policy: { monthlyBudgetUsd: 10, runBudgetUsd: null },
      runs,
      now: NOW,
    });

    expect(budget).toMatchObject({
      workspaceId: "/workspace/project",
      periodStart: "2026-01-01T00:00:00.000Z",
      usedUsd: 1.5,
      remainingUsd: 8.5,
      runCount: 2,
      runsWithoutReportedCost: 1,
      tokens: 2000,
    });
    expect(budget.policy.monthlyBudgetUsd).toBe(10);
    expect(budget.projectedUsd).toBeGreaterThan(1.5);
  });

  it("reports no remaining figure for a workspace with no monthly limit", () => {
    const budget = buildWorkspaceBudget({
      workspaceId: "/workspace/project",
      policy: { monthlyBudgetUsd: null },
      runs: [run({ costUsd: 30 })],
      now: NOW,
    });
    expect(budget.remainingUsd).toBeNull();
    expect(budget.usedUsd).toBe(30);
  });

  it("never reports negative remaining budget once the limit is passed", () => {
    const budget = buildWorkspaceBudget({
      workspaceId: "/workspace/project",
      policy: { monthlyBudgetUsd: 10 },
      runs: [run({ costUsd: 12 })],
      now: NOW,
    });
    expect(budget.remainingUsd).toBe(0);
  });
});
