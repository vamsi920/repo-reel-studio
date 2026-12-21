/**
 * Budget accounting and policy evaluation for the AgentOps Control Tower.
 *
 * Every figure here is derived from cost the runtime actually reported
 * (`ConversationStats.usage_to_metrics[*].accumulated_cost`, which comes from
 * the provider/LiteLLM usage metadata). Nothing is estimated from token counts
 * and a price table, because a made-up dollar figure in a governance surface is
 * worse than no figure at all: a run whose provider reports no cost contributes
 * 0 to spend and is counted separately as `runsWithoutCost`, so the UI can say
 * "no cost reported" instead of "free".
 *
 * Pure module — no IO, no clock of its own (callers pass `now`).
 */

import { isActiveStatus } from "./map-events.mjs";

/** Start of the UTC month containing `now`. */
export function monthStart(now) {
  const date = new Date(now);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
  ).toISOString();
}

/** Start of the UTC day containing `now`. */
export function dayStart(now) {
  const date = new Date(now);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  ).toISOString();
}

function within(run, sinceIso) {
  return new Date(run.updatedAt).getTime() >= new Date(sinceIso).getTime();
}

/**
 * Spend for a slice of runs.
 *
 * @returns {{usedUsd: number, runCount: number, runsWithoutCost: number,
 *            tokens: number}}
 */
export function computeSpend(runs, { workspaceId, agentName, since } = {}) {
  let usedUsd = 0;
  let tokens = 0;
  let runCount = 0;
  let runsWithoutCost = 0;

  for (const run of runs) {
    if (workspaceId && run.workspaceId !== workspaceId) continue;
    if (agentName && run.agentName !== agentName) continue;
    if (since && !within(run, since)) continue;
    runCount += 1;
    tokens += run.tokens?.total ?? 0;
    if (typeof run.costUsd === "number" && run.costUsd > 0)
      usedUsd += run.costUsd;
    else runsWithoutCost += 1;
  }

  return { usedUsd, runCount, runsWithoutCost, tokens };
}

/**
 * Straight-line run-rate projection of month-end spend.
 *
 * This is explicitly a projection of the current burn rate, not a forecast and
 * not a bill; the UI labels it that way. Returns null before enough of the
 * month has elapsed to make the extrapolation meaningful.
 */
export function projectMonthlySpend(usedUsd, now) {
  const start = new Date(monthStart(now)).getTime();
  const current = new Date(now).getTime();
  const elapsedMs = current - start;
  const oneHour = 60 * 60 * 1000;
  if (elapsedMs < oneHour) return null;

  const nextMonth = new Date(start);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const monthMs = nextMonth.getTime() - start;
  return (usedUsd / elapsedMs) * monthMs;
}

/**
 * The Budgets tab's view of one workspace: this month's real spend against the
 * workspace policy. Takes the already-listed runs so the caller can serve
 * every workspace from one read.
 */
export function buildWorkspaceBudget({ workspaceId, policy, runs, now }) {
  const since = monthStart(now);
  const spend = computeSpend(runs, { workspaceId, since });

  return {
    workspaceId,
    policy,
    periodStart: since,
    usedUsd: spend.usedUsd,
    remainingUsd:
      typeof policy.monthlyBudgetUsd === "number"
        ? Math.max(0, policy.monthlyBudgetUsd - spend.usedUsd)
        : null,
    // Straight-line run-rate extrapolation of this month's actual spend, not a
    // forecast and not a bill. Null until an hour of the month has elapsed.
    projectedUsd: projectMonthlySpend(spend.usedUsd, now),
    runCount: spend.runCount,
    // Runs whose provider reported no cost. Surfaced so the UI can say
    // "no cost reported" rather than implying those runs were free.
    runsWithoutReportedCost: spend.runsWithoutCost,
    tokens: spend.tokens,
  };
}

const RISK_ORDER = { UNKNOWN: -1, LOW: 0, MEDIUM: 1, HIGH: 2 };

/** True when `risk` meets or exceeds the policy's approval threshold. */
export function meetsRiskThreshold(risk, threshold) {
  const actual = RISK_ORDER[String(risk).toUpperCase()];
  const wanted = RISK_ORDER[String(threshold).toUpperCase()];
  if (actual === undefined || wanted === undefined) return false;
  return actual >= wanted;
}

/**
 * Evaluate every budget that applies to a run.
 *
 * `runBudgetOverrideUsd`, when set, is this run's own approved run-budget
 * ceiling (see `applyBudgetApproval`'s doc comment), used in place of
 * `policy.runBudgetUsd` so an approval never raises the ceiling for every
 * other run sharing the same workspace.
 *
 * @param {{ run: object, policy: object, agentBudgetUsd: number | null,
 *   workspaceSpend: number, agentSpend: number, runBudgetOverrideUsd?: number
 * }} args
 * @returns {{breaches: Array, warnings: Array}} `breaches` mean "stop this
 *   run"; `warnings` are threshold crossings that are only reported.
 */
export function evaluateBudgets({
  run,
  policy,
  agentBudgetUsd,
  workspaceSpend,
  agentSpend,
  runBudgetOverrideUsd,
}) {
  const breaches = [];
  const warnings = [];

  const runCost = typeof run.costUsd === "number" ? run.costUsd : 0;
  // `policy.runBudgetUsd` is one workspace-wide setting, so raising it to wave
  // through a single over-budget run would silently raise the ceiling for
  // every other run in the workspace too. `runBudgetOverrideUsd` is this
  // run's own approved ceiling (see `applyBudgetApproval`'s doc comment) and
  // takes priority when set, leaving the workspace setting untouched for
  // everyone else.
  const effectiveRunBudgetUsd =
    typeof runBudgetOverrideUsd === "number"
      ? runBudgetOverrideUsd
      : policy.runBudgetUsd;

  if (
    typeof effectiveRunBudgetUsd === "number" &&
    runCost >= effectiveRunBudgetUsd
  ) {
    breaches.push({
      scope: "run",
      limitUsd: effectiveRunBudgetUsd,
      usedUsd: runCost,
      message: `Run reached its $${effectiveRunBudgetUsd.toFixed(2)} budget (spent $${runCost.toFixed(4)}).`,
    });
  }

  if (typeof agentBudgetUsd === "number" && agentSpend >= agentBudgetUsd) {
    breaches.push({
      scope: "agent",
      limitUsd: agentBudgetUsd,
      usedUsd: agentSpend,
      message: `Agent "${run.agentName}" reached its $${agentBudgetUsd.toFixed(2)} monthly budget.`,
    });
  }

  if (typeof policy.monthlyBudgetUsd === "number") {
    const limit = policy.monthlyBudgetUsd;
    if (workspaceSpend >= limit) {
      breaches.push({
        scope: "workspace",
        limitUsd: limit,
        usedUsd: workspaceSpend,
        message: `Workspace reached its $${limit.toFixed(2)} monthly budget.`,
      });
    } else {
      const pct = (workspaceSpend / limit) * 100;
      const crossed = (policy.warnThresholdPct ?? [])
        .filter((threshold) => pct >= threshold)
        .sort((a, b) => b - a)[0];
      if (crossed !== undefined) {
        warnings.push({
          scope: "workspace",
          thresholdPct: crossed,
          limitUsd: limit,
          usedUsd: workspaceSpend,
          message: `Workspace is at ${pct.toFixed(0)}% of its $${limit.toFixed(2)} monthly budget.`,
        });
      }
    }
  }

  return { breaches, warnings };
}

/**
 * The floor for an approved budget headroom: the breach's own limit if
 * positive, else $1. Approving a budget breach with zero (or no) headroom
 * would raise the limit to exactly what has already been spent, which
 * `evaluateBudgets` breaches on `>=` — the collector would halt the same run
 * again on its very next tick. Mirrors the UI's own default in
 * `approvals-queue.tsx`; kept here too so `/approvals/:id/approve` in
 * scripts/agentops-server.mjs enforces the same floor even when a caller
 * bypasses the UI (or omits the field) entirely.
 */
export function defaultHeadroomUsd(breach) {
  const limit = breach?.limitUsd;
  return typeof limit === "number" && Number.isFinite(limit) && limit > 0
    ? limit
    : 1;
}

/**
 * Resolve and validate the headroom a budget approval is granted.
 *
 * A caller that supplies a non-positive or non-finite amount is rejected
 * outright — silently coercing it (to 0, or to "no limit") would quietly
 * lift or freeze a spending cap, the same class of mistake `parseBudgetUsd`
 * in budgets-panel.tsx already guards against on the input side. A caller
 * that omits the field gets the same default the UI applies before it ever
 * lets Approve be clicked, so a request made without going through the UI
 * can't silently raise the limit to exactly what has already been spent.
 *
 * @param {unknown} rawAdditionalUsd `body.additionalBudgetUsd` as received
 * @param {{limitUsd?: number} | null} breach the approval's first breach
 * @returns {{ok: true, additionalUsd: number} | {ok: false, error: string}}
 */
export function resolveApprovedHeadroomUsd(rawAdditionalUsd, breach) {
  if (rawAdditionalUsd === undefined || rawAdditionalUsd === null) {
    return { ok: true, additionalUsd: defaultHeadroomUsd(breach) };
  }
  if (
    typeof rawAdditionalUsd !== "number" ||
    !Number.isFinite(rawAdditionalUsd) ||
    rawAdditionalUsd <= 0
  ) {
    return {
      ok: false,
      error: "additionalBudgetUsd must be a positive number",
    };
  }
  return { ok: true, additionalUsd: rawAdditionalUsd };
}

/** Whether a tool call is allowed by policy. `null` allowedTools means "all". */
export function isToolAllowed(toolName, policy) {
  if (!policy?.allowedTools) return true;
  if (!Array.isArray(policy.allowedTools)) return true;
  return policy.allowedTools.includes(toolName);
}

/**
 * Whether runs in this workspace should be started with the runtime's
 * confirmation mode on. This is the only real, agent-blocking approval
 * mechanism available, so autonomy level maps directly onto it.
 */
export function requiresConfirmationMode(policy) {
  return (
    policy?.autonomyLevel === "supervised" ||
    policy?.autonomyLevel === "assisted"
  );
}

/**
 * The limit after an approval. An approval can wait for days, and the budget
 * may have been raised or removed (null) meanwhile: approving never lowers it
 * and never brings a removed one back.
 */
function raisedLimit(current, approvedUsd) {
  if (current === null) return null;
  return typeof current === "number"
    ? Math.max(current, approvedUsd)
    : approvedUsd;
}

/**
 * Apply an approved budget-breach approval to policy, raising the limit of
 * every *shared* scope that breached simultaneously (agent/workspace can
 * breach alongside "run" in the same tick) rather than only the first one
 * recorded on the approval. Raising just one left the others unaddressed, so
 * the collector halted the run again on its very next tick for a breach the
 * operator had just approved past. Returns a new policies object; does not
 * mutate the input.
 *
 * A "run" scope breach is deliberately NOT applied here: `runBudgetUsd` is
 * one workspace-wide setting, so writing to it would raise the ceiling for
 * every run in the workspace, not just the one the operator approved. Its
 * raised ceiling is instead stamped onto the approval's own breach entry
 * (`raisedToUsd`, see the `/approvals/:id/approve` handler) and applied only
 * to that run via `evaluateBudgets`'s `runBudgetOverrideUsd`.
 *
 * `additionalUsd` is only ever sized against (and only ever shown to the
 * operator for) `approval.breaches[0]` — see `resolveApprovedHeadroomUsd` and
 * the headroom input in `approvals-queue.tsx`. Reusing that same raw number
 * for every *other* simultaneously-breached scope silently mis-sizes shared
 * budgets whose limit is a completely different order of magnitude: a $2
 * run-scope headroom would bump a $100 monthly workspace budget by only $2,
 * which re-breaches on the very next tick for some unrelated run — a change
 * the operator approving the run breach never saw coming. Any breach other
 * than `breaches[0]` therefore always gets its own magnitude-appropriate
 * default headroom (`defaultHeadroomUsd`) instead of the caller-supplied
 * amount, which only ever applies to the primary breach it was resolved for.
 */
export function applyBudgetApproval(policies, approval, additionalUsd = 0) {
  const workspaces = { ...(policies?.workspaces ?? {}) };
  const agents = { ...(policies?.agents ?? {}) };
  const workspace = { ...(workspaces[approval.workspaceId] ?? {}) };

  const breaches = approval.breaches ?? [];
  const primaryBreach = breaches[0] ?? null;

  for (const breach of breaches) {
    const headroomForBreach =
      breach === primaryBreach ? additionalUsd : defaultHeadroomUsd(breach);

    if (breach.scope === "workspace") {
      workspace.monthlyBudgetUsd = raisedLimit(
        workspace.monthlyBudgetUsd,
        breach.usedUsd + headroomForBreach,
      );
    } else if (breach.scope === "agent") {
      agents[approval.agentName] = {
        ...(agents[approval.agentName] ?? {}),
        agentBudgetUsd: raisedLimit(
          agents[approval.agentName]?.agentBudgetUsd,
          breach.usedUsd + headroomForBreach,
        ),
      };
    }
  }

  workspaces[approval.workspaceId] = workspace;
  return { workspaces, agents };
}

/**
 * The Overview tiles. All counts derived from stored runs, never invented.
 * `since` is the start of "today" in the viewer's time zone (the UI sends its
 * local midnight); without it the UTC day is used, which reset the tiles to
 * zero every evening for anyone west of Greenwich.
 */
export function summarize(runs, approvals, now, since = dayStart(now)) {
  const today = runs.filter((run) => within(run, since));
  const spendToday = computeSpend(runs, { since });

  return {
    activeAgents: new Set(
      runs
        .filter((run) => isActiveStatus(run.status))
        .map((run) => run.agentName),
    ).size,
    activeRuns: runs.filter((run) => isActiveStatus(run.status)).length,
    runsToday: today.length,
    waitingForApproval: approvals.filter((a) => a.state === "pending").length,
    // A stuck run is a failure: the runtime gave up on the task, and it will
    // not finish without a human sending the conversation a new message. A
    // run that finished after one of its commands failed is not: agents try
    // things, and no run in the list would show what the tile counted.
    failures: today.filter(
      (run) => run.status === "error" || run.status === "stuck",
    ).length,
    tokensToday: spendToday.tokens,
    costTodayUsd: spendToday.usedUsd,
    runsTodayWithoutReportedCost: spendToday.runsWithoutCost,
    generatedAt: now,
  };
}
