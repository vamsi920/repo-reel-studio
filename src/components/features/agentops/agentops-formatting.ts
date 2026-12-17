/**
 * Presentation helpers shared by the Control Tower surfaces.
 *
 * Token counts reuse `formatCompactTokenCount` so AgentOps and the
 * conversation Usage tab render the same number the same way — the acceptance
 * test cross-checks those two surfaces against each other.
 */

import { formatCompactTokenCount } from "#/utils/format-token-count";
import { I18nKey } from "#/i18n/declaration";
import type {
  AgentOpsRun,
  AgentOpsRunPhase,
  AgentOpsRunStatus,
} from "#/api/agentops-service/agentops-service.types";

export { formatCompactTokenCount };

/**
 * Cost, at the precision the number actually carries. Sub-cent agent runs are
 * the common case, so rounding to 2dp would render most runs as "$0.00".
 */
export function formatCostUsd(value: number | null | undefined): string {
  if (typeof value !== "number") return "—";
  if (value === 0) return "$0";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

/** An ISO-8601 string that already carries a zone: trailing "Z" or ±HH[:MM]. */
const ZONED_ISO_PATTERN = /(Z|[+-]\d{2}(:?\d{2})?)$/i;
const ISO_DATETIME_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * Parse a collector timestamp as the UTC instant it is.
 *
 * The collector now stores zoned UTC for everything (see `normalizeTimestamp`
 * in scripts/agentops/map-events.mjs), but rows recorded before that fix
 * still carry the agent-server's offset-less form — and `new Date()` reads an
 * offset-less ISO string as *local* time, which put those rows hours off and
 * out of order next to the collector's own records. Treat a missing zone as
 * UTC here too, so old and new rows render on the same clock.
 */
export function parseTimestamp(value: string): number {
  if (ISO_DATETIME_PREFIX.test(value) && !ZONED_ISO_PATTERN.test(value)) {
    return new Date(`${value}Z`).getTime();
  }
  return new Date(value).getTime();
}

function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export function formatElapsed(
  startedAt: string,
  endedAt: string | null,
  now: number = Date.now(),
): string {
  const start = parseTimestamp(startedAt);
  const end = endedAt ? parseTimestamp(endedAt) : now;
  return formatDuration(end - start);
}

/**
 * Time the agent spent working on a run: every finished stretch plus the one
 * still going. A chat left open overnight between two messages did not take
 * all night.
 *
 * Older runs may have no recorded working time. One that ended without a
 * single recorded call shows a dash; the rest fall back to the time from
 * start to end, with the clock stopped while paused. A paused run has no `endedAt`, so `formatElapsed` alone counted up to now
 * and a run paused for weeks read "1296h 56m". For a paused run the clock
 * stops at `updatedAt`: the collector sets it from the runtime's own
 * `conversation.updated_at` (last state change, i.e. when it was paused or
 * last did something) or from a status/event change it observed, and does
 * not bump it on idle polls — so it is the honest "last active" time, not
 * the time of the last poll.
 */
export function formatRunElapsed(
  run: Pick<AgentOpsRun, "startedAt" | "endedAt" | "updatedAt" | "status"> &
    Partial<Pick<AgentOpsRun, "activity" | "llmCallCount" | "toolCallCount">>,
  now: number = Date.now(),
): string {
  if (run.activity) {
    const { ms, since } = run.activity;
    const current = since ? Math.max(0, now - parseTimestamp(since)) : 0;
    return formatDuration(ms + current);
  }
  if (run.endedAt && run.llmCallCount === 0 && run.toolCallCount === 0)
    return "—";
  const stoppedAt =
    run.endedAt ?? (run.status === "paused" ? run.updatedAt : null);
  return formatElapsed(run.startedAt, stoppedAt, now);
}

export function formatTimestamp(value: string, language?: string): string {
  const date = new Date(parseTimestamp(value));
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(language, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export const RUN_STATUS_LABEL_KEYS: Record<AgentOpsRunStatus, I18nKey> = {
  idle: I18nKey.AGENTOPS$STATUS_IDLE,
  running: I18nKey.AGENTOPS$STATUS_RUNNING,
  paused: I18nKey.AGENTOPS$STATUS_PAUSED,
  waiting_for_confirmation: I18nKey.AGENTOPS$STATUS_WAITING_FOR_CONFIRMATION,
  finished: I18nKey.AGENTOPS$STATUS_FINISHED,
  error: I18nKey.AGENTOPS$STATUS_ERROR,
  stuck: I18nKey.AGENTOPS$STATUS_STUCK,
  cancelled: I18nKey.AGENTOPS$STATUS_CANCELLED,
};

/** Token names, so status colour stays consistent with the design system. */
export const RUN_STATUS_COLORS: Record<AgentOpsRunStatus, string> = {
  idle: "var(--text-tertiary)",
  running: "var(--primary-500)",
  paused: "var(--warning-500)",
  waiting_for_confirmation: "var(--warning-500)",
  finished: "var(--success-500)",
  error: "var(--error-500)",
  stuck: "var(--error-500)",
  cancelled: "var(--text-tertiary)",
};

/**
 * The single definition of "active" everywhere a run list or count is shown.
 * Mirrors the collector's own `isActiveStatus()`
 * (scripts/agentops/map-events.mjs), which already drives the Overview stat
 * tile's `summary.activeRuns` count — deliberately excludes "idle", which is
 * "session open, agent not currently working", not a live run, and "stuck",
 * which the runtime has halted for good (only a new message restarts it, so
 * it belongs in History). Both agentops-overview.tsx and
 * agentops-live-runs.tsx query this same list so the "Live Runs" preview, its
 * "View all" link, and the stat tile can't drift out of sync with each other
 * again.
 */
export const ACTIVE_RUN_STATUSES: AgentOpsRunStatus[] = [
  "running",
  "paused",
  "waiting_for_confirmation",
];

export const ACTIVE_RUN_STATUSES_QUERY = ACTIVE_RUN_STATUSES.join(",");

export const RUN_PHASES: AgentOpsRunPhase[] = [
  "planning",
  "repository_inspection",
  "tool_call",
  "code_edit",
  "tests",
  "review",
  "waiting_approval",
  "completed",
];

export const RUN_PHASE_LABEL_KEYS: Record<AgentOpsRunPhase, I18nKey> = {
  planning: I18nKey.AGENTOPS$PHASE_PLANNING,
  repository_inspection: I18nKey.AGENTOPS$PHASE_REPOSITORY_INSPECTION,
  tool_call: I18nKey.AGENTOPS$PHASE_TOOL_CALL,
  code_edit: I18nKey.AGENTOPS$PHASE_CODE_EDIT,
  tests: I18nKey.AGENTOPS$PHASE_TESTS,
  review: I18nKey.AGENTOPS$PHASE_REVIEW,
  waiting_approval: I18nKey.AGENTOPS$PHASE_WAITING_APPROVAL,
  completed: I18nKey.AGENTOPS$PHASE_COMPLETED,
};

/**
 * Progress through the run's phases. This is a position in the phase order, not
 * a completion estimate — the agent-server does not report one, and inventing a
 * percentage would be the same class of lie as inventing a cost.
 */
export function phaseProgressPercent(phase: AgentOpsRunPhase): number {
  const index = RUN_PHASES.indexOf(phase);
  if (index < 0) return 0;
  return Math.round(((index + 1) / RUN_PHASES.length) * 100);
}

/**
 * What the Progress column says. The phase alone cannot be trusted to say
 * "completed": the agent's finish call sets it before the run is over, and a
 * run can still be cancelled, fail or be picked up again after that. Only a
 * finished run is shown as completed; for the others the last phase says
 * nothing about how far they got, so the status is shown with an empty bar.
 */
export function runProgress(run: Pick<AgentOpsRun, "phase" | "status">): {
  labelKey: I18nKey | undefined;
  percent: number;
} {
  if (run.phase === "completed" && run.status !== "finished")
    return { labelKey: RUN_STATUS_LABEL_KEYS[run.status], percent: 0 };
  return {
    labelKey: RUN_PHASE_LABEL_KEYS[run.phase],
    percent: phaseProgressPercent(run.phase),
  };
}

/** Last path segment of a workspace directory, for narrow table columns. */
export function shortWorkspace(workspaceId: string): string {
  if (!workspaceId || workspaceId === "unknown") return "—";
  const parts = workspaceId.split("/").filter(Boolean);
  const last = parts[parts.length - 1] ?? workspaceId;
  // A conversation without a workspace runs in a generated folder
  // (".../<conversation hex id>"): the id means nothing to a reader.
  if (GENERATED_FOLDER.test(last)) return "—";
  return last;
}

const SCRATCH_ID_LENGTH = 8;

/**
 * A short id for the generated folder of a conversation that has no project,
 * or null for a real workspace. Lists that need to tell such folders apart
 * show it instead of `shortWorkspace`'s dash.
 */
export function scratchWorkspaceId(workspacePath: string): string | null {
  const last = workspacePath.split(/[\\/]/).filter(Boolean).pop() ?? "";
  return GENERATED_FOLDER.test(last) ? last.slice(0, SCRATCH_ID_LENGTH) : null;
}

const GENERATED_FOLDER =
  /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
