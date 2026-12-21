import i18n from "i18next";
import { OPENHANDS_I18N_NAMESPACE } from "#/i18n";
import { I18nKey } from "#/i18n/declaration";
import {
  isActionEvent,
  isMessageEvent,
} from "#/types/agent-server/type-guards";
import { withoutCatchAllOptions } from "#/lib/studio/choice-options";
import { deliverReceipt } from "#/services/client-tool-receipts";
import type {
  ModernizationControlAction,
  OpenHandsEvent,
} from "#/types/agent-server/core";
import {
  CHARACTERIZE_REPORT_MAX_AGE_MS,
  CHARACTERIZE_REPORT_PATH,
  installReplayHarness,
  judgeCharacterizeReport,
  judgeReaReport,
  judgeReplayReport,
  REA_BROWSER_SCENARIO_EXAMPLE,
  REA_CHARACTERIZE_REPORT_PATH,
  REA_REPORT_PATH,
  REA_SCENARIOS_DIR,
  REPLAY_APPS_EXAMPLE,
  REPLAY_APPS_SERVER_STORE_EXAMPLE,
  REPLAY_APPS_PATH,
  REPLAY_REPORT_MAX_AGE_MS,
  REPLAY_SCENARIO_EXAMPLE,
  reaApplicability,
  readReaReport,
  readReplayApps,
  readReplayReport,
  REPLAY_HARNESS_PATH,
  REPLAY_REPORT_PATH,
  REPLAY_SCENARIOS_DIR,
  SYNTH_DIR,
  SYNTH_SQL_PATH,
  type RunInWorkspace,
} from "#/lib/modernization/replay-harness";
import {
  builtinScenarios,
  generateDataset,
  modelProblems,
  parseSchemaFile,
  primaryKeyOf,
  toSql,
  validateDataset,
  withInferredSemantics,
  type DataModel,
  type Scenario,
} from "#/lib/synth";
import { readWorkspaceFile } from "#/lib/synth/workspace";
import { buildWriteFileCommands } from "#/lib/knowledge/kt-workspace-export";
import {
  COMPONENT_KINDS,
  MIGRATION_PHASES,
  MODERNIZATION_CONTROL_COMMANDS,
  MODERNIZATION_CONTROL_TOOL_NAME,
  MODERNIZATION_RESULT_PREFIX,
  STEP_STATUSES,
  type ComponentKind,
  type MigrationPhase,
  type ModernizationControlCommand,
  type StepStatus,
} from "#/constants/modernization-control";
import {
  newModernizationId,
  planProgress,
  useModernizationStudioStore,
  type ChoiceOption,
  type ChoiceQuestion,
  type ModernizationProject,
  type PlanStep,
  type ApprovalRequest,
  type ProgressStats,
  type ProgressWatch,
  type StackComponent,
} from "#/stores/modernization-studio-store";
import { scanForSecrets } from "#/lib/environment/discovery-guard";
import { handsTurnToUser } from "#/lib/studio/turn-handoff";
import { resolveTechLogoId } from "#/components/features/modernization/tech-logos";
import {
  ACTIVE_FALLBACK_MAX_AGE_MS,
  NO_PROJECT_REPLY_MAX_AGE_MS,
  isFreshAction,
  markActionSeen,
  mayAnswerWithoutProject,
} from "#/services/studio-action-freshness";

/**
 * Dispatcher for the `modernization_control` client tool (Neo ME).
 *
 * Mirrors `onboarding-control.ts`: every command mutates the studio store
 * (which the workbench renders) and posts a receipt back into the
 * conversation, because the agent-server acknowledges client tools before
 * the browser does any work. A receipt that rejects a command always says
 * what would have been valid, so the agent can recover without guessing.
 */

const translate = (key: I18nKey): string =>
  i18n.t(key, { ns: OPENHANDS_I18N_NAMESPACE });

export type PostResultFn = (message: string) => void;

export interface DispatchContext {
  postResult: PostResultFn;
  conversationId?: string;
  /**
   * Runs a shell command in the project's workspace. Present when the studio
   * is attached to a live runtime; used to install the replay harness and to
   * read its report instead of trusting the parity numbers the agent claims.
   */
  runInWorkspace?: RunInWorkspace;
  /** Id of the ActionEvent being dispatched; dispatched at most once per tab. */
  actionId?: string;
  /**
   * Timestamp of the ActionEvent (agent-server format). When set, an old
   * action is never answered without a project and never dispatched to the
   * project merely active in this browser (BF-273).
   */
  actionAt?: string;
  /** Clock override for tests. */
  now?: () => number;
}

export const RECEIPT_NEXT_STEP =
  "Act on this now: call the next modernization_control command, or write to the user. Do not reply empty.";

export function withNextStep(message: string): string {
  if (!message.startsWith(MODERNIZATION_RESULT_PREFIX)) return message;
  try {
    const payload = JSON.parse(
      message.slice(MODERNIZATION_RESULT_PREFIX.length),
    );
    if (!payload || typeof payload !== "object" || "next" in payload) {
      return message;
    }
    return `${MODERNIZATION_RESULT_PREFIX}${JSON.stringify({ ...payload, next: RECEIPT_NEXT_STEP })}`;
  } catch {
    return message;
  }
}

export function createModernizationResultPoster(
  conversationId: string,
): PostResultFn {
  return (message: string) => {
    void deliverReceipt(conversationId, withNextStep(message));
  };
}

export function receipt(payload: Record<string, unknown>): string {
  return `${MODERNIZATION_RESULT_PREFIX}${JSON.stringify(payload)}`;
}

function postReceipt(
  context: DispatchContext,
  payload: Record<string, unknown>,
) {
  context.postResult(receipt(payload));
}

function isCommand(value: string): value is ModernizationControlCommand {
  return (MODERNIZATION_CONTROL_COMMANDS as readonly string[]).includes(value);
}

function payloadOf(
  action: ModernizationControlAction,
): Record<string, unknown> {
  const payload = action.payload;
  return payload && typeof payload === "object" ? payload : {};
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const bool = (v: unknown): boolean | undefined =>
  typeof v === "boolean" ? v : undefined;
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function kindOf(value: unknown): ComponentKind {
  const v = str(value)?.toLowerCase();
  return v && (COMPONENT_KINDS as readonly string[]).includes(v)
    ? (v as ComponentKind)
    : "other";
}

function phaseOf(value: unknown): MigrationPhase | null {
  const v = str(value)?.toLowerCase();
  return v && (MIGRATION_PHASES as readonly string[]).includes(v)
    ? (v as MigrationPhase)
    : null;
}

function statusOf(value: unknown): StepStatus | null {
  const v = str(value)?.toLowerCase().replace("in_progress", "active");
  return v && (STEP_STATUSES as readonly string[]).includes(v)
    ? (v as StepStatus)
    : null;
}

/** The project a conversation belongs to (the studio sets conversationId at start). */
export function findProjectForConversation(
  conversationId: string | undefined,
  options: { allowActiveFallback?: boolean } = {},
): ModernizationProject | null {
  if (!conversationId) return null;
  const { projects, activeProjectId } = useModernizationStudioStore.getState();
  const byConversation = Object.values(projects).find(
    (p) => p.conversationId === conversationId,
  );
  if (byConversation) return byConversation;
  // A project created a moment ago whose conversation id was not persisted
  // yet (first tool call racing the store write): fall back to the active one.
  if (options.allowActiveFallback === false) return null;
  return activeProjectId ? (projects[activeProjectId] ?? null) : null;
}

/** The live box's counter for the browser check. */
const REA_STAT = "REA browser scenarios";

/** Phases that change the codebase; they need an approval first. */
const BUILD_PHASES: readonly MigrationPhase[] = ["scaffold", "migrate", "data"];

/** The Start migration button records this approval on the user's behalf. */
export const START_MIGRATION_APPROVAL_ID = "start-migration";

/** Finishing without the browser check, when no browser works there. */
export const NO_BROWSER_APPROVAL_ID = "finish-without-browser-check";

function hasApproval(projectId: string): boolean {
  const project = useModernizationStudioStore.getState().projects[projectId];
  // The studio's own cards approve money, time or a missing browser check,
  // not the start of building.
  return Boolean(
    project?.approvals.some(
      (a) =>
        a.status === "approved" &&
        a.id !== NO_BROWSER_APPROVAL_ID &&
        !a.id.startsWith(SPEND_APPROVAL_PREFIX) &&
        !a.id.startsWith(NO_PROGRESS_APPROVAL_PREFIX),
    ),
  );
}

/** A real, green test run: counts reported and nothing failing. */
export function verificationIsGreen(stats: ProgressStats): {
  ok: boolean;
  reason?: string;
} {
  const total = stats.testsTotal ?? 0;
  const passing = stats.testsPassing ?? 0;
  if (total <= 0) return { ok: false, reason: "no_tests_reported" };
  if (passing < total) {
    return { ok: false, reason: `tests_failing:${total - passing}` };
  }
  return { ok: true };
}

/**
 * Behavioural parity: ONE black-box suite (HTTP/CLI/browser level, never
 * importing the implementation) run against the legacy app and the new app,
 * every case passing against both. Unit tests ported per language can drift
 * with the code they test (run 2 shipped a reworded 404 body that its own
 * ported tests accepted); a shared suite cannot.
 *
 * It must also be differential and cover legacy data. Live run 3 (flaskr to
 * Express) reported 11/11 hand-written cases green while an independent
 * differential replay found 28 of 37 pages different and every user created
 * by the old app locked out (scrypt hashes): hand-written assertions only
 * check what their author thought of.
 */
export function parityIsComplete(stats: ProgressStats): {
  ok: boolean;
  reason?: string;
} {
  const total = stats.parityTotal ?? 0;
  const passing = stats.parityPassing ?? 0;
  if (total <= 0) return { ok: false, reason: "no_parity_reported" };
  if (passing < total) {
    return { ok: false, reason: `parity_failing:${total - passing}` };
  }
  if (stats.parityDifferential !== true) {
    return { ok: false, reason: "parity_not_differential" };
  }
  if (!stats.noPersistentData && (stats.legacyDataCases ?? 0) <= 0) {
    return { ok: false, reason: "no_legacy_data_cases" };
  }
  return { ok: true };
}

/** What still blocks `complete`, in the words the receipt uses. */
export function completionBlockers(project: ModernizationProject): string[] {
  const missing: string[] = [];
  if (!project.plan.some((s) => s.phase === "verify" && s.status === "done")) {
    missing.push("verify_step_done");
  }
  const green = verificationIsGreen(project.stats);
  if (!green.ok) missing.push(green.reason ?? "tests");
  const parity = parityIsComplete(project.stats);
  if (!parity.ok) missing.push(parity.reason ?? "parity");
  if (project.checkpoints.length === 0) missing.push("checkpoint");
  return missing;
}

/**
 * Auto-continue after a card is answered.
 *
 * A receipt can land while the model is mid-turn; the model then answers the
 * turn it was already composing ("waiting for your approval…") and ends,
 * leaving the run idle although its input is already there. Seen on the
 * second live run. When the agent goes idle shortly after a receipt and the
 * studio has nothing else pending, one nudge gets it moving; never more than
 * one per receipt, never while something is still waiting on the user.
 */
export const AUTO_CONTINUE_WINDOW_MS = 120_000;
export const AUTO_CONTINUE_MESSAGE =
  "Your input arrived in the receipt above (the card was answered). Call describe to re-read the project state, then continue with the next step now.";

export function shouldAutoContinue({
  agentIdle,
  lastReceiptAt,
  nudgedForReceiptAt,
  now,
  project,
  handedBack = false,
}: {
  agentIdle: boolean;
  lastReceiptAt: number | null;
  nudgedForReceiptAt: number | null;
  now: number;
  project: Pick<ModernizationProject, "status" | "questions" | "approvals">;
  /** The agent acted on the answer, then asked the user to say when. */
  handedBack?: boolean;
}): boolean {
  if (!agentIdle || lastReceiptAt === null) return false;
  if (nudgedForReceiptAt === lastReceiptAt || handedBack) return false;
  if (now - lastReceiptAt > AUTO_CONTINUE_WINDOW_MS) return false;
  if (project.status === "done" || project.status === "paused") return false;
  if (project.questions.some((q) => q.status === "open")) return false;
  if (project.approvals.some((a) => a.status === "pending")) return false;
  return true;
}

/**
 * Continue mid-plan. Gemini regularly ends a turn with "Now I'll start the
 * characterization tests" and stops (flaskr run 3, right after set_plan),
 * leaving a run with pending steps and nothing waiting on the user. When the
 * agent goes idle mid-plan, with no open card or approval and without having
 * just asked the user something, nudge it once per idle period, and give up
 * after a few nudges in a row that produced no progress.
 */
export const MID_PLAN_MAX_NUDGES = 3;
export const MID_PLAN_CONTINUE_MESSAGE =
  "You ended your turn but there is still work to do and nothing is waiting on me. Call describe if you need the state, then continue with the next step. Keep going until a card or approval needs me, or the migration is complete.";

export const STUCK_CONTINUE_MESSAGE =
  "The runtime stopped you for repeating the same actions. Step back instead of retrying: re-run the replay, read the differences it prints, decide whether each is a real behaviour difference in the new app or leftover data / a non-deterministic scenario (then fix the reset or the scenario), and change approach. Never edit the legacy app to make parity pass. Then continue with the plan.";

export function shouldContinueMidPlan({
  agentIdle,
  idleAt,
  nudgedForIdleAt,
  nudgesWithoutProgress,
  lastAgentText,
  sawRunning,
  project,
}: {
  agentIdle: boolean;
  /** The agent worked while this page was open. */
  sawRunning: boolean;
  idleAt: number | null;
  nudgedForIdleAt: number | null;
  nudgesWithoutProgress: number;
  lastAgentText: string | null;
  project: Pick<
    ModernizationProject,
    "status" | "questions" | "approvals" | "plan"
  >;
}): boolean {
  if (!agentIdle || idleAt === null || nudgedForIdleAt === idleAt) return false;
  if (nudgesWithoutProgress >= MID_PLAN_MAX_NUDGES) return false;
  if (project.status === "done" || project.status === "paused") return false;
  // No plan yet is unfinished work too: a run stopped after reading the
  // repository, before its first card, and stayed there. Opening a project
  // left at that point long ago must not set it going again, though.
  if (project.plan.length === 0 && !sawRunning) return false;
  if (
    project.plan.length > 0 &&
    !project.plan.some((s) => s.status === "pending" || s.status === "active")
  )
    return false;
  if (project.questions.some((q) => q.status === "open")) return false;
  if (project.approvals.some((a) => a.status === "pending")) return false;
  // A question to the user in plain text is a legitimate stop.
  if (handsTurnToUser(lastAgentText)) return false;
  return true;
}

/**
 * Spend checkpoint. A Gemini run once spent $35 looping on one environment
 * problem with nobody watching. Each project has an approved spend limit
 * (SPEND_STEP_USD to start); when a running conversation reaches it, the
 * studio pauses the run and asks the user before spending another step.
 */
export const SPEND_STEP_USD = 10;
export const SPEND_APPROVAL_PREFIX = "spend-";

export function spendApprovalId(limitUsd: number): string {
  return `${SPEND_APPROVAL_PREFIX}${limitUsd}`;
}

export function shouldPauseForSpend({
  costUsd,
  limitUsd,
  running,
  approvals,
}: {
  costUsd: number | null | undefined;
  limitUsd: number;
  running: boolean;
  approvals: Pick<ApprovalRequest, "id">[];
}): boolean {
  if (!running || typeof costUsd !== "number") return false;
  if (costUsd < limitUsd) return false;
  return !approvals.some((a) => a.id === spendApprovalId(limitUsd));
}

/**
 * No-progress watch. An agent can stay busy for an hour on one obstacle (a
 * browser that would not start: 47 minutes and $4 on step 3 of 13) without
 * ever going idle, so none of the nudges above fire. Running time and spend
 * since the last real progress are counted; past a limit the studio tells
 * the agent to step back, once more later, and then pauses and asks the user.
 */
export const NO_PROGRESS_MS = 12 * 60_000;
export const NO_PROGRESS_USD = 1.5;
export const NO_PROGRESS_MAX_NOTICES = 2;
export const NO_PROGRESS_APPROVAL_PREFIX = "no-progress-";
export const NO_PROGRESS_MESSAGE =
  "The studio has seen no step, counter, file count or checkpoint move for a while. If work did move, report it now with update_progress and carry on. If you are fighting a tool, a browser, an install or the environment: stop. Do not retry it a third time, read the tool's source code, write wrappers around it or wait in long sleep loops. Take the verdict you have, record the obstacle in a checkpoint and a log line, and go on with the next piece of work that does not need it. If nothing can go on without it, ask me with ask_choice.";

/** What counts as progress: anything the plan or its counters show. */
export function progressMarker(
  project: Pick<
    ModernizationProject,
    "plan" | "stats" | "checkpoints" | "components" | "questions" | "approvals"
  >,
): string {
  const { stats } = project;
  return [
    project.plan.map((s) => `${s.id}=${s.status}`).join(","),
    project.checkpoints.at(-1)?.id ?? "",
    project.components.length,
    project.questions.filter((q) => q.status === "answered").length,
    project.questions.length,
    project.approvals.filter((a) => a.status !== "pending").length,
    stats.filesDone,
    stats.testsTotal,
    stats.testsPassing,
    stats.parityTotal,
    stats.parityPassing,
    stats.endpointsDone,
  ].join("|");
}

/**
 * The watch after `elapsedMs` more of running at `costUsd` in total. A gap
 * longer than a couple of ticks (a sleeping laptop) is not running time.
 */
export function advanceProgressWatch(
  watch: ProgressWatch | undefined,
  {
    marker,
    costUsd,
    elapsedMs,
  }: { marker: string; costUsd: number | null; elapsedMs: number },
): ProgressWatch {
  if (watch?.marker !== marker) {
    return { marker, costUsd, runningMs: 0, notices: 0 };
  }
  return {
    ...watch,
    costUsd: watch.costUsd ?? costUsd,
    runningMs: watch.runningMs + Math.min(Math.max(elapsedMs, 0), 60_000),
  };
}

export function noProgressAction(
  watch: ProgressWatch,
  costUsd: number | null,
): "none" | "notice" | "ask" {
  const spent =
    costUsd === null || watch.costUsd === null ? 0 : costUsd - watch.costUsd;
  const due = watch.notices + 1;
  if (
    watch.runningMs < NO_PROGRESS_MS * due &&
    // A few long calls can cost a lot in a minute and be fine.
    (spent < NO_PROGRESS_USD * due || watch.runningMs < 4 * 60_000 * due)
  )
    return "none";
  return watch.notices >= NO_PROGRESS_MAX_NOTICES ? "ask" : "notice";
}

/** Payload shapes, handed to the agent by `describe`. */
export const COMMAND_SHAPES = Object.freeze({
  describe:
    "{} | {synth_data: {schema_path: 'parity/schema.sql' (SQL DDL, schema.prisma or OpenAPI JSON of the LEGACY store), scenario?: smoke|realistic|edge_cases (default realistic), counts?: {[entity]: number}, tables?: [only these], exclude?: [never these], seed?, dialect?: sqlite|postgres|mysql (of the legacy store; read from the DDL when left out), target_dialect?: sqlite|postgres|mysql (when the new app uses another store: also writes parity/synth/fixture.<dialect>.sql)}} -> the project state; with synth_data it also writes parity/synth/{fixture.sql, dataset.json, model.json} and returns rows per entity, validation and sample primary keys",
  record_discovery:
    "{components:[{id?, name, kind: frontend|backend|api|database|mobile|desktop|jobs|messaging|infra|tests|build|auth|other, language?, framework?, version?, logo?, summary?, evidence:[string], target?:{language?, framework?, logo?, note?}}]}",
  ask_choice:
    "{question_id, title, prompt?, kind: single|multi, options:[{id, label, description?, logo?, recommended?}], allow_other?: boolean, component_id?} -> wait for {status:'answered', question_id, selected, other?}",
  set_plan:
    "{steps:[{id, phase: understand|interview|specify|characterize|scaffold|migrate|data|verify|report, title, status?, weight?, note?}], current_step_id?}",
  request_approval:
    "{approval_id?, what, why?} -> wait for {status:'approved'|'changes', approval_id, comment?}",
  update_progress:
    "{step_id?, status?: pending|active|done|skipped|failed, note?, stats?:{files_total?, files_done?, tests_total?, tests_passing?, parity_total?, parity_passing?, parity_differential?: boolean, legacy_data_cases?, no_persistent_data?: boolean, endpoints_total?, endpoints_done?, extra?:{[label]: string}}}",
  log: "{text, level?: info|warn|error|success, step_id?}",
  checkpoint:
    "{label, step_id?, state:{...anything you need to resume, no secrets}}",
  complete: "{summary, verification?:{...}, artifacts?:[paths]}",
});

function describeProject(project: ModernizationProject) {
  const progress = planProgress(project.plan);
  const openQuestions = project.questions.filter((q) => q.status === "open");
  const last = project.checkpoints[project.checkpoints.length - 1] ?? null;
  return {
    project: {
      id: project.id,
      name: project.name,
      source: project.source,
      status: project.status,
    },
    resumed: project.checkpoints.length > 0 || project.plan.length > 0,
    components: project.components.map(({ at: _at, ...c }) => c),
    answers: project.questions
      .filter((q) => q.status === "answered")
      .map((q) => ({
        question_id: q.id,
        title: q.title,
        selected: q.selected,
        other: q.other,
        component_id: q.componentId,
      })),
    open_questions: openQuestions.map((q) => q.id),
    pending_approvals: project.approvals
      .filter((a) => a.status === "pending")
      .map((a) => a.id),
    plan: project.plan,
    current_step_id: project.currentStepId,
    progress: {
      steps_done: progress.done,
      steps_total: progress.total,
      ...project.stats,
    },
    last_checkpoint: last,
    report: project.report,
    commands: COMMAND_SHAPES,
  };
}

function parseComponents(raw: unknown): {
  components: StackComponent[];
  skipped: unknown[];
} {
  const components: StackComponent[] = [];
  const skipped: unknown[] = [];
  const now = new Date().toISOString();
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry !== "object") {
      skipped.push(entry);
      continue;
    }
    const e = entry as Record<string, unknown>;
    const name = str(e.name);
    if (!name) {
      skipped.push(entry);
      continue;
    }
    const target =
      e.target && typeof e.target === "object"
        ? (e.target as Record<string, unknown>)
        : null;
    components.push({
      id: str(e.id) ?? slug(name),
      name,
      kind: kindOf(e.kind),
      language: str(e.language),
      framework: str(e.framework),
      version: str(e.version),
      logo:
        str(e.logo) ??
        resolveTechLogoId(str(e.framework)) ??
        resolveTechLogoId(str(e.language)) ??
        undefined,
      summary: str(e.summary),
      evidence: strList(e.evidence),
      target: target
        ? {
            language: str(target.language),
            framework: str(target.framework),
            logo:
              str(target.logo) ??
              resolveTechLogoId(str(target.framework)) ??
              resolveTechLogoId(str(target.language)) ??
              undefined,
            note: str(target.note),
          }
        : undefined,
      at: now,
    });
  }
  return { components, skipped };
}

function parseOptions(raw: unknown): ChoiceOption[] {
  const options: ChoiceOption[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const label = str(e.label);
    if (!label) continue;
    options.push({
      id: str(e.id) ?? slug(label),
      label,
      description: str(e.description),
      logo: str(e.logo) ?? resolveTechLogoId(label) ?? undefined,
      recommended: e.recommended === true,
    });
  }
  return options;
}

const stepCount = (count: number) =>
  `${count} ${count === 1 ? "step" : "steps"}`;

function parseSteps(raw: unknown): { steps: PlanStep[]; invalid: unknown[] } {
  const steps: PlanStep[] = [];
  const invalid: unknown[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry !== "object") {
      invalid.push(entry);
      continue;
    }
    const e = entry as Record<string, unknown>;
    const title = str(e.title);
    const phase = phaseOf(e.phase);
    if (!title || !phase) {
      invalid.push(entry);
      continue;
    }
    steps.push({
      id: str(e.id) ?? `${phase}-${slug(title)}`,
      phase,
      title,
      status: statusOf(e.status) ?? "pending",
      note: str(e.note),
      weight: num(e.weight),
    });
  }
  return { steps, invalid };
}

function parseStats(raw: unknown): ProgressStats | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const extra: Record<string, string> = {};
  if (s.extra && typeof s.extra === "object") {
    for (const [k, v] of Object.entries(s.extra as Record<string, unknown>)) {
      if (typeof v === "string" || typeof v === "number") extra[k] = String(v);
    }
  }
  const stats: ProgressStats = {
    filesTotal: num(s.files_total),
    filesDone: num(s.files_done),
    testsTotal: num(s.tests_total),
    testsPassing: num(s.tests_passing),
    parityTotal: num(s.parity_total),
    parityPassing: num(s.parity_passing),
    parityDifferential: bool(s.parity_differential),
    legacyDataCases: num(s.legacy_data_cases),
    noPersistentData: bool(s.no_persistent_data),
    endpointsTotal: num(s.endpoints_total),
    endpointsDone: num(s.endpoints_done),
    extra: Object.keys(extra).length ? extra : undefined,
  };
  // Drop undefined keys so merging never erases a known counter.
  return Object.fromEntries(
    Object.entries(stats).filter(([, v]) => v !== undefined),
  ) as ProgressStats;
}

/**
 * Tables that belong to the framework, not to the application's data: a
 * migration ledger, sessions, permissions, the admin log. Synth rows there
 * are garbage at best (the Django run got 200 fake migration records).
 */
const FRAMEWORK_TABLES =
  /^(sqlite_sequence|django_(migrations|content_type|session|admin_log|site)|auth_(permission|group|group_permissions)|\w+_(groups|user_permissions)|alembic_version|schema_migrations|ar_internal_metadata|knex_migrations(_lock)?|_prisma_migrations|migrations|typeorm_metadata|flyway_schema_history|__efmigrationshistory)$/i;

function isFrameworkTable(table: string): boolean {
  return FRAMEWORK_TABLES.test(table);
}

/**
 * Neo Synth inside Neo ME: a validated dataset generated from the legacy
 * store's schema, written to parity/synth/ so the harness can load the same
 * rows into both apps. Rides on describe's payload (see the command list).
 */
const SYNTH_DIALECTS = ["sqlite", "postgres", "mysql"] as const;
type SynthDialect = (typeof SYNTH_DIALECTS)[number];

function dialectOf(value: unknown): SynthDialect | null {
  const text = str(value)?.toLowerCase();
  if (text === "postgresql") return "postgres";
  if (text === "mariadb") return "mysql";
  return SYNTH_DIALECTS.find((d) => d === text) ?? null;
}

/** The dialect a schema dump is written in, from what only that one uses. */
export function dialectOfDdl(ddl: string): SynthDialect {
  if (
    /postgresql database dump|provider\s*=\s*"postgres|\b(big|small)?serial\b|\bjsonb\b|\bcharacter varying\b|\btimestamptz\b|\bwith(out)? time zone\b|\bcreate extension\b|\bnextval\(/i.test(
      ddl,
    )
  )
    return "postgres";
  if (
    /mysql dump|provider\s*=\s*"mysql"|\bengine\s*=|\bauto_increment\b/i.test(
      ddl,
    )
  )
    return "mysql";
  return "sqlite";
}

async function synthData(
  payload: Record<string, unknown>,
  project: ModernizationProject,
  projectId: string,
  context: DispatchContext,
  store: ReturnType<typeof useModernizationStudioStore.getState>,
  now: string,
): Promise<void> {
  const schemaPath = str(payload.schema_path);
  if (!schemaPath) {
    postReceipt(context, {
      status: "rejected",
      reason: "missing_schema_path",
      shape: COMMAND_SHAPES.describe,
    });
    return;
  }
  if (!context.runInWorkspace) {
    postReceipt(context, {
      status: "rejected",
      reason: "no_runtime",
      guidance:
        "The studio cannot read the workspace right now; retry once the conversation is connected.",
    });
    return;
  }
  const content = await readWorkspaceFile(context.runInWorkspace, schemaPath);
  if (content === null) {
    postReceipt(context, {
      status: "rejected",
      reason: "schema_not_found",
      detail: schemaPath,
      guidance:
        "Dump the legacy store's DDL first (e.g. sqlite3 <db> .schema > parity/schema.sql, pg_dump --schema-only, or point at schema.prisma / an OpenAPI JSON), then call synth_data again.",
    });
    return;
  }
  const parsed = parseSchemaFile(schemaPath, content);
  const only = strList(payload.tables);
  const exclude = strList(payload.exclude);
  const skipped: string[] = [];
  const entities = parsed.entities.filter((e) => {
    const table = e.table ?? e.name;
    const keep =
      (only.length ? only.includes(table) || only.includes(e.id) : true) &&
      !exclude.includes(table) &&
      !exclude.includes(e.id) &&
      !isFrameworkTable(table);
    if (!keep) skipped.push(table);
    return keep;
  });
  const model: DataModel = {
    entities: entities.map(withInferredSemantics),
    rules: [],
    flows: [],
  };
  const problems = modelProblems(model);
  if (model.entities.length === 0 || problems.length) {
    postReceipt(context, {
      status: "rejected",
      reason: model.entities.length ? "model_problems" : "no_entities",
      problems,
      warnings: parsed.warnings.slice(0, 10),
      guidance:
        "The schema file did not yield a usable data model. Give synth_data a complete DDL of the legacy store (every table the app reads) and check the warnings.",
    });
    return;
  }
  const scenarioId = str(payload.scenario) ?? "realistic";
  const base: Scenario | undefined = builtinScenarios(model).find(
    (sc) => sc.id === scenarioId,
  );
  if (!base) {
    postReceipt(context, {
      status: "rejected",
      reason: "unknown_scenario",
      valid: builtinScenarios(model).map((sc) => sc.id),
    });
    return;
  }
  const counts = { ...base.counts };
  if (payload.counts && typeof payload.counts === "object") {
    for (const [k, v] of Object.entries(
      payload.counts as Record<string, unknown>,
    )) {
      if (typeof v === "number" && v >= 0) counts[k] = Math.floor(v);
    }
  }
  const seed = num(payload.seed) ?? 20261021;
  const dataset = generateDataset(model, { ...base, counts }, { seed });
  const validation = validateDataset(model, dataset);
  const failed = validation.checks
    .filter((c) => !c.passed)
    .slice(0, 10)
    .map((c) => ({
      entity: c.entity,
      check: c.label,
      failures: c.failures,
      samples: c.samples.slice(0, 3),
    }));
  const sampleIds: Record<string, unknown[]> = {};
  const rows: Record<string, number> = {};
  for (const entity of model.entities) {
    const pk = primaryKeyOf(entity)?.name;
    const table = dataset.tables[entity.id] ?? [];
    rows[entity.table ?? entity.name] = table.length;
    if (pk)
      sampleIds[entity.table ?? entity.name] = table
        .slice(0, 3)
        .map((r) => r[pk]);
  }
  const dialect = dialectOf(payload.dialect) ?? dialectOfDdl(content);
  const targetDialect = dialectOf(payload.target_dialect);
  const files = [
    { path: SYNTH_SQL_PATH, content: toSql(model, dataset, dialect) },
    ...(targetDialect && targetDialect !== dialect
      ? [
          {
            path: `${SYNTH_DIR}/fixture.${targetDialect}.sql`,
            content: toSql(model, dataset, targetDialect),
          },
        ]
      : []),
    {
      path: `${SYNTH_DIR}/dataset.json`,
      content: `${JSON.stringify(dataset, null, 2)}\n`,
    },
    {
      path: `${SYNTH_DIR}/model.json`,
      content: `${JSON.stringify(model, null, 2)}\n`,
    },
  ];
  const commands = [
    `mkdir -p ${SYNTH_DIR}`,
    ...files.flatMap(buildWriteFileCommands),
  ];
  for (const command of commands) {
    const result = await context.runInWorkspace(command);
    if (result.exit_code !== 0) {
      postReceipt(context, {
        status: "rejected",
        reason: "write_failed",
        detail: result.stderr?.trim() || command,
      });
      return;
    }
  }
  store.appendLog(projectId, {
    id: newModernizationId("log"),
    level: "success",
    text: `Neo Synth: ${Object.values(rows).reduce((a, b) => a + b, 0)} rows across ${model.entities.length} tables written to ${SYNTH_DIR}`,
    at: now,
  });
  store.mergeStats(projectId, {
    extra: {
      ...(project.stats.extra ?? {}),
      "Synth rows": String(Object.values(rows).reduce((a, b) => a + b, 0)),
    },
  });
  postReceipt(context, {
    status: validation.ok ? "ok" : "rejected",
    reason: validation.ok ? undefined : "synth_validation_failed",
    failed_checks: failed.length ? failed : undefined,
    entities: model.entities.map((e) => e.table ?? e.name),
    skipped_tables: skipped.length ? skipped : undefined,
    rows,
    sample_primary_keys: sampleIds,
    files: files.map((f) => f.path),
    dialect,
    warnings: parsed.warnings.slice(0, 10),
    next: `${
      dialect === "sqlite"
        ? `Add "synth": {"sql": "${SYNTH_SQL_PATH}"} to ${REPLAY_APPS_PATH} (the harness loads the rows into every SQLite store after the fixture; an app on another store loads them in its own "reset", with "loaded_by": "reset")`
        : `Add "synth": {"sql": "${SYNTH_SQL_PATH}", "loaded_by": "reset"} to ${REPLAY_APPS_PATH} and make each app's "reset" recreate its database from a dump and then load $NEOME_SYNTH_SQL (see apps_json_server_store_example in describe)`
    }, then write scenarios with "synthData": true that read these rows through the app (list pages, detail pages by the sample ids above, searches). The studio refuses characterize and verify without them.`,
  });
  return;
}

export async function handleModernizationControlAction(
  action: ModernizationControlAction,
  context: DispatchContext,
): Promise<void> {
  const store = useModernizationStudioStore.getState();
  const payload = payloadOf(action);

  if (!isCommand(action.command)) {
    if (mayAnswerWithoutProject(context))
      postReceipt(context, {
        status: "rejected",
        reason: "unknown_command",
        valid_commands: MODERNIZATION_CONTROL_COMMANDS,
      });
    return;
  }

  // History a fresh tab or a socket resend replays: never answer it, since
  // the reply would wake the agent (BF-279). Checked before the tab's
  // dedupe, which a new tab starts empty.
  if (
    !isFreshAction(
      context.actionAt,
      (context.now ?? Date.now)(),
      NO_PROJECT_REPLY_MAX_AGE_MS,
    )
  )
    return;

  const project = findProjectForConversation(context.conversationId, {
    allowActiveFallback: isFreshAction(
      context.actionAt,
      (context.now ?? Date.now)(),
      ACTIVE_FALLBACK_MAX_AGE_MS,
    ),
  });
  if (!project) {
    // A historic call re-sent by the socket must not wake the agent.
    if (!mayAnswerWithoutProject(context)) return;
    postReceipt(context, {
      status: "rejected",
      reason: "no_project",
      guidance:
        "This conversation is not attached to a Neo ME project. Ask the user to open the studio from the Neo ME page.",
    });
    return;
  }
  // A reconnect that re-sends the same event in this tab must not run the
  // command twice.
  if (!markActionSeen(context.conversationId, context.actionId)) return;
  // Not for a project from before the list existed: replayMissed starts it.
  if (context.actionId && project.handledActionIds)
    store.markActionHandled(project.id, context.actionId);
  const projectId = project.id;
  const now = new Date().toISOString();

  switch (action.command) {
    case "describe": {
      if (payload.synth_data && typeof payload.synth_data === "object") {
        await synthData(
          payload.synth_data as Record<string, unknown>,
          project,
          projectId,
          context,
          store,
          now,
        );
        return;
      }
      const harness = context.runInWorkspace
        ? await installReplayHarness(context.runInWorkspace)
        : false;
      postReceipt(context, {
        status: "ok",
        ...describeProject(project),
        ...(harness
          ? {
              replay_harness: {
                path: REPLAY_HARNESS_PATH,
                scenarios_dir: REPLAY_SCENARIOS_DIR,
                report: REPLAY_REPORT_PATH,
                characterize: `node ${REPLAY_HARNESS_PATH} --characterize --apps ${REPLAY_APPS_PATH} ${REPLAY_SCENARIOS_DIR}`,
                usage: `node ${REPLAY_HARNESS_PATH} --apps ${REPLAY_APPS_PATH} ${REPLAY_SCENARIOS_DIR}`,
                apps_json_example: REPLAY_APPS_EXAMPLE,
                apps_json_server_store_example:
                  REPLAY_APPS_SERVER_STORE_EXAMPLE,
                scenario_example: REPLAY_SCENARIO_EXAMPLE,
                rea_lane: `node ${REPLAY_HARNESS_PATH} --rea --apps ${REPLAY_APPS_PATH} ${REA_SCENARIOS_DIR}  (add --characterize before building)`,
                rea_browser_scenario_example: REA_BROWSER_SCENARIO_EXAMPLE,
                synth: `Call describe with {synth_data: {schema_path: "<legacy schema file>"}} first; then put "synth": {"sql": "${SYNTH_SQL_PATH}"} in ${REPLAY_APPS_PATH} and add scenarios with "synthData": true that read the generated rows (ids in ${SYNTH_DIR}/dataset.json) through both apps.`,
                note: "Use exactly these formats (the harness rejects unknown keys; full reference at the top of the file). Characterize before building: the studio reads .neome/characterize-report.json before a characterize step can be done, and .neome/replay-report.json before a verify step can be done.",
              },
            }
          : {}),
      });
      return;
    }

    case "record_discovery": {
      const scan = scanForSecrets(payload);
      if (!scan.ok) {
        postReceipt(context, {
          status: "rejected",
          reason: "looks_like_credential",
          detail: scan.reason,
          guidance:
            "Never record secrets. Reference them by environment-variable name.",
        });
        return;
      }
      const { components, skipped } = parseComponents(payload.components);
      if (components.length === 0) {
        postReceipt(context, {
          status: "rejected",
          reason: "no_components",
          shape: COMMAND_SHAPES.record_discovery,
          skipped,
        });
        return;
      }
      store.upsertComponents(projectId, components);
      if (project.status === "intake")
        store.setStatus(projectId, "discovering");
      store.appendLog(projectId, {
        id: newModernizationId("log"),
        level: "info",
        text: `Discovered ${components.map((c) => c.name).join(", ")}`,
        at: now,
      });
      postReceipt(context, {
        status: "ok",
        recorded: [...new Set(components.map((c) => c.id))],
        skipped: skipped.length ? skipped : undefined,
        components_total:
          useModernizationStudioStore.getState().projects[projectId]?.components
            .length ?? components.length,
      });
      return;
    }

    case "ask_choice": {
      const title = str(payload.title);
      const options = parseOptions(payload.options);
      const kind = str(payload.kind) === "multi" ? "multi" : "single";
      if (!title || options.length === 0) {
        postReceipt(context, {
          status: "rejected",
          reason: !title ? "missing_title" : "no_options",
          shape: COMMAND_SHAPES.ask_choice,
        });
        return;
      }
      const question: ChoiceQuestion = {
        id: str(payload.question_id) ?? slug(title),
        title,
        prompt: str(payload.prompt),
        kind,
        options: withoutCatchAllOptions(options, payload.allow_other !== false),
        allowOther: payload.allow_other !== false,
        componentId: str(payload.component_id),
        status: "open",
        selected: [],
        at: now,
      };
      store.askQuestion(projectId, question);
      if (project.status === "intake" || project.status === "discovering") {
        store.setStatus(projectId, "interviewing");
      }
      postReceipt(context, {
        status: "pending_user",
        question_id: question.id,
        guidance:
          "The card is on screen. Tell the user in one short sentence to pick on the right, then stop and wait for the answered receipt.",
      });
      return;
    }

    case "set_plan": {
      const { steps, invalid } = parseSteps(payload.steps);
      if (steps.length === 0) {
        postReceipt(context, {
          status: "rejected",
          reason: "no_valid_steps",
          shape: COMMAND_SHAPES.set_plan,
          invalid,
        });
        return;
      }
      if (project.components.length === 0) {
        postReceipt(context, {
          status: "rejected",
          reason: "discovery_required",
          guidance:
            "Call record_discovery for the legacy stack before planning.",
        });
        return;
      }
      const currentStepId =
        str(payload.current_step_id) ??
        steps.find((s) => s.status === "active")?.id ??
        null;
      store.setPlan(projectId, steps, currentStepId);
      const { total } = planProgress(steps);
      const skippedSteps = steps.length - total;
      store.appendLog(projectId, {
        id: newModernizationId("log"),
        level: "success",
        text: `Plan published: ${stepCount(total)}${skippedSteps ? ` (${skippedSteps} skipped)` : ""}`,
        at: now,
      });
      postReceipt(context, {
        status: "ok",
        steps: steps.map((s) => s.id),
        invalid: invalid.length ? invalid : undefined,
      });
      return;
    }

    case "request_approval": {
      const what = str(payload.what);
      if (!what) {
        postReceipt(context, {
          status: "rejected",
          reason: "missing_what",
          shape: COMMAND_SHAPES.request_approval,
        });
        return;
      }
      const id = str(payload.approval_id) ?? newModernizationId("ap");
      store.requestApproval(projectId, {
        id,
        what,
        why: str(payload.why),
        status: "pending",
        at: now,
      });
      postReceipt(context, {
        status: "pending_user",
        approval_id: id,
        guidance:
          "Tell the user in one sentence what you are waiting on, then stop until the approval receipt arrives.",
      });
      return;
    }

    case "update_progress": {
      const stepId = str(payload.step_id);
      const status = statusOf(payload.status);
      const stats = parseStats(payload.stats);
      let verifiedParity: ProgressStats | null = null;
      const note = str(payload.note);
      if (!stepId && !stats) {
        postReceipt(context, {
          status: "rejected",
          reason: "nothing_to_update",
          shape: COMMAND_SHAPES.update_progress,
        });
        return;
      }
      if (stepId) {
        if (!project.plan.some((s) => s.id === stepId)) {
          postReceipt(context, {
            status: "rejected",
            reason: "unknown_step",
            known_steps: project.plan.map((s) => s.id),
          });
          return;
        }
        const step = project.plan.find((s) => s.id === stepId);
        // No shortcuts, enforced: building starts only after an approval
        // (request_approval, or the user's Start migration button) and
        // verification is only "done" when a real test run is green.
        if (
          status === "active" &&
          step &&
          BUILD_PHASES.includes(step.phase) &&
          !hasApproval(projectId)
        ) {
          postReceipt(context, {
            status: "rejected",
            reason: "approval_required",
            guidance:
              "Call request_approval (what: start building the target) and wait for the approved receipt, or let the user press Start migration.",
          });
          return;
        }
        if (
          status === "done" &&
          step?.phase === "characterize" &&
          context.runInWorkspace
        ) {
          const noPersistentData =
            { ...project.stats, ...(stats ?? {}) }.noPersistentData === true;
          const verdict = judgeCharacterizeReport(
            await readReplayReport(
              context.runInWorkspace,
              CHARACTERIZE_REPORT_PATH,
            ),
            { now: (context.now ?? Date.now)(), noPersistentData },
          );
          if (!verdict.ok) {
            await installReplayHarness(context.runInWorkspace);
            postReceipt(context, {
              status: "rejected",
              reason: "characterization_not_proven",
              detail: verdict.reason,
              differences: verdict.differences,
              guidance: `Write ${REPLAY_APPS_PATH} (legacy app at least, with "synth": {"sql": "${SYNTH_SQL_PATH}"} after synth_data) and scenarios in ${REPLAY_SCENARIOS_DIR} in the formats from describe, then run node ${REPLAY_HARNESS_PATH} --characterize --apps ${REPLAY_APPS_PATH} ${REPLAY_SCENARIOS_DIR}. Every scenario must give identical results twice against the legacy app on the fresh fixture (with the Neo Synth rows loaded) before building starts, and the scenarios must reach the legacy app's error paths (4xx pages and responses: missing records, forbidden actions, bad input, wrong methods).`,
            });
            return;
          }
          const rea = judgeReaReport(
            await readReaReport(
              context.runInWorkspace,
              REA_CHARACTERIZE_REPORT_PATH,
            ),
            {
              now: (context.now ?? Date.now)(),
              kind: "rea-characterize",
              ...reaApplicability(await readReplayApps(context.runInWorkspace)),
              maxAgeMs: CHARACTERIZE_REPORT_MAX_AGE_MS,
            },
          );
          if (!rea.ok && rea.blocked) {
            // The harness tried every browser on a page of its own and none
            // opened. Nothing the agent does changes that, and insisting made
            // it debug the browser for half an hour. The HTTP replay above is
            // proven; the gap is shown and decided on by the user at verify.
            store.appendLog(projectId, {
              id: newModernizationId("log"),
              level: "warn",
              text: translate(I18nKey.NEOME$BROWSER_BLOCKED_LOG),
              stepId,
              at: now,
            });
            store.mergeStats(projectId, {
              extra: {
                [REA_STAT]: translate(I18nKey.NEOME$BROWSER_NOT_RUN),
              },
            });
          } else if (!rea.ok) {
            postReceipt(context, {
              status: "rejected",
              reason: "rea_characterization_not_proven",
              detail: rea.reason,
              changed: rea.changed,
              guidance: `Record the legacy app's real browser behaviour with REA: write capture_browser_scenario inputs (format from describe, origin as {{BASE}}, no "browser" key) in ${REA_SCENARIOS_DIR} covering the main user journeys, put "rea": {} in ${REPLAY_APPS_PATH} (the harness finds the browser), then run node ${REPLAY_HARNESS_PATH} --rea --characterize --apps ${REPLAY_APPS_PATH} ${REA_SCENARIOS_DIR}. REA must report every scenario unchanged between two fresh runs of the legacy app. If the harness says BROWSER CHECK BLOCKED, do not debug the browser: mark this step done again and the studio accepts that report. Only a tool with no browser-facing surface (a CLI, a library) may set "rea": {"not_applicable": "<reason>"}.`,
            });
            return;
          }
        }
        if (status === "done" && step?.phase === "verify") {
          const merged = { ...project.stats, ...(stats ?? {}) };
          const green = verificationIsGreen(merged);
          if (!green.ok) {
            postReceipt(context, {
              status: "rejected",
              reason: "verification_not_green",
              detail: green.reason,
              guidance:
                "Run the full test suite and report stats.tests_total / tests_passing from that run in this same call; fix failures before marking verify done.",
            });
            return;
          }
          if (context.runInWorkspace) {
            // Parity comes from Neo ME's own replay, not from the agent.
            const verdict = judgeReplayReport(
              await readReplayReport(context.runInWorkspace),
              {
                now: (context.now ?? Date.now)(),
                noPersistentData: merged.noPersistentData === true,
              },
            );
            if (!verdict.ok) {
              // Make sure the harness the guidance names is the current one
              // (the agent may have edited it, or it predates a release).
              await installReplayHarness(context.runInWorkspace);
              postReceipt(context, {
                status: "rejected",
                reason: "parity_not_proven",
                detail: verdict.reason,
                differences: verdict.differences,
                guidance: `Run ${REPLAY_HARNESS_PATH} against the running legacy app and the running new app with scenarios in ${REPLAY_SCENARIOS_DIR} covering every route x method, every error page, other users' records and data the legacy app itself created (a scenario with "legacyData": true), with --apps parity/apps.json so the harness starts both apps on the same fixture before every scenario. Fix the new app until every step is identical, then mark verify done again within the hour. Do not normalise away real output.`,
              });
              return;
            }
            const rea = judgeReaReport(
              await readReaReport(context.runInWorkspace, REA_REPORT_PATH),
              {
                now: (context.now ?? Date.now)(),
                kind: "rea",
                ...reaApplicability(
                  await readReplayApps(context.runInWorkspace),
                ),
                maxAgeMs: REPLAY_REPORT_MAX_AGE_MS,
              },
            );
            let reaLabel: string;
            if (rea.ok) {
              reaLabel = rea.skipped
                ? `n/a (${rea.skipped})`
                : `${rea.unchanged}/${rea.scenarios} unchanged`;
            } else if (rea.blocked) {
              // Read again: the user may have answered during the awaits.
              const asked = useModernizationStudioStore
                .getState()
                .projects[
                  projectId
                ]?.approvals.find((a) => a.id === NO_BROWSER_APPROVAL_ID);
              if (asked?.status !== "approved") {
                if (!asked) {
                  store.requestApproval(projectId, {
                    id: NO_BROWSER_APPROVAL_ID,
                    what: translate(I18nKey.NEOME$BROWSER_BLOCKED_WHAT),
                    why: translate(I18nKey.NEOME$BROWSER_BLOCKED_WHY),
                    status: "pending",
                    at: now,
                  });
                }
                postReceipt(
                  context,
                  asked?.status === "changes"
                    ? {
                        status: "rejected",
                        reason: "browser_check_required_by_user",
                        detail: rea.blocked,
                        comment: asked.comment,
                        guidance:
                          "The user does not accept finishing without the browser check, and no browser works on this machine. Do what their comment asks. If it says nothing you can do here, mark the step failed with this reason, checkpoint, and tell the user the check has to run on a machine with a working browser.",
                      }
                    : {
                        status: "pending_user",
                        approval_id: NO_BROWSER_APPROVAL_ID,
                        detail: rea.blocked,
                        guidance:
                          "No browser works on this machine, so the studio asked the user whether to finish without the browser check. Tell them so in one sentence and stop until the approval receipt arrives; then mark this step done again.",
                      },
                );
                return;
              }
              reaLabel = translate(I18nKey.NEOME$BROWSER_NOT_RUN);
            } else {
              postReceipt(context, {
                status: "rejected",
                reason: "rea_parity_not_proven",
                detail: rea.reason,
                changed: rea.changed,
                guidance: `Run node ${REPLAY_HARNESS_PATH} --rea --apps ${REPLAY_APPS_PATH} ${REA_SCENARIOS_DIR}: REA captures every browser scenario in a real browser against the legacy app and the new app on the same port, on the fresh fixture, and compares them (compare-web-captures). Every scenario must come back "unchanged": same pages, same network requests (asset URLs, status codes and reason phrases included), same console. Fix the new app, never the scenario, then mark verify done again within the hour.`,
              });
              return;
            }
            verifiedParity = {
              parityTotal: verdict.total,
              parityPassing: verdict.identical,
              parityDifferential: true,
              legacyDataCases: verdict.legacyDataCases,
              extra: {
                ...(merged.extra ?? {}),
                "Synth-data steps": String(verdict.synthDataCases),
                "Store tables identical": verdict.storeTables
                  ? `${verdict.storeTables}/${verdict.storeTables}`
                  : "n/a",
                [REA_STAT]: reaLabel,
              },
            };
          } else {
            const parity = parityIsComplete(merged);
            if (!parity.ok) {
              postReceipt(context, {
                status: "rejected",
                reason: "parity_not_proven",
                detail: parity.reason,
                guidance:
                  "Run the black-box parity suite (PARITY.md) in differential mode: replay every case against the running legacy app AND the running new app and compare the whole normalised responses (status, redirect target, visible text or body), including the legacy-data cases (data created by the legacy app itself, e.g. its real password hashes). Report stats.parity_total / parity_passing, parity_differential: true and legacy_data_cases (or no_persistent_data: true) in this same call. Fix the new app until every case is identical.",
              });
              return;
            }
          }
        }
        if (status || note) {
          store.updateStep(projectId, stepId, {
            ...(status ? { status } : {}),
            ...(note ? { note } : {}),
          });
        }
        if (status === "active") {
          store.setCurrentStep(projectId, stepId);
          // The project status follows the phase being worked on, so the
          // header and the list read right without the agent managing it.
          const phase = project.plan.find((s) => s.id === stepId)?.phase;
          if (phase === "understand") store.setStatus(projectId, "discovering");
          else if (phase === "interview")
            store.setStatus(projectId, "interviewing");
          else if (phase === "specify" || phase === "characterize")
            store.setStatus(projectId, "planned");
          else if (phase === "verify" || phase === "report")
            store.setStatus(projectId, "verifying");
          else if (phase) store.setStatus(projectId, "migrating");
        }
        if (status === "failed") {
          store.appendLog(projectId, {
            id: newModernizationId("log"),
            level: "error",
            text: `${stepId} failed${note ? `: ${note}` : ""}`,
            stepId,
            at: now,
          });
        } else if (status === "done") {
          store.appendLog(projectId, {
            id: newModernizationId("log"),
            level: "success",
            text: `${project.plan.find((s) => s.id === stepId)?.title ?? stepId} done`,
            stepId,
            at: now,
          });
        } else if (status === "skipped" && step && step.status !== "skipped") {
          // Skipped steps leave the count, so say why the total went down.
          const left = planProgress(
            project.plan.filter((s) => s.id !== stepId),
          ).total;
          store.appendLog(projectId, {
            id: newModernizationId("log"),
            level: "info",
            text: `${step.title} skipped, ${stepCount(left)} left in the plan`,
            stepId,
            at: now,
          });
        }
      }
      if (stats || verifiedParity) {
        store.mergeStats(projectId, {
          ...(stats ?? {}),
          ...(verifiedParity ?? {}),
        });
      }
      const after = useModernizationStudioStore.getState().projects[projectId];
      const progress = after ? planProgress(after.plan) : null;
      postReceipt(context, {
        status: "ok",
        step_id: stepId,
        progress: progress
          ? { steps_done: progress.done, steps_total: progress.total }
          : undefined,
      });
      return;
    }

    case "log": {
      const text = str(payload.text);
      if (!text) {
        postReceipt(context, { status: "rejected", reason: "missing_text" });
        return;
      }
      const level = str(payload.level);
      store.appendLog(projectId, {
        id: newModernizationId("log"),
        level:
          level === "warn" || level === "error" || level === "success"
            ? level
            : "info",
        text: text.slice(0, 400),
        stepId: str(payload.step_id),
        at: now,
      });
      // Logs are fire-and-forget: no receipt, or the agent would spend a
      // model call acknowledging every line.
      return;
    }

    case "checkpoint": {
      const label = str(payload.label);
      if (!label) {
        postReceipt(context, {
          status: "rejected",
          reason: "missing_label",
          shape: COMMAND_SHAPES.checkpoint,
        });
        return;
      }
      const scan = scanForSecrets(payload);
      if (!scan.ok) {
        postReceipt(context, {
          status: "rejected",
          reason: "looks_like_credential",
          detail: scan.reason,
        });
        return;
      }
      const state =
        payload.state && typeof payload.state === "object"
          ? (payload.state as Record<string, unknown>)
          : {};
      const id = newModernizationId("cp");
      store.addCheckpoint(projectId, {
        id,
        label,
        stepId: str(payload.step_id),
        state,
        at: now,
      });
      postReceipt(context, { status: "ok", checkpoint_id: id });
      return;
    }

    case "complete": {
      const pending = project.plan.filter(
        (s) => s.status === "pending" || s.status === "active",
      );
      if (pending.length > 0) {
        postReceipt(context, {
          status: "rejected",
          reason: "steps_pending",
          pending: pending.map((s) => s.id),
          guidance:
            "Finish, skip (with a reason) or fail every step before completing.",
        });
        return;
      }
      const summary = str(payload.summary);
      if (!summary) {
        postReceipt(context, {
          status: "rejected",
          reason: "missing_summary",
          shape: COMMAND_SHAPES.complete,
        });
        return;
      }
      const missing = completionBlockers(project);
      if (missing.length > 0) {
        postReceipt(context, {
          status: "rejected",
          reason: "verification_required",
          missing,
          guidance:
            "A migration is complete only when a verify-phase step is done with a green test run (tests_passing == tests_total > 0), the black-box parity suite passing against both legacy and new (parity_passing == parity_total > 0), and at least one checkpoint.",
        });
        return;
      }
      store.setReport(projectId, {
        summary,
        verification:
          payload.verification && typeof payload.verification === "object"
            ? (payload.verification as Record<string, unknown>)
            : undefined,
        artifacts: strList(payload.artifacts),
        at: now,
      });
      store.appendLog(projectId, {
        id: newModernizationId("log"),
        level: "success",
        text: "Migration complete",
        at: now,
      });
      postReceipt(context, { status: "ok", completed: true });
      return;
    }

    default: {
      const never: never = action.command;
      postReceipt(context, {
        status: "rejected",
        reason: "unhandled",
        command: never,
      });
    }
  }
}

function isControlAction(event: OpenHandsEvent): event is OpenHandsEvent & {
  action: ModernizationControlAction;
} {
  return (
    isActionEvent(event) && event.tool_name === MODERNIZATION_CONTROL_TOOL_NAME
  );
}

function isReceiptMessage(event: OpenHandsEvent): boolean {
  return (
    isMessageEvent(event) &&
    event.source === "user" &&
    event.llm_message.content.some(
      (part) =>
        "text" in part && part.text.startsWith(MODERNIZATION_RESULT_PREFIX),
    )
  );
}

/** What a command changes; a later one on the same subject replaces it. */
function subjectOf(action: ModernizationControlAction): string {
  const payload = payloadOf(action);
  const id =
    str(payload.step_id) ??
    str(payload.question_id) ??
    str(payload.approval_id) ??
    "";
  return `${action.command}:${id}`;
}

/**
 * Catch-up for commands sent while no studio was open (a closed or reloaded
 * tab, a dropped connection): history is shown but never dispatched, so the
 * card, plan or progress in them was lost and the run waited for an answer to
 * a question nobody saw.
 *
 * A recent command the agent is still waiting on runs as usual. An older one,
 * or one the agent has moved on from, only updates the studio: its receipt
 * would wake the agent for nothing (BF-279). Returns the replayed ids.
 */
export async function replayMissedModernizationCommands(
  events: readonly OpenHandsEvent[],
  context: Omit<DispatchContext, "actionId" | "actionAt">,
): Promise<string[]> {
  const project = findProjectForConversation(context.conversationId, {
    allowActiveFallback: false,
  });
  if (!project) return [];
  const store = useModernizationStudioStore.getState();
  const now = (context.now ?? Date.now)();
  const actions = events.filter(isControlAction);
  if (!project.handledActionIds) {
    // From before the studio kept the list: what ran is unknown, and running
    // it all again would undo later answers.
    store.startHandledActions(
      project.id,
      actions.map((e) => String(e.id)),
    );
    return [];
  }
  const handled = new Set(project.handledActionIds);
  const lastEvent = new Map<string, number>();
  actions.forEach((e, i) => {
    if (handled.has(String(e.id))) lastEvent.set(subjectOf(e.action), i);
  });
  const settled = new Set<string>();
  let answeredLater = false;
  for (const event of [...events].reverse()) {
    if (isControlAction(event)) {
      if (answeredLater) settled.add(String(event.id));
    } else if (isReceiptMessage(event) || event.source === "agent") {
      answeredLater = true;
    }
  }
  const replayed: string[] = [];
  for (const [i, event] of actions.entries()) {
    const id = String(event.id);
    if (handled.has(id)) continue;
    const waiting =
      !settled.has(id) &&
      isFreshAction(event.timestamp, now, NO_PROJECT_REPLY_MAX_AGE_MS);
    const replaced = (lastEvent.get(subjectOf(event.action)) ?? -1) > i;
    if (!waiting && (replaced || event.action.command === "describe")) {
      store.markActionHandled(project.id, id);
      continue;
    }
    // Sequential: a plan must land before the progress reported on it.
    await handleModernizationControlAction(event.action, {
      ...context,
      actionId: id,
      ...(waiting ? { actionAt: event.timestamp } : { postResult: () => {} }),
    });
    replayed.push(id);
  }
  return replayed;
}
