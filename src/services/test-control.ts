import { withoutCatchAllOptions } from "#/lib/studio/choice-options";
import {
  hasIdentifiedReceipts,
  settledStudioCallIds,
  withActionId,
} from "#/services/studio-call-receipts";
import {
  deliverReceipt,
  recordOnlyPoster,
} from "#/services/client-tool-receipts";
import type {
  OpenHandsEvent,
  TestControlAction,
} from "#/types/agent-server/core";
import { isTestControlActionEvent } from "#/types/agent-server/type-guards";
import {
  TEST_CONTROL_COMMANDS,
  TEST_RESULT_PREFIX,
  type TestControlCommand,
} from "#/constants/test-control";
import {
  latestReport,
  newTestId,
  useTestStudioStore,
  type ChoiceOption,
  type ChoiceQuestion,
  type Finding,
  type StackInfo,
  type TestProject,
  type TestRun,
} from "#/stores/test-studio-store";
import {
  ARTIFACT_FORMATS,
  GATE_METRICS,
  KIND_LABELS,
  TEST_KINDS,
  isArtifactFormat,
  hasResult,
  isTestKind,
  passRate,
  slugId,
  worstPerf,
  type GateRule,
  type MutationProof,
  type ParsedArtifact,
  type Severity,
  type SuitePlan,
  type TestKind,
  type TestReport,
} from "#/lib/testing/model";
import {
  DEFAULT_GATES,
  METRIC_LABELS,
  evaluateGates,
  evaluateRule,
  isCoverageMetric,
  isTestMetric,
  normalizeGates,
} from "#/lib/testing/gates";
import {
  buildReport,
  mergeProofs,
  mutationOf,
  ownResults,
  reportHeadline,
  reportMarkdown,
} from "#/lib/testing/report";
import { toCtrf } from "#/lib/testing/ctrf";
import { parseArtifact, parseNeotestMutation } from "#/lib/testing/parsers";
import { STACK_FIND_COMMAND, detectStack } from "#/lib/testing/stack";
import { catalogByKind } from "#/lib/testing/catalog";
import {
  DEFAULT_RUN_TIMEOUT_MS,
  HARNESS_PATH,
  LATEST_JSON_PATH,
  NEOTEST_DIR,
  PLAN_PATH,
  REPORT_MD_PATH,
  RESULTS_DIR,
  hasKtDocs,
  harnessCommand,
  installHarness,
  listSynthRunsInWorkspace,
  mutationCommand,
  readArtifact,
  readHarnessLog,
  restoreAfterProof,
  startMutation,
  startRun,
  stopHarness,
  waitForMutation,
  waitForStatus,
  writePlan,
  writeReportFiles,
} from "#/lib/testing/harness";
import { readWorkspaceFile } from "#/lib/synth/workspace";
import { useSynthStudioStore } from "#/stores/synth-studio-store";
import {
  ensureKtInWorkspace,
  generateKtForProject,
  knowledgeRepositoryId,
  resolveTestKnowledge,
  summarizeKnowledge,
  type TestRuntime,
} from "#/lib/testing/kt";
import type { RunInWorkspace } from "#/lib/modernization/replay-harness";
import { scanForSecrets } from "#/lib/environment/discovery-guard";
import { handsTurnToUser } from "#/lib/studio/turn-handoff";
import { claimStudioCall } from "#/services/studio-call-claim";
import { isPageLeaving } from "#/utils/page-leaving";
import { isRunnableSuite } from "#/lib/testing/command";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { isLiveCallPending } from "#/services/studio-live-dispatch";
import {
  ACTIVE_FALLBACK_MAX_AGE_MS,
  NO_PROJECT_REPLY_MAX_AGE_MS,
  isFreshAction,
  mayAnswerWithoutProject,
  unansweredCallAge,
} from "#/services/studio-action-freshness";

/**
 * Dispatcher for the `test_control` client tool (Neo Test).
 *
 * Mirrors `synth-control.ts`: every command mutates the studio store (which
 * the workbench renders) and posts a receipt back into the conversation,
 * because the agent-server acknowledges client tools before the browser
 * does any work. A rejecting receipt always says what would have been valid.
 *
 * The important rule: the agent never reports test numbers. `run` and
 * `prove` are executed HERE through the harness, the artifacts are parsed
 * here, and the receipt carries what was measured.
 *
 * @spec NT-007 — Enforcement
 */

export type PostResultFn = (message: string) => void;

export interface DispatchContext {
  postResult: PostResultFn;
  conversationId?: string;
  /** Runs a shell command in the project's workspace, when attached to a runtime. */
  runInWorkspace?: RunInWorkspace;
  /** The conversation's runtime, for KT export/generation through the SDK. */
  runtime?: {
    conversationUrl: string | null;
    sessionApiKey: string | null;
    workingDir: string | null;
    backendId?: string | null;
  };
  /** Id of the ActionEvent being dispatched; dedupes replays. */
  actionId?: string;
  /**
   * Timestamp of the ActionEvent (agent-server format). When set, an old
   * action is never answered without a project and never dispatched to the
   * project merely active in this browser (BF-273).
   */
  actionAt?: string;
  /** Clock override for tests. */
  now?: () => number;
  /**
   * A call older than the history window that no receipt answered, applied
   * by the catch-up when the page is back (BF-560). Skips the age guard; its
   * receipts are recorded without starting the agent.
   */
  lateReplay?: boolean;
  /** Polling overrides for tests. */
  poll?: {
    intervalMs?: number;
    timeoutMs?: number;
    sleep?: (ms: number) => Promise<void>;
  };
}

export const RECEIPT_NEXT_STEP =
  "Act on this now: call the next test_control command, or write to the user. Do not reply empty.";

export function withNextStep(message: string): string {
  if (!message.startsWith(TEST_RESULT_PREFIX)) return message;
  try {
    const payload = JSON.parse(message.slice(TEST_RESULT_PREFIX.length));
    if (!payload || typeof payload !== "object" || "next" in payload)
      return message;
    return `${TEST_RESULT_PREFIX}${JSON.stringify({ ...payload, next: RECEIPT_NEXT_STEP })}`;
  } catch {
    return message;
  }
}

export function createTestResultPoster(conversationId: string): PostResultFn {
  return (message: string) => {
    void deliverReceipt(conversationId, withNextStep(message));
  };
}

export function receipt(payload: Record<string, unknown>): string {
  return `${TEST_RESULT_PREFIX}${JSON.stringify(payload)}`;
}

function postReceipt(
  context: DispatchContext,
  payload: Record<string, unknown>,
) {
  context.postResult(receipt(withActionId(payload, context.actionId)));
}

function isCommand(value: string): value is TestControlCommand {
  return (TEST_CONTROL_COMMANDS as readonly string[]).includes(value);
}

function payloadOf(action: TestControlAction): Record<string, unknown> {
  const payload = action.payload;
  return payload && typeof payload === "object" ? payload : {};
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const strList = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .filter(
          (x): x is string => typeof x === "string" && x.trim().length > 0,
        )
        .map((x) => x.trim())
    : [];
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

/** The project a conversation belongs to (the studio sets conversationId at start). */
export function findProjectForConversation(
  conversationId: string | undefined,
  options: { allowActiveFallback?: boolean } = {},
): TestProject | null {
  if (!conversationId) return null;
  const { projects, activeProjectId } = useTestStudioStore.getState();
  const byConversation = Object.values(projects).find(
    (p) => p.conversationId === conversationId,
  );
  if (byConversation) return byConversation;
  if (options.allowActiveFallback === false) return null;
  return activeProjectId ? (projects[activeProjectId] ?? null) : null;
}

/** Payload shapes, handed to the agent by `describe`. */
export const COMMAND_SHAPES = Object.freeze({
  describe:
    "{} | {generate_kt: true} (starts KT doc generation from this checkout when none exist; a kt_docs_ready receipt follows)",
  record_stack:
    "{languages:[string], frameworks?:[string], runners?:[string], existing_suites?:[{kind, name, command?, path?}], app_start?:{command, url, ready_path?}, data_sources?:[string], ci?:[string], notes?, evidence:[paths]}",
  set_plan: `{suites:[{id?, kind: ${TEST_KINDS.join("|")}, name, command, cwd?, env?:{NAME: value}, timeout_sec?, setup?, teardown?, results:[{path, format?: ${ARTIFACT_FORMATS.join("|")}}], targets?:[paths], rationale?, origin?: existing|agent, not_applicable?: string (reason the kind cannot be tested here), evidence?:[paths]}], replace?: boolean} -- commands run in a shell: mutation is proven with the prove command, never with a suite that calls test_control. Result paths are workspace-relative; write results under ${RESULTS_DIR}/ (e.g. --reporter=junit --outputFile=${RESULTS_DIR}/unit-junit.xml, coverage lcov under ${RESULTS_DIR}/coverage/). Data suites write ${RESULTS_DIR}/checks.json: {checks:[{name, dataset?, column?, status: pass|warn|fail|error, severity?: critical|high|medium|low, metric?, expected?, unexpected_count?, unexpected_percent?, message?}]}`,
  set_gates: `{gates:[{id?, metric: ${GATE_METRICS.join("|")}, op?: <=|>=|==, threshold: number, blocking?: boolean (default true), scope?: perf scenario name}], reset_defaults?: boolean}`,
  ask_choice:
    "{question_id, title, prompt?, kind: single|multi, options:[{id, label, description?, recommended?}], allow_other?: boolean} -> wait for {status:'answered', question_id, selected, other?}",
  run: `{suite_ids?: [string] (default: every applicable suite), retries?: 0|1|2} -> the studio installs ${HARNESS_PATH}, writes ${PLAN_PATH}, runs the suites, parses every result file, evaluates the gates and writes ${REPORT_MD_PATH}; the receipt carries the measured numbers. Runs can take many minutes; wait for the receipt.`,
  prove:
    "{file: path, suite_id, max_mutants?: 1..12} -> the studio applies operator mutants to the file one at a time, runs the suite after each, restores the file, and reports killed/survived. Use it on files your new tests cover.",
  record_finding: `{findings:[{id?, title, severity: critical|high|medium|low|info, kind: ${TEST_KINDS.join("|")} (or leave it out and name the suite), description, file?, line?, suite?, test?, evidence:[paths or test names], status?: open|fixed|wontfix}]}`,
  log: "{text, level?: info|warn|error|success}",
  complete: "{summary, artifacts?:[paths]}",
});

/* ── Payload parsing ───────────────────────────────────────────────────── */

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low", "info"];
/** Only words with one plain reading; anything else is refused, not guessed. */
const SEVERITY_SYNONYMS: Record<string, Severity> = {
  blocker: "critical",
  crit: "critical",
  major: "high",
  moderate: "medium",
  med: "medium",
  minor: "low",
  trivial: "low",
  informational: "info",
  information: "info",
};
function severityOf(v: unknown): Severity | undefined {
  const word = str(v)?.toLowerCase();
  if (!word) return undefined;
  return (
    SEVERITIES.find((severity) => severity === word) ?? SEVERITY_SYNONYMS[word]
  );
}

/** The finding's own kind, else the kind of the plan suite it names. */
function findingKindOf(
  finding: Record<string, unknown>,
  plan: SuitePlan[],
): TestKind | undefined {
  const kind = str(finding.kind)?.toLowerCase();
  if (isTestKind(kind)) return kind;
  const suite = str(finding.suite)?.toLowerCase();
  if (!suite) return undefined;
  return (
    plan.find((s) => s.id.toLowerCase() === suite) ??
    plan.find((s) => s.name.toLowerCase() === suite)
  )?.kind;
}

/** "severity is missing" or `severity "spicy" is not valid`, with the choices. */
function choiceProblem(
  field: string,
  value: unknown,
  allowed: readonly string[],
): string {
  const state =
    value === undefined || value === null || value === ""
      ? "is missing"
      : `${JSON.stringify(value).slice(0, 60)} is not valid`;
  return `${field} ${state} (use one of ${allowed.join(", ")})`;
}

function parseStack(
  raw: Record<string, unknown>,
  at: string,
): StackInfo | null {
  const languages = strList(raw.languages);
  if (languages.length === 0) return null;
  const existing = Array.isArray(raw.existing_suites)
    ? raw.existing_suites
        .map(obj)
        .filter(
          (s): s is Record<string, unknown> =>
            !!s && isTestKind(s.kind) && !!str(s.name),
        )
        .map((s) => ({
          kind: s.kind as TestKind,
          name: str(s.name)!,
          command: str(s.command),
          path: str(s.path),
        }))
    : [];
  const appStart = obj(raw.app_start);
  return {
    languages,
    frameworks: strList(raw.frameworks),
    runners: strList(raw.runners),
    existingSuites: existing,
    appStart:
      appStart && str(appStart.command) && str(appStart.url)
        ? {
            command: str(appStart.command)!,
            url: str(appStart.url)!,
            readyPath: str(appStart.ready_path),
          }
        : undefined,
    dataSources: strList(raw.data_sources),
    ci: strList(raw.ci),
    notes: str(raw.notes)?.slice(0, 1000),
    evidence: strList(raw.evidence),
    recordedAt: at,
  };
}

const SAFE_PATH = /^[\w./@ ()+*,-]+$/;

function parseSuites(raw: unknown): {
  suites: SuitePlan[];
  rejected: string[];
} {
  const suites: SuitePlan[] = [];
  const rejected: string[] = [];
  if (!Array.isArray(raw))
    return { suites, rejected: ["suites must be an array"] };
  raw.forEach((item, i) => {
    const s = obj(item);
    if (!s) {
      rejected.push(`#${i}: not an object`);
      return;
    }
    if (!isTestKind(s.kind)) {
      rejected.push(`#${i}: kind must be one of ${TEST_KINDS.join(", ")}`);
      return;
    }
    const name = str(s.name) ?? `${KIND_LABELS[s.kind]} suite`;
    const notApplicable = str(s.not_applicable);
    const command = str(s.command);
    if (!command && !notApplicable) {
      rejected.push(
        `#${i} (${name}): command is required unless not_applicable is given`,
      );
      return;
    }
    if (
      !notApplicable &&
      !isRunnableSuite({
        command: command!,
        setup: str(s.setup),
        teardown: str(s.teardown),
      })
    ) {
      rejected.push(
        `#${i} (${name}): test_control is a studio tool, not a shell program, so a suite cannot run it. Leave this suite out and call the prove command {file, suite_id} after a run; its score feeds the mutation gate`,
      );
      return;
    }
    const id = slugId(str(s.id) ?? `${s.kind}-${name}`);
    if (suites.some((other) => other.id === id)) {
      rejected.push(
        `#${i} (${name}): another suite in this call has the id ${id}; give each suite its own id`,
      );
      return;
    }
    const results: SuitePlan["results"] = [];
    if (Array.isArray(s.results)) {
      for (const r of s.results) {
        const ro = obj(r);
        const path = ro ? str(ro.path) : typeof r === "string" ? r : undefined;
        if (!path || !SAFE_PATH.test(path) || path.includes("..")) {
          rejected.push(`#${i} (${name}): bad result path ${String(path)}`);
          continue;
        }
        const format = ro && isArtifactFormat(ro.format) ? ro.format : "auto";
        results.push({ path, format });
      }
    }
    const env = obj(s.env);
    suites.push({
      id,
      kind: s.kind,
      name,
      command: command ?? "",
      cwd: str(s.cwd),
      env: env
        ? Object.fromEntries(
            Object.entries(env).filter(([, v]) => typeof v === "string") as [
              string,
              string,
            ][],
          )
        : undefined,
      timeoutSec: num(s.timeout_sec),
      setup: str(s.setup),
      teardown: str(s.teardown),
      results,
      targets: strList(s.targets),
      rationale: str(s.rationale)?.slice(0, 500),
      origin: s.origin === "existing" ? "existing" : "agent",
      notApplicable,
      evidence: strList(s.evidence),
    });
  });
  return { suites, rejected };
}

function parseOptions(raw: unknown): ChoiceOption[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(obj)
    .filter(
      (o): o is Record<string, unknown> => !!o && !!str(o.id) && !!str(o.label),
    )
    .map((o) => ({
      id: str(o.id)!,
      label: str(o.label)!,
      description: str(o.description),
      recommended: o.recommended === true,
    }));
}

function parseFindings(
  raw: unknown,
  at: string,
  plan: SuitePlan[],
): { findings: Finding[]; rejected: string[] } {
  const findings: Finding[] = [];
  const rejected: string[] = [];
  if (!Array.isArray(raw))
    return { findings, rejected: ["findings must be an array"] };
  raw.forEach((item, i) => {
    const f = obj(item);
    if (!f) {
      rejected.push(
        `#${i}: must be an object, got ${Array.isArray(item) ? "an array" : typeof item}`,
      );
      return;
    }
    const title = str(f.title);
    const description = str(f.description);
    const severity = severityOf(f.severity);
    const kind = findingKindOf(f, plan);
    const evidence = str(f.evidence) ? [str(f.evidence)!] : strList(f.evidence);
    if (!title || !description || !severity || !kind || evidence.length === 0) {
      const problems = [
        !title && "title is missing",
        !severity && choiceProblem("severity", f.severity, SEVERITIES),
        !kind &&
          `${choiceProblem("kind", f.kind, TEST_KINDS)}, or set suite to a suite id from the plan`,
        !description && "description is missing",
        evidence.length === 0 &&
          "evidence is required (a test name, a file:line, an artifact path)",
      ].filter(Boolean);
      rejected.push(
        `#${i}${title ? ` (${title})` : ""}: ${problems.join("; ")}`,
      );
      return;
    }
    findings.push({
      id: str(f.id) ? slugId(str(f.id)!) : slugId(`${kind}-${title}`),
      title: title.slice(0, 200),
      severity,
      kind,
      description: description.slice(0, 2000),
      file: str(f.file),
      line: num(f.line),
      suite: str(f.suite),
      test: str(f.test),
      evidence,
      status:
        f.status === "fixed" || f.status === "wontfix" ? f.status : "open",
      at,
    });
  });
  return { findings, rejected };
}

/* ── Running ───────────────────────────────────────────────────────────── */

export type RunOutcome =
  | { ok: true; run: TestRun; report: TestReport }
  | {
      ok: false;
      reason:
        | "no_runtime"
        | "no_plan"
        | "unknown_suites"
        | "install_failed"
        | "start_failed"
        | "already_running"
        | "harness_stopped"
        | "stopped_by_user"
        | "timeout"
        /** The page went away while the run was starting; nothing is told. */
        | "page_left";
      detail?: string;
    };

/**
 * Jobs (runs and proofs) this page is following. The harness is a process in
 * the workspace: it goes on when the page reloads, so a job belongs to
 * whichever open page follows it, one at a time (see `followJob`).
 */
const followedJobs = new Set<string>();

/**
 * Follows a job as its only follower across the tabs of this browser. A
 * second tab waits for the first; when that one closes, the second takes the
 * job over, so a run is only ever lost when no page comes back at all.
 */
async function followJob<T>(jobId: string, work: () => Promise<T>): Promise<T> {
  followedJobs.add(jobId);
  try {
    const locks =
      typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks) return await work();
    return (await locks.request(`neo-test-job-${jobId}`, work)) as T;
  } finally {
    followedJobs.delete(jobId);
  }
}

interface FollowOptions {
  runInWorkspace: RunInWorkspace;
  now?: () => number;
  poll?: DispatchContext["poll"];
}

/**
 * Executes suites with the harness and records the run. Shared by the
 * agent's `run` command and the workbench's Run buttons.
 */
export async function executeRun(
  projectId: string,
  options: {
    suiteIds?: string[];
    retries?: number;
    triggeredBy: TestReport["trigger"];
    runInWorkspace?: RunInWorkspace;
    /** The agent call this run answers. */
    actionId?: string;
    now?: () => number;
    poll?: DispatchContext["poll"];
  },
): Promise<RunOutcome> {
  const store = useTestStudioStore.getState();
  const project = store.projects[projectId];
  if (!project) return { ok: false, reason: "no_plan" };
  const run = options.runInWorkspace;
  if (!run) return { ok: false, reason: "no_runtime" };
  const applicable = project.plan.filter(isRunnableSuite);
  if (applicable.length === 0) return { ok: false, reason: "no_plan" };
  const wanted = options.suiteIds?.length
    ? options.suiteIds
    : applicable.map((s) => s.id);
  const unknown = wanted.filter((id) => !applicable.some((s) => s.id === id));
  if (unknown.length)
    return { ok: false, reason: "unknown_suites", detail: unknown.join(", ") };
  if (project.runs.some((r) => r.status === "running")) {
    return { ok: false, reason: "already_running" };
  }
  const nowMs = options.now ?? Date.now;
  const startedAt = new Date(nowMs()).toISOString();
  const runId = `run-${startedAt.replace(/[:.]/g, "-").slice(0, 19)}-${newTestId("x").slice(2, 6)}`;
  // Recorded before the first await: two quick calls would both pass the
  // check above and start two harnesses over the same files.
  store.addRun(projectId, {
    id: runId,
    startedAt,
    status: "running",
    suiteIds: wanted,
    triggeredBy: options.triggeredBy,
    actionId: options.actionId,
    progress: Object.fromEntries(wanted.map((id) => [id, "pending"])),
  });
  store.setStatus(projectId, "running");

  return followJob(runId, async () => {
    const notStarted = (
      reason: "install_failed" | "start_failed",
      detail?: string,
    ): RunOutcome => {
      store.updateRun(projectId, runId, {
        status: "failed",
        error: detail ?? reason,
        finishedAt: new Date(nowMs()).toISOString(),
      });
      store.setStatus(projectId, "ready");
      return { ok: false, reason, detail };
    };
    // The page going away cuts these requests off: that is not a broken
    // workspace. Nothing ran, so the run is dropped and its call handed back
    // to the next page's catch-up, which says so truthfully.
    const pageLeft = (): RunOutcome => {
      useTestStudioStore
        .getState()
        .dropUnstartedRun(projectId, runId, options.actionId);
      return { ok: false, reason: "page_left" };
    };
    if (!(await installHarness(run)))
      return isPageLeaving() ? pageLeft() : notStarted("install_failed");
    if (!(await writePlan(run, project.plan)))
      return isPageLeaving()
        ? pageLeft()
        : notStarted("install_failed", "plan");
    const only = options.suiteIds?.length ? wanted : undefined;
    store.appendLog(projectId, {
      id: newTestId("log"),
      level: "info",
      text: `Run ${runId}: ${wanted.length} ${wanted.length === 1 ? "suite" : "suites"} — ${harnessCommand(runId, only, options.retries)}`,
      at: startedAt,
    });
    const started = await startRun(run, runId, only, options.retries).catch(
      (error: unknown) => ({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    // The start may have reached the workspace: the run stays recorded as
    // running, and the next page follows it (or finds it gone) and answers.
    if (!started.ok && isPageLeaving())
      return { ok: false, reason: "page_left" };
    if (!started.ok) return notStarted("start_failed", started.error);
    return followRun(projectId, runId, {
      runInWorkspace: run,
      now: options.now,
      poll: options.poll,
    });
  });
}

/** Watches a started run to its end and records what it measured. */
async function followRun(
  projectId: string,
  runId: string,
  options: FollowOptions,
): Promise<RunOutcome> {
  const { runInWorkspace: run } = options;
  const nowMs = options.now ?? Date.now;
  const project = useTestStudioStore.getState().projects[projectId];
  const testRun = project?.runs.find((r) => r.id === runId);
  if (!project || !testRun) return { ok: false, reason: "no_plan" };
  const { startedAt, suiteIds: wanted } = testRun;
  const timeoutMs = options.poll?.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;

  // A follower that takes over does not repeat the lines already logged.
  const logged = new Set(
    Object.entries(testRun.progress)
      .filter(([, status]) => hasResult(status))
      .map(([id]) => id),
  );
  const { status, timedOut, gone } = await waitForStatus(run, runId, {
    timeoutMs,
    intervalMs: options.poll?.intervalMs,
    sleep: options.poll?.sleep,
    now: nowMs,
    since: Date.parse(startedAt),
    onProgress: (s) => {
      useTestStudioStore.getState().updateRun(projectId, runId, {
        progress: Object.fromEntries(s.suites.map((x) => [x.id, x.status])),
      });
      for (const suite of s.suites) {
        if (hasResult(suite.status) && !logged.has(suite.id)) {
          logged.add(suite.id);
          const plan = project.plan.find((p) => p.id === suite.id);
          useTestStudioStore.getState().appendLog(projectId, {
            id: newTestId("log"),
            level: suite.status === "passed" ? "success" : "error",
            text: `${plan?.name ?? suite.id}: ${suite.status}${suite.durationMs !== undefined ? ` in ${Math.round(suite.durationMs / 1000)}s` : ""}`,
            at: suite.finishedAt ?? new Date(nowMs()).toISOString(),
          });
        }
      }
    },
  });
  // Nobody waits for it any more: left alone it would go on beside the next
  // run, over the same files and ports.
  if (timedOut) await stopHarness(run, runId);
  const endedEarly = gone
    ? "harness_stopped"
    : status?.stopped
      ? "stopped"
      : undefined;
  const minutes = Math.round(timeoutMs / 60000);
  const earlyEnd = timedOut
    ? `harness did not finish within ${minutes} minutes; partial results`
    : endedEarly === "stopped"
      ? "stopped before every suite had run; partial results"
      : endedEarly
        ? "the test process ended before every suite had run (was the server restarted?); partial results"
        : null;

  // Nothing finished, so there is nothing to report on.
  if (earlyEnd && !status?.suites.some((s) => hasResult(s.status))) {
    const detail = gone ? await readHarnessLog(run, runId) : undefined;
    const at = new Date(nowMs()).toISOString();
    const current = useTestStudioStore.getState();
    current.updateRun(projectId, runId, {
      status: timedOut ? "timeout" : "failed",
      error: endedEarly,
      finishedAt: at,
    });
    current.setStatus(projectId, "ready");
    current.appendLog(projectId, {
      id: newTestId("log"),
      level: endedEarly === "stopped" ? "warn" : "error",
      text: `Run ${runId}: ${earlyEnd.replace("; partial results", "; no results")}${detail ? ` — ${detail}` : ""}`,
      at,
    });
    return {
      ok: false,
      reason: timedOut
        ? "timeout"
        : endedEarly === "stopped"
          ? "stopped_by_user"
          : "harness_stopped",
      detail,
    };
  }

  // Parse what the harness collected (even on timeout, for finished suites).
  const artifactsBySuite: Record<string, ParsedArtifact[]> = {};
  for (const suite of status?.suites ?? []) {
    const parsed: ParsedArtifact[] = [];
    for (const artifact of suite.artifacts) {
      if (artifact.missing) continue;
      const text = await readArtifact(run, artifact.path);
      if (text === null) {
        parsed.push({
          path: artifact.path,
          format: artifact.format,
          warnings: [`${artifact.path}: unreadable`],
        });
        continue;
      }
      parsed.push(parseArtifact(artifact.path, text, artifact.format));
    }
    artifactsBySuite[suite.id] = parsed;
  }
  const finishedAt =
    status?.finishedAt && !timedOut
      ? status.finishedAt
      : new Date(nowMs()).toISOString();
  const fresh = useTestStudioStore.getState().projects[projectId] ?? project;
  const earlier = fresh.runs
    .filter((r) => r.id !== runId)
    .flatMap((r) => r.report ?? []);
  const report = buildReport({
    runId,
    projectId,
    plan: fresh.plan,
    executed: wanted,
    status,
    artifactsBySuite,
    gates: fresh.gates,
    previous: earlier.at(-1),
    earlier,
    trigger: testRun.triggeredBy,
    startedAt,
    finishedAt,
  });
  if (earlyEnd) report.warnings.unshift(earlyEnd);
  const written = await writeReportFiles(
    run,
    report,
    reportMarkdown(report, fresh.name),
    JSON.stringify(toCtrf(report, fresh.name), null, 2),
  );
  if (written.length === 0)
    report.warnings.push("report files could not be written to the workspace");
  const updated = useTestStudioStore.getState().updateRun(projectId, runId, {
    status: timedOut ? "timeout" : endedEarly ? "failed" : "done",
    error: endedEarly,
    finishedAt,
    report,
    progress: Object.fromEntries(
      (status?.suites ?? []).map((x) => [x.id, x.status]),
    ),
  });
  useTestStudioStore.getState().setStatus(projectId, "reporting");
  openFailureTriage(projectId, report, finishedAt);
  useTestStudioStore.getState().appendLog(projectId, {
    id: newTestId("log"),
    level:
      report.gates.verdict === "failed"
        ? "error"
        : report.gates.verdict === "warned" || earlyEnd
          ? "warn"
          : "success",
    text: `${reportHeadline(report)}${earlyEnd ? ` (${earlyEnd})` : ""}`,
    at: finishedAt,
  });
  return {
    ok: true,
    run: updated ?? { ...testRun, status: "done", report },
    report,
  };
}

const RUN_REFUSAL_GUIDANCE: Record<
  Extract<RunOutcome, { ok: false }>["reason"],
  string
> = {
  no_runtime:
    "The studio cannot reach the workspace right now; try again in a few seconds.",
  no_plan: "set_plan first (with at least one applicable suite).",
  unknown_suites: "suite_ids must be ids from the plan (see describe).",
  install_failed:
    "The harness could not be written to the workspace; is the working directory writable and a git checkout?",
  start_failed:
    "The harness could not start. Is `node` available in the runtime?",
  already_running: "A run is already in progress; wait for its receipt.",
  harness_stopped:
    "The test process ended before any suite finished: `node` is missing in the runtime, or the server restarted. Read detail, then run again.",
  stopped_by_user:
    "The user stopped this run. Do not start it again unasked: ask what to change (ask_choice), or continue with the suites they want.",
  timeout:
    "No suite finished in time. Give each suite a timeout_sec, make the slow one smaller, then run again.",
  page_left:
    "The studio page was closed or reloaded while the run was starting. Call describe, then run again.",
};

/** What the agent is told about a run it asked for. */
function runReceiptPayload(outcome: RunOutcome): Record<string, unknown> {
  if (!outcome.ok) {
    return {
      status: "rejected",
      reason: outcome.reason,
      detail: outcome.detail,
      guidance: RUN_REFUSAL_GUIDANCE[outcome.reason],
    };
  }
  return {
    status: outcome.run.status === "done" ? "ok" : "partial",
    ...summarizeReport(outcome.report),
    report_md: REPORT_MD_PATH,
    report_json: `${NEOTEST_DIR}/runs/${outcome.report.runId}/report.json`,
    warnings: outcome.report.warnings.length
      ? outcome.report.warnings.slice(0, 12)
      : undefined,
    guidance:
      outcome.run.error === "stopped"
        ? RUN_REFUSAL_GUIDANCE.stopped_by_user
        : outcome.report.gates.verdict === "failed"
          ? "Gates failed. Read the failures (and the suite stdout tails in status.json), fix tests or record_finding for real bugs, then run again."
          : outcome.report.suites.some((s) => s.exitCodeOnly)
            ? "Some suites produced no parseable results; add a JUnit/JSON reporter to their command so tests are counted."
            : "Prove new tests with prove on the files they cover, record findings for bugs they exposed, then complete.",
  };
}

/** What the agent is told about a run the user started from the workbench. */
export function userRunReceipt(report: TestReport): string {
  return receipt({
    status: "run_by_user",
    run_id: report.runId,
    verdict: report.gates.verdict,
    headline: reportHeadline(report),
    guidance:
      "The user ran suites from the studio. Call describe to read the report, fix failures or record findings, then continue.",
  });
}

/** Ids of the triage card's options; the brief documents their meaning. */
export const TRIAGE_OPTIONS = [
  "fix_app",
  "fix_tests",
  "findings_only",
] as const;
export type TriageOption = (typeof TRIAGE_OPTIONS)[number];
export const TRIAGE_QUESTION_PREFIX = "triage-";

/**
 * Failed tests or a failed gate are the user's call, not the agent's: the
 * studio opens a card asking whether Neo should fix the application, fix
 * the tests, or only record findings. One open triage at a time; the
 * answer reaches the agent as an ordinary card receipt.
 */
export function openFailureTriage(
  projectId: string,
  report: TestReport,
  at: string,
): boolean {
  // The user already answered for results carried from an earlier run: only
  // what this run's own suites broke is a new question.
  const own = ownResults(report);
  const failed = own.counts.failed + own.counts.error;
  const gatesFailed = report.gates.results.filter(
    (g) =>
      g.verdict === "failed" &&
      (own === report ||
        (isCoverageMetric(g.rule.metric)
          ? Boolean(own.coverage)
          : evaluateRule(own, g.rule).verdict === "failed")),
  );
  if (failed === 0 && gatesFailed.length === 0) return false;
  const store = useTestStudioStore.getState();
  const project = store.projects[projectId];
  if (!project) return false;
  if (
    project.questions.some(
      (q) => q.status === "open" && q.id.startsWith(TRIAGE_QUESTION_PREFIX),
    )
  ) {
    return false;
  }
  const failures = own.suites
    .flatMap((s) =>
      s.cases
        .filter((c) => c.status === "failed" || c.status === "error")
        .map((c) => `${s.name}: ${c.name}`),
    )
    .slice(0, 8);
  // "Failed tests" only repeats the count the title already gives.
  const namedGates = gatesFailed.filter(
    (g) => failed === 0 || g.rule.metric !== "failed_tests",
  );
  const gateNames = namedGates
    .map((g) => METRIC_LABELS[g.rule.metric])
    .join(", ");
  const details = [
    ...failures,
    ...namedGates.map(
      (g) =>
        `${METRIC_LABELS[g.rule.metric]}: ${g.actual} (${g.rule.op} ${g.rule.threshold})`,
    ),
  ].join("\n");
  const testsTitle = `${failed} ${failed === 1 ? "test" : "tests"} failed`;
  const gatesTitle = `Quality gate failed: ${gateNames}`;
  const { title, titleKey } =
    failed === 0
      ? { title: gatesTitle, titleKey: "TESTING$TRIAGE_GATES_FAILED" }
      : namedGates.length === 0
        ? { title: testsTitle, titleKey: "TESTING$TRIAGE_TESTS_FAILED" }
        : {
            title: `${testsTitle}. ${gatesTitle}`,
            titleKey: "TESTING$TRIAGE_BOTH_FAILED",
          };
  // With every test green, "the tests are right, fix the application" answers
  // a question nobody asked: a missed coverage gate is about the tests, and an
  // advisory or a slow page is the user's call.
  const recommended: TriageOption =
    failed > 0
      ? "fix_app"
      : namedGates.every((g) => isTestMetric(g.rule.metric))
        ? "fix_tests"
        : "findings_only";
  store.askQuestion(projectId, {
    id: `${TRIAGE_QUESTION_PREFIX}${report.runId}`,
    askedBy: "studio",
    title,
    titleKey,
    prompt: details,
    promptKey: "TESTING$TRIAGE_PROMPT",
    values: {
      count: failed,
      failed,
      gates: gatesFailed.length,
      gateNames,
      run: report.runId,
      failures: details,
      gateList: gatesFailed.map((g) => g.rule.id).join(", "),
    },
    kind: "single",
    options: [
      {
        id: "fix_app",
        label: "Fix the application",
        labelKey: "TESTING$TRIAGE_FIX_APP",
        descriptionKey:
          failed > 0
            ? "TESTING$TRIAGE_FIX_APP_DESC"
            : "TESTING$TRIAGE_FIX_APP_GATE_DESC",
        recommended: recommended === "fix_app",
      },
      {
        id: "fix_tests",
        label: "Fix the tests",
        labelKey: "TESTING$TRIAGE_FIX_TESTS",
        descriptionKey:
          failed > 0
            ? "TESTING$TRIAGE_FIX_TESTS_DESC"
            : "TESTING$TRIAGE_FIX_TESTS_GATE_DESC",
        recommended: recommended === "fix_tests",
      },
      {
        id: "findings_only",
        label: "Record as findings only",
        labelKey: "TESTING$TRIAGE_FINDINGS_ONLY",
        descriptionKey: "TESTING$TRIAGE_FINDINGS_ONLY_DESC",
        recommended: recommended === "findings_only",
      },
    ],
    allowOther: true,
    status: "open",
    selected: [],
    at,
  });
  return true;
}

export type ProofOutcome =
  | {
      ok: true;
      killed: number;
      total: number;
      survivors: { line: number; mutator: string }[];
      runId: string;
    }
  | {
      ok: false;
      reason:
        | "no_runtime"
        | "unknown_suite"
        | "bad_file"
        | "start_failed"
        | "timeout"
        | "harness_stopped"
        | "already_proving"
        | "install_failed"
        /** The page went away while the proof was starting. */
        | "page_left";
      detail?: string;
    };

export async function executeProof(
  projectId: string,
  options: {
    file: string;
    suiteId: string;
    maxMutants?: number;
    runInWorkspace?: RunInWorkspace;
    /** The agent call this proof answers. */
    actionId?: string;
    now?: () => number;
    poll?: DispatchContext["poll"];
  },
): Promise<ProofOutcome> {
  const store = useTestStudioStore.getState();
  const project = store.projects[projectId];
  const run = options.runInWorkspace;
  if (!project || !run) return { ok: false, reason: "no_runtime" };
  const suite = project.plan.find(
    (s) => s.id === options.suiteId && isRunnableSuite(s),
  );
  if (!suite) return { ok: false, reason: "unknown_suite" };
  if (!SAFE_PATH.test(options.file) || options.file.includes(".."))
    return { ok: false, reason: "bad_file" };
  if (project.proof) return { ok: false, reason: "already_proving" };
  const nowMs = options.now ?? Date.now;
  const startedAt = new Date(nowMs()).toISOString();
  const runId = `prove-${startedAt.replace(/[:.]/g, "-").slice(0, 19)}-${newTestId("x").slice(2, 6)}`;
  store.setProof(projectId, {
    id: runId,
    file: options.file,
    suiteId: options.suiteId,
    startedAt,
    actionId: options.actionId,
  });
  // Set when the page went away after the start request was sent: the
  // proof stays recorded so the next page follows it.
  let keepForNextPage = false;
  return followJob(runId, async () => {
    try {
      if (!(await installHarness(run)) || !(await writePlan(run, project.plan)))
        return isPageLeaving()
          ? leaveProofToNextPage(projectId, options.actionId)
          : { ok: false, reason: "install_failed" };
      store.appendLog(projectId, {
        id: newTestId("log"),
        level: "info",
        text: `Proof ${runId}: ${mutationCommand(runId, options.file, options.suiteId, options.maxMutants)}`,
        at: startedAt,
      });
      const started = await startMutation(
        run,
        runId,
        options.file,
        options.suiteId,
        options.maxMutants,
      ).catch((error: unknown) => ({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }));
      if (!started.ok && isPageLeaving()) {
        keepForNextPage = true;
        return { ok: false, reason: "page_left" };
      }
      if (!started.ok)
        return { ok: false, reason: "start_failed", detail: started.error };
      return await followProof(projectId, runId, {
        runInWorkspace: run,
        now: options.now,
        poll: options.poll,
      });
    } finally {
      if (!keepForNextPage)
        useTestStudioStore.getState().setProof(projectId, null);
    }
  });
}

/** Nothing started: the call goes back to the next page's catch-up. */
function leaveProofToNextPage(
  projectId: string,
  actionId: string | undefined,
): ProofOutcome {
  if (actionId)
    useTestStudioStore.getState().releaseActionHandled(projectId, actionId);
  return { ok: false, reason: "page_left" };
}

/** Watches a started proof to its end and adds it to the latest report. */
async function followProof(
  projectId: string,
  runId: string,
  options: FollowOptions,
): Promise<ProofOutcome> {
  const { runInWorkspace: run } = options;
  const nowMs = options.now ?? Date.now;
  const project = useTestStudioStore.getState().projects[projectId];
  const proving = project?.proof;
  if (!project || proving?.id !== runId)
    return { ok: false, reason: "start_failed" };
  const { file, suiteId } = proving;
  const { record, timedOut, gone } = await waitForMutation(run, runId, {
    timeoutMs: options.poll?.timeoutMs,
    intervalMs: options.poll?.intervalMs,
    sleep: options.poll?.sleep,
    now: nowMs,
    since: Date.parse(proving.startedAt),
  });
  if (timedOut) await stopHarness(run, runId);
  if (timedOut || gone || !record || record.stopped) {
    // A mutant must never stay behind in the user's code.
    await restoreAfterProof(run);
    const detail = gone ? await readHarnessLog(run, runId) : undefined;
    const reason = timedOut ? "timeout" : "harness_stopped";
    useTestStudioStore.getState().appendLog(projectId, {
      id: newTestId("log"),
      level: "error",
      text: `Proof ${runId}: ${timedOut ? "did not finish in time" : "ended before every mutant was tried"}${detail ? ` — ${detail}` : ""}`,
      at: new Date(nowMs()).toISOString(),
    });
    return { ok: false, reason, detail };
  }
  const summary = parseNeotestMutation(record);
  // Attach to the latest report so the gate and the trend see it.
  const fresh = useTestStudioStore.getState().projects[projectId];
  const last = fresh
    ? [...fresh.runs].reverse().find((r) => r.report)
    : undefined;
  if (fresh && last?.report) {
    const proof: MutationProof = {
      file: file.replace(/^(?:\.\/)+/, ""),
      suiteId,
      runId,
      summary,
    };
    const report: TestReport = {
      ...last.report,
      proofs: mergeProofs([...(last.report.proofs ?? []), proof]),
    };
    report.mutation = mutationOf(report);
    report.gates = evaluateGates(report, fresh.gates);
    useTestStudioStore.getState().updateRun(projectId, last.id, { report });
    await writeReportFiles(
      run,
      report,
      reportMarkdown(report, fresh.name),
      JSON.stringify(toCtrf(report, fresh.name), null, 2),
    );
  }
  const suite = project.plan.find((s) => s.id === suiteId);
  useTestStudioStore.getState().appendLog(projectId, {
    id: newTestId("log"),
    level: summary.survived === 0 ? "success" : "warn",
    text: `${file}: ${summary.killed}/${summary.total} mutants killed by ${suite?.name ?? suiteId}`,
    at: new Date(nowMs()).toISOString(),
  });
  return {
    ok: true,
    killed: summary.killed,
    total: summary.total,
    survivors: summary.survivors.map((s) => ({
      line: s.line ?? 0,
      mutator: s.mutator ?? "",
    })),
    runId,
  };
}

const PROOF_REFUSAL_GUIDANCE: Partial<
  Record<Extract<ProofOutcome, { ok: false }>["reason"], string>
> = {
  already_proving:
    "Another prove is still working; wait for its receipt, then prove the next file.",
  harness_stopped:
    "The proof ended before it was done (the server restarted, or node is missing). The file was put back. Call prove again.",
  timeout:
    "The proof took too long. Name a faster suite or a lower max_mutants and call prove again.",
};

/** What the agent is told about a proof it asked for. */
function proofReceiptPayload(
  outcome: ProofOutcome,
  { file, suiteId }: { file: string; suiteId: string },
): Record<string, unknown> {
  if (!outcome.ok) {
    return {
      status: "rejected",
      reason: outcome.reason,
      detail: outcome.detail,
      guidance: PROOF_REFUSAL_GUIDANCE[outcome.reason],
      shape: COMMAND_SHAPES.prove,
    };
  }
  return {
    status: "ok",
    file,
    suite_id: suiteId,
    killed: outcome.killed,
    total: outcome.total,
    survivors: outcome.survivors,
    guidance:
      outcome.total === 0
        ? "No mutable operators found in that file; pick a file with conditions or arithmetic."
        : outcome.survivors.length
          ? "Survivors are behaviour the suite does not check. Add assertions for those lines, run, and prove again."
          : "Every mutant was killed: the suite detects changes in this file.",
  };
}

/* ── Picking a job up again ────────────────────────────────────────────── */

/**
 * Follows the run and the proof that were working when the page went away
 * (reload, closed tab, another tab closed). The harness does not notice a
 * reload, so its results are read as if the page had been there, and the
 * agent gets the receipt it still waits for. A run used to be written off as
 * "interrupted" here: its results were lost and the agent waited for good.
 *
 * @spec NT-003 — Harness
 */
export async function resumeTestJobs(
  projectId: string,
  context: Omit<DispatchContext, "actionId" | "actionAt">,
): Promise<void> {
  const { runInWorkspace, postResult } = context;
  if (!runInWorkspace) return;
  const nowMs = context.now ?? Date.now;
  const options = { runInWorkspace, now: context.now, poll: context.poll };
  const current = () => useTestStudioStore.getState().projects[projectId];
  const project = current();
  if (!project) return;
  /** Late news about an old job must not wake a long-idle agent (BF-279). */
  const isNews = (finishedAt: string | undefined) =>
    isFreshAction(finishedAt, nowMs(), NO_PROJECT_REPLY_MAX_AGE_MS);

  const jobs: Promise<unknown>[] = [];
  for (const { id } of project.runs.filter((r) => r.status === "running")) {
    if (followedJobs.has(id)) continue;
    jobs.push(
      followJob(id, async () => {
        // The tab that had it may have finished it while this one waited.
        await useTestStudioStore.persist?.rehydrate();
        const run = current()?.runs.find((r) => r.id === id);
        if (run?.status !== "running") return;
        const outcome = await followRun(projectId, id, options);
        const ended = current()?.runs.find((r) => r.id === id);
        if (!isNews(ended?.finishedAt)) return;
        if (run.triggeredBy === "agent") {
          postResult(
            receipt(withActionId(runReceiptPayload(outcome), run.actionId)),
          );
        } else if (outcome.ok) postResult(userRunReceipt(outcome.report));
      }),
    );
  }
  const { proof } = project;
  if (proof && !followedJobs.has(proof.id)) {
    jobs.push(
      followJob(proof.id, async () => {
        await useTestStudioStore.persist?.rehydrate();
        if (current()?.proof?.id !== proof.id) return;
        const outcome = await followProof(projectId, proof.id, options).finally(
          () => useTestStudioStore.getState().setProof(projectId, null),
        );
        const waited = isFreshAction(
          proof.startedAt,
          nowMs(),
          DEFAULT_RUN_TIMEOUT_MS + NO_PROJECT_REPLY_MAX_AGE_MS,
        );
        if (waited)
          postResult(
            receipt(
              withActionId(proofReceiptPayload(outcome, proof), proof.actionId),
            ),
          );
      }),
    );
  }
  // Left behind by a version that did not record which run it was.
  if (jobs.length === 0 && project.status === "running" && !followedJobs.size)
    useTestStudioStore.getState().setStatus(projectId, "ready");
  await Promise.all(jobs);
}

/**
 * Kinds the recorded stack can test may not be marked not_applicable: a
 * dependency audit exists for every ecosystem, and an app that starts over
 * HTTP has an API, flows and latency to test. The rejection names the
 * suite the agent should write instead.
 */
export function notApplicableRefusal(
  suite: SuitePlan,
  stack: StackInfo | null,
): string | null {
  if (!suite.notApplicable) return null;
  if (suite.kind === "security") {
    return "security is always applicable: run a dependency audit (npm audit --json, pip-audit -f json, govulncheck -json, cargo audit --json) and a static scan where available";
  }
  if (stack?.appStart && HTTP_KINDS.includes(suite.kind)) {
    return `${suite.kind} is applicable: the stack records an app that starts over HTTP (${stack.appStart.url}); write a suite that starts it in setup and tests it`;
  }
  return null;
}
const HTTP_KINDS: TestKind[] = ["api", "e2e", "performance"];

/* ── Completion ────────────────────────────────────────────────────────── */

/** What still blocks `complete`, in the words the receipt uses. */
export function completionBlockers(project: TestProject): string[] {
  const missing: string[] = [];
  if (!project.stack) missing.push("no_stack");
  const applicable = project.plan.filter(isRunnableSuite);
  if (applicable.length === 0) missing.push("no_plan");
  const report = latestReport(project);
  if (!report) missing.push("no_run");
  else {
    const ran = new Set(
      project.runs.flatMap((r) =>
        r.report
          ? r.report.suites.filter((s) => hasResult(s.status)).map((s) => s.id)
          : [],
      ),
    );
    const never = applicable.filter((s) => !ran.has(s.id));
    if (never.length)
      missing.push(`suites_never_run:${never.map((s) => s.id).join(",")}`);
    if (report.gates.results.length === 0) missing.push("gates_not_evaluated");
    // Tests that never had to catch a bug prove nothing: at least one
    // prove run (or a mutation suite) is required when code-level suites exist.
    const codeLevel = applicable.some(
      (s) => s.kind === "unit" || s.kind === "integration",
    );
    const proven = project.runs.some((r) => r.report?.mutation);
    if (codeLevel && !proven) missing.push("no_mutation_proof");
  }
  if (project.runs.some((r) => r.status === "running"))
    missing.push("run_in_progress");
  if (project.proof) missing.push("prove_in_progress");
  if (project.questions.some((q) => q.status === "open"))
    missing.push("open_questions");
  return missing;
}

/* ── Auto-continue ─────────────────────────────────────────────────────── */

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
  project: Pick<TestProject, "status" | "questions">;
  /** The agent acted on the answer, then asked the user to say when. */
  handedBack?: boolean;
}): boolean {
  if (!agentIdle || lastReceiptAt === null) return false;
  if (nudgedForReceiptAt === lastReceiptAt || handedBack) return false;
  if (now - lastReceiptAt > AUTO_CONTINUE_WINDOW_MS) return false;
  if (project.status === "done") return false;
  if (project.questions.some((q) => q.status === "open")) return false;
  return true;
}

export const MID_PLAN_MAX_NUDGES = 3;
export const MID_PLAN_CONTINUE_MESSAGE =
  "You ended your turn but the test report is not complete and nothing is waiting on me. Call describe if you need the state, then continue with the next step (stack, plan, gates, run, prove, findings, complete). Keep going until a card needs me or complete succeeds.";

export function shouldContinueMidPlan({
  agentIdle,
  idleAt,
  nudgedForIdleAt,
  nudgesWithoutProgress,
  lastAgentText,
  project,
}: {
  agentIdle: boolean;
  idleAt: number | null;
  nudgedForIdleAt: number | null;
  nudgesWithoutProgress: number;
  lastAgentText: string | null;
  project: TestProject;
}): boolean {
  if (!agentIdle || idleAt === null || nudgedForIdleAt === idleAt) return false;
  if (nudgesWithoutProgress >= MID_PLAN_MAX_NUDGES) return false;
  if (project.status === "done" || project.status === "failed") return false;
  if (project.runs.some((r) => r.status === "running") || project.proof)
    return false;
  // The user stopped the last run: going on is theirs to decide.
  if (project.runs.at(-1)?.error === "stopped") return false;
  // Nothing blocks complete and the summary is filed: the agent is done.
  if (completionBlockers(project).length === 0 && project.report) return false;
  if (project.questions.some((q) => q.status === "open")) return false;
  if (handsTurnToUser(lastAgentText)) return false;
  return true;
}

/**
 * Whether the project still has work in it that nothing is doing or waiting
 * for: the case in which a stopped agent needs a push from the user.
 */
export function workIsLeft(project: TestProject): boolean {
  return (
    project.status !== "done" &&
    project.status !== "failed" &&
    !project.proof &&
    !project.runs.some((r) => r.status === "running") &&
    !project.questions.some((q) => q.status === "open")
  );
}

/** Stops the run that is working now; its follower records what it has. */
export async function stopActiveRun(
  projectId: string,
  runInWorkspace: RunInWorkspace,
): Promise<boolean> {
  const active = useTestStudioStore
    .getState()
    .projects[projectId]?.runs.find((r) => r.status === "running");
  return active ? stopHarness(runInWorkspace, active.id) : false;
}

/* ── Replay ────────────────────────────────────────────────────────────── */

/**
 * Catch-up for commands the studio never saw while the tab was away. `run`
 * and `prove` made in the last two minutes are run (the page simply was not
 * listening yet); older ones are answered with a rejection (re-running them
 * unasked would start long jobs the agent did not request now); `log` is
 * just marked.
 */
export async function replayMissedTestCommands(
  events: readonly OpenHandsEvent[],
  context: Omit<DispatchContext, "actionId">,
): Promise<string[]> {
  const project = findProjectForConversation(context.conversationId);
  if (!project) return [];
  const store = useTestStudioStore.getState();
  const now = (context.now ?? Date.now)();
  // A call the studio already answered, or one the agent moved on from, is
  // history: answering it again wakes the agent (BF-279). This must not
  // depend on the handled list, which starts empty and can be lost.
  const settled = settledStudioCallIds(
    events,
    isTestControlActionEvent,
    TEST_RESULT_PREFIX,
  );
  // Unanswered calls older than the history window are applied late, with
  // their receipts recorded without starting the agent (BF-560).
  const receiptsNameCalls = hasIdentifiedReceipts(events, TEST_RESULT_PREFIX);
  const ageOf = (event: OpenHandsEvent) =>
    unansweredCallAge(event.timestamp, now, receiptsNameCalls);
  const late = <T extends object>(ctx: T, event: OpenHandsEvent): T =>
    ageOf(event) === "late"
      ? {
          ...ctx,
          lateReplay: true,
          postResult: recordOnlyPoster(context.conversationId!, withNextStep),
        }
      : ctx;
  events.forEach((event) => {
    if (!isTestControlActionEvent(event)) return;
    const id = String(event.id);
    if (settled.has(id) || ageOf(event) === "history")
      store.markActionHandled(project.id, id);
  });
  const handled = new Set(
    useTestStudioStore.getState().projects[project.id]?.handledActionIds ?? [],
  );
  const replayed: string[] = [];
  for (const event of events) {
    if (!isTestControlActionEvent(event)) continue;
    const id = String(event.id);
    // A live call waiting for this catch-up is answered by its own path.
    if (handled.has(id) || isLiveCallPending(id)) continue;
    const command = event.action.command;
    if (command === "log") {
      store.markActionHandled(project.id, id);
      continue;
    }
    if (command === "run" || command === "prove") {
      // Made seconds ago, before this page was listening (the agent's first
      // calls often beat the socket, and a page reloaded while a run was
      // starting hands its call back): the agent is waiting for exactly this
      // job, so run it. Not awaited, so later calls are not held for minutes.
      if (isJustMissed(event.timestamp, now)) {
        void handleTestControlAction(event.action, {
          ...context,
          actionId: id,
          actionAt: event.timestamp,
        });
        replayed.push(id);
        continue;
      }
      if (store.markActionHandled(project.id, id)) {
        postReceipt(late({ ...context, actionId: id }, event), {
          status: "rejected",
          reason: "studio_was_away",
          guidance: `The studio was not open when this ${command} call arrived, so nothing ran. Call describe, then ${command} again.`,
        });
        replayed.push(id);
      }
      continue;
    }
    await handleTestControlAction(
      event.action,
      late({ ...context, actionId: id, actionAt: event.timestamp }, event),
    );
    replayed.push(id);
  }
  return replayed;
}

/**
 * A missed run/prove younger than this is run on catch-up; an older one is
 * answered "studio_was_away", because starting a long job the agent asked for
 * minutes ago, unasked now, could clash with what it did since.
 */
export const MISSED_JOB_RUN_MAX_AGE_MS = 2 * 60_000;

function isJustMissed(timestamp: string | undefined, now: number): boolean {
  const at = Date.parse(timestamp ?? "");
  return (
    Number.isFinite(at) &&
    now - at >= -60_000 &&
    now - at < MISSED_JOB_RUN_MAX_AGE_MS
  );
}

/** Files changed in the last commit plus the working tree, for test focus. */
async function readChangedFiles(run: RunInWorkspace): Promise<string[]> {
  try {
    const result = await run(
      "(git diff --name-only HEAD~1..HEAD 2>/dev/null; git status --porcelain 2>/dev/null | awk '{print $2}') | sort -u | head -60",
    );
    return (result.stdout ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith(".neotest"));
  } catch {
    return [];
  }
}

/* ── KT docs ───────────────────────────────────────────────────────────── */

/**
 * Finds the KT docs Neo already generated for the project (store, then
 * Supabase), writes them into the workspace when a runtime is attached, and
 * records the result on the project. Shared by `describe`, the studio's
 * mount-time sync and the KT card.
 */
export async function syncProjectKt(
  projectId: string,
  runtime?: TestRuntime,
): Promise<TestProject["kt"] | null> {
  const store = useTestStudioStore.getState();
  const project = store.projects[projectId];
  if (!project) return null;
  if (project.kt.status === "generating") return project.kt;
  const resolved = await resolveTestKnowledge(project.source);
  if (!resolved) {
    // A failed generation keeps its error on the card until docs exist.
    if (project.kt.status === "error") return project.kt;
    store.setKt(projectId, {
      status: "none",
      exportedCommit: project.kt.exportedCommit,
    });
    return useTestStudioStore.getState().projects[projectId]?.kt ?? null;
  }
  const summary = summarizeKnowledge(resolved.knowledge, resolved.from);
  let exportedCommit = project.kt.exportedCommit;
  if (runtime?.conversationUrl && runtime.workingDir) {
    exportedCommit = await ensureKtInWorkspace(
      runtime,
      resolved.knowledge,
      project.source,
    );
  }
  store.setKt(projectId, { ...summary, exportedCommit });
  return useTestStudioStore.getState().projects[projectId]?.kt ?? null;
}

/**
 * Generates KT docs for the project from the studio's own checkout, exports
 * them, and tells the agent. The knowledge store carries progress under
 * `knowledgeRepositoryId(source)` while it runs.
 */
export async function startKtGeneration(
  projectId: string,
  runtime: TestRuntime,
  run: RunInWorkspace,
  postResult?: PostResultFn,
): Promise<TestProject["kt"] | null> {
  const store = useTestStudioStore.getState();
  const project = store.projects[projectId];
  if (!project) return null;
  if (project.kt.status === "generating") return project.kt;
  store.setKt(projectId, { status: "generating", error: undefined });
  store.appendLog(projectId, {
    id: newTestId("log"),
    level: "info",
    text: `Generating KT docs for ${project.name} (${knowledgeRepositoryId(project.source)})`,
    at: new Date().toISOString(),
  });
  const outcome = await generateKtForProject(project.source, runtime, run);
  if (!outcome.ok) {
    useTestStudioStore.getState().setKt(projectId, {
      status: "error",
      error: outcome.detail ?? outcome.reason,
    });
    postResult?.(
      receipt({
        status: "kt_generation_failed",
        reason: outcome.reason,
        detail: outcome.detail,
        guidance:
          "Plan from the README, entry points and routes instead; KT docs can be generated later from the Knowledge page.",
      }),
    );
    return useTestStudioStore.getState().projects[projectId]?.kt ?? null;
  }
  const exportedCommit = await ensureKtInWorkspace(
    runtime,
    outcome.knowledge,
    project.source,
  );
  useTestStudioStore.getState().setKt(projectId, {
    ...summarizeKnowledge(outcome.knowledge, "generated"),
    exportedCommit,
  });
  useTestStudioStore.getState().appendLog(projectId, {
    id: newTestId("log"),
    level: "success",
    text: `KT docs ready: ${outcome.knowledge.pages.length} pages at .neodevex/kt/`,
    at: new Date().toISOString(),
  });
  postResult?.(
    receipt({
      status: "kt_docs_ready",
      index: ".neodevex/kt/INDEX.md",
      pages: outcome.knowledge.pages.length,
      commit: outcome.knowledge.commitSha,
      guidance:
        "Read .neodevex/kt/INDEX.md and the pages for the areas you will test, then refine the plan (set_plan) with what the architecture map shows.",
    }),
  );
  return useTestStudioStore.getState().projects[projectId]?.kt ?? null;
}

/* ── describe ──────────────────────────────────────────────────────────── */

function summarizeReport(report: TestReport) {
  const carried = report.suites.filter((s) => s.carriedFrom);
  return {
    run_id: report.runId,
    at: report.finishedAt,
    verdict: report.gates.verdict,
    headline: reportHeadline(report),
    tests: report.counts,
    pass_rate: passRate(report.counts),
    line_coverage: report.coverage?.lines.pct,
    p95_ms: worstPerf(report.perf, "p95Ms"),
    data_checks: report.checks.length
      ? {
          total: report.checks.length,
          failed: report.checks.filter((c) => c.status !== "pass").length,
        }
      : undefined,
    security: report.security.length,
    accessibility: report.accessibility.length,
    mutation_score: report.mutation?.score,
    flaky: report.flaky.length,
    gates_failed: report.gates.results
      .filter((g) => g.verdict === "failed")
      .map((g) => `${g.rule.id}: ${g.detail}`),
    gates_warned: report.gates.results
      .filter((g) => g.verdict === "warned")
      .map((g) => `${g.rule.id}: ${g.detail}`),
    suites: report.suites.map((s) => ({
      id: s.id,
      kind: s.kind,
      status: s.status,
      tests: s.counts.total,
      failed: s.counts.failed + s.counts.error,
      exit_code_only: s.exitCodeOnly || undefined,
      warnings: s.warnings.length ? s.warnings.slice(0, 5) : undefined,
    })),
    failures: report.suites
      .flatMap((s) =>
        s.cases
          .filter((c) => c.status === "failed" || c.status === "error")
          .map((c) => ({
            suite: s.id,
            test: c.name,
            file: c.file,
            line: c.line,
            message: c.message?.slice(0, 300),
          })),
      )
      .slice(0, 30),
    // Counted above, but executed by an earlier run.
    carried_suites: carried.length
      ? carried.map((s) => ({ id: s.id, from_run: s.carriedFrom }))
      : undefined,
    kinds_not_run: report.kindsNotRun,
    trend: report.trend,
  };
}

async function describeProject(
  project: TestProject,
  run: RunInWorkspace | undefined,
  runtime?: TestRuntime,
) {
  let stackHint: ReturnType<typeof detectStack> | undefined;
  let ktDocs = false;
  let synthDirs: string[] = [];
  let changedFiles: string[] = [];
  if (run) {
    try {
      const listing = await run(STACK_FIND_COMMAND);
      const files = (listing.stdout ?? "")
        .split("\n")
        .map((l) => l.trim().replace(/^\.\//, ""))
        .filter(Boolean);
      let pkg: unknown;
      if (files.includes("package.json")) {
        const text = await readWorkspaceFile(run, "package.json", 200_000);
        try {
          pkg = text ? JSON.parse(text) : undefined;
        } catch {
          pkg = undefined;
        }
      }
      stackHint = detectStack(files, pkg);
    } catch {
      stackHint = undefined;
    }
    ktDocs = await hasKtDocs(run);
    synthDirs = await listSynthRunsInWorkspace(run);
    changedFiles = await readChangedFiles(run);
  }
  const kt = (await syncProjectKt(project.id, runtime)) ?? project.kt;
  const synthProjects = Object.values(
    useSynthStudioStore.getState().projects,
  ).filter((p) => p.source.name === project.source.name);
  const synthRuns = synthProjects.flatMap((p) =>
    p.runs
      .filter((r) => r.validation.ok)
      .map((r) => ({
        project: p.name,
        run_id: r.id,
        scenario: r.scenarioId,
        rows: r.rowsTotal,
        dir: r.workspaceDir,
        verified: Boolean(
          r.verification &&
          ((r.verification.rowsLoaded ?? 0) > 0 ||
            (r.verification.testsTotal ?? 0) > 0),
        ),
        formats: r.formats,
      })),
  );
  const latest = latestReport(project);
  const languages = project.stack?.languages ?? stackHint?.languages ?? [];
  const catalog = catalogByKind(languages);
  return {
    // Open-source tools (MIT first) per kind for the recorded stack, with
    // the exact invocation that writes a result the studio parses.
    tool_catalog: Object.fromEntries(
      TEST_KINDS.map((kind) => [
        kind,
        (catalog[kind] ?? []).slice(0, 6).map((tool) => ({
          id: tool.id,
          name: tool.name,
          license: tool.license,
          mit: tool.mit,
          command: tool.command,
          result: tool.result,
          generates: tool.generates,
          needs: tool.needs,
          notes: tool.notes,
        })),
      ]),
    ),
    // Where to aim new tests: least covered files and recent changes.
    coverage_gaps: latest?.coverage?.hotspots.slice(0, 10),
    changed_files: changedFiles,
    failing_tests: latest
      ? latest.suites
          .flatMap((s) =>
            s.cases
              .filter((c) => c.status === "failed" || c.status === "error")
              .map((c) => ({
                suite: s.id,
                test: c.name,
                file: c.file,
                line: c.line,
              })),
          )
          .slice(0, 30)
      : [],
    project: {
      id: project.id,
      name: project.name,
      source: project.source,
      status: project.status,
    },
    resumed:
      Boolean(project.stack) ||
      project.plan.length > 0 ||
      project.runs.length > 0,
    stack: project.stack,
    stack_hints: stackHint
      ? {
          languages: stackHint.languages,
          frameworks: stackHint.frameworks,
          runners: stackHint.runners,
          ci: stackHint.ci,
          evidence: stackHint.evidence,
          suggested_suites: stackHint.suggestions,
        }
      : undefined,
    kt_docs: {
      // Neo's own Knowledge module: generated architecture pages for this
      // repository, not the repository's markdown.
      status: kt.status,
      generated_in_neo: kt.status === "available",
      source: kt.from,
      commit: kt.commitSha,
      generated_at: kt.generatedAt,
      present_in_workspace: ktDocs || Boolean(kt.exportedCommit),
      index: ".neodevex/kt/INDEX.md",
      pages: kt.pages?.slice(0, 40),
      guidance:
        kt.status === "available"
          ? "Neo already generated KT docs for this project. Read the index and the high-importance pages for the areas you will test BEFORE planning; cite pages as evidence."
          : kt.status === "generating"
            ? "KT docs are being generated right now; a kt_docs_ready receipt will arrive. Continue discovery from the README and entry points meanwhile."
            : "No KT docs exist yet. Call describe {generate_kt: true} to have Neo generate them from this checkout (takes a few minutes; a kt_docs_ready receipt arrives) and continue discovery from the README, entry points and routes meanwhile.",
    },
    synth_data: {
      datasets: synthRuns,
      workspace_dirs: synthDirs,
      guidance:
        synthRuns.length || synthDirs.length
          ? "Use these datasets for data and load tests: load seed.*.sql / data/*.json into a fresh database, point the suites at it, and write data checks against the rules Synth recorded."
          : "No Neo Synth dataset for this source yet. For data suites that need rows, ask the user (ask_choice) whether to generate one on the Synth page, or use the project's own fixtures.",
    },
    plan: project.plan.map((s) => ({
      id: s.id,
      kind: s.kind,
      name: s.name,
      command: s.command,
      results: s.results,
      origin: s.origin,
      not_applicable: s.notApplicable,
      timeout_sec: s.timeoutSec,
    })),
    kinds_without_suite: TEST_KINDS.filter(
      (k) => !project.plan.some((s) => s.kind === k),
    ),
    gates: project.gates.map((g) => ({ ...g, label: METRIC_LABELS[g.metric] })),
    runs: project.runs.map((r) => ({
      run_id: r.id,
      status: r.status,
      triggered_by: r.triggeredBy,
      suites: r.suiteIds,
      verdict: r.report?.gates.verdict,
      headline: r.report ? reportHeadline(r.report) : undefined,
    })),
    latest_report: latest ? summarizeReport(latest) : undefined,
    findings: project.findings.map((f) => ({
      id: f.id,
      title: f.title,
      severity: f.severity,
      kind: f.kind,
      status: f.status,
    })),
    open_questions: project.questions
      .filter((q) => q.status === "open")
      .map((q) => q.id),
    answers: project.questions
      .filter((q) => q.status === "answered")
      .map((q) => ({
        question_id: q.id,
        title: q.title,
        selected: q.selected,
        other: q.other,
      })),
    schedule: project.schedule
      ? {
          automation_id: project.schedule.automationId,
          description: project.schedule.description,
        }
      : undefined,
    report: project.report,
    paths: {
      dir: NEOTEST_DIR,
      harness: HARNESS_PATH,
      plan: PLAN_PATH,
      results: RESULTS_DIR,
      report_md: REPORT_MD_PATH,
      latest_json: LATEST_JSON_PATH,
    },
    completion_blockers: completionBlockers(project),
    commands: COMMAND_SHAPES,
  };
}

/** The runtime with its working directory resolved (once per call). */
async function resolveRuntime(
  context: DispatchContext,
): Promise<TestRuntime | undefined> {
  if (!context.runtime) return undefined;
  if (context.runtime.workingDir || !context.conversationId)
    return context.runtime;
  try {
    const workingDir =
      await AgentServerConversationService.resolveConversationWorkingDir(
        context.conversationId,
      );
    return { ...context.runtime, workingDir };
  } catch {
    return context.runtime;
  }
}

/* ── Dispatcher ────────────────────────────────────────────────────────── */

/**
 * Answers one call of the agent: in one tab only, and always with a receipt.
 * Without one the agent waits for good.
 */
export function handleTestControlAction(
  action: TestControlAction,
  context: DispatchContext,
): Promise<void> {
  return claimStudioCall(context.actionId, () =>
    answerTestControlAction(action, context).catch((error: unknown) => {
      if (action.command === "log") return;
      postReceipt(context, {
        status: "rejected",
        reason: "studio_error",
        detail: error instanceof Error ? error.message : String(error),
        guidance: `The studio could not finish this ${action.command} call. Call it once more; if it fails again, tell the user what the detail says.`,
      });
    }),
  );
}

async function answerTestControlAction(
  action: TestControlAction,
  context: DispatchContext,
): Promise<void> {
  const store = useTestStudioStore.getState();
  const payload = payloadOf(action);

  if (!isCommand(action.command)) {
    if (mayAnswerWithoutProject(context))
      postReceipt(context, {
        status: "rejected",
        reason: "unknown_command",
        valid_commands: TEST_CONTROL_COMMANDS,
      });
    return;
  }
  if (
    !context.lateReplay &&
    !isFreshAction(
      context.actionAt,
      (context.now ?? Date.now)(),
      NO_PROJECT_REPLY_MAX_AGE_MS,
    )
  ) {
    // History (socket resend or mount catch-up): record it, never answer it.
    const own = findProjectForConversation(context.conversationId, {
      allowActiveFallback: false,
    });
    if (own && context.actionId)
      store.markActionHandled(own.id, context.actionId);
    return;
  }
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
        "This conversation is not attached to a Neo Test project. Ask the user to open the studio from the Test page.",
    });
    return;
  }
  const projectId = project.id;
  if (context.actionId && !store.markActionHandled(projectId, context.actionId))
    return;
  const nowMs = context.now ?? Date.now;
  const now = new Date(nowMs()).toISOString();
  const log = (level: "info" | "warn" | "error" | "success", text: string) =>
    store.appendLog(projectId, {
      id: newTestId("log"),
      level,
      text: text.slice(0, 400),
      at: now,
    });

  switch (action.command) {
    case "describe": {
      if (payload.generate_kt === true && context.runInWorkspace) {
        const runtime = await resolveRuntime(context);
        if (runtime?.conversationUrl && runtime.workingDir) {
          // Fire and forget: the receipt arrives when the docs are ready.
          void startKtGeneration(
            projectId,
            runtime,
            context.runInWorkspace,
            context.postResult,
          );
        }
      }
      postReceipt(context, {
        status: "ok",
        ...(await describeProject(
          project,
          context.runInWorkspace,
          await resolveRuntime(context),
        )),
      });
      return;
    }

    case "record_stack": {
      const secrets = scanForSecrets(payload);
      if (!secrets.ok) {
        postReceipt(context, {
          status: "rejected",
          reason: "secret_detected",
          at: secrets.at,
          guidance:
            "Never record credentials or connection strings; reference them by environment-variable name.",
        });
        return;
      }
      const stack = parseStack(payload, now);
      if (!stack) {
        postReceipt(context, {
          status: "rejected",
          reason: "missing_languages",
          shape: COMMAND_SHAPES.record_stack,
        });
        return;
      }
      if (stack.evidence.length === 0) {
        postReceipt(context, {
          status: "rejected",
          reason: "missing_evidence",
          guidance:
            "List the files that prove the stack (package.json, pyproject.toml, config files).",
        });
        return;
      }
      store.setStack(projectId, stack);
      if (project.status === "intake" || project.status === "discovering")
        store.setStatus(projectId, "planning");
      log(
        "success",
        `Stack recorded: ${stack.languages.join(", ")}${stack.runners.length ? ` · ${stack.runners.join(", ")}` : ""}`,
      );
      postReceipt(context, {
        status: "ok",
        recorded: {
          languages: stack.languages,
          runners: stack.runners,
          existing_suites: stack.existingSuites.length,
        },
        guidance:
          "Now set_plan: one suite per kind you can run here, with result files under .neotest/results/; mark kinds that do not apply with not_applicable and a reason.",
      });
      return;
    }

    case "set_plan": {
      if (!project.stack) {
        postReceipt(context, {
          status: "rejected",
          reason: "stack_required",
          guidance:
            "Call record_stack first so the plan is grounded in the real runners and commands.",
        });
        return;
      }
      const parsed = parseSuites(payload.suites);
      const { rejected } = parsed;
      const suites = parsed.suites.filter((s) => {
        const refusal = notApplicableRefusal(s, project.stack);
        if (refusal) rejected.push(`${s.id}: ${refusal}`);
        return !refusal;
      });
      if (suites.length === 0) {
        postReceipt(context, {
          status: "rejected",
          reason: "no_valid_suites",
          rejected,
          shape: COMMAND_SHAPES.set_plan,
        });
        return;
      }
      const withoutResults = suites.filter(
        (s) =>
          !s.notApplicable && s.results.length === 0 && s.kind !== "mutation",
      );
      store.upsertSuites(projectId, suites, {
        replace: payload.replace === true,
      });
      const fresh = useTestStudioStore.getState().projects[projectId];
      if (fresh && fresh.status !== "running" && fresh.status !== "done")
        store.setStatus(projectId, "ready");
      const runnable = suites.filter(isRunnableSuite).length;
      log(
        "success",
        `Plan: ${runnable} ${runnable === 1 ? "suite" : "suites"} ${payload.replace === true ? "set" : "added"}${runnable < suites.length ? `, ${suites.length - runnable} not applicable` : ""}`,
      );
      postReceipt(context, {
        status: "ok",
        plan: fresh?.plan.map((s) => ({
          id: s.id,
          kind: s.kind,
          name: s.name,
          not_applicable: s.notApplicable,
        })),
        rejected: rejected.length ? rejected : undefined,
        warnings: withoutResults.length
          ? withoutResults.map(
              (s) =>
                `${s.id}: no result files declared; only its exit code will count (add a JUnit/JSON reporter)`,
            )
          : undefined,
        kinds_without_suite: TEST_KINDS.filter(
          (k) => !fresh?.plan.some((s) => s.kind === k),
        ),
        guidance:
          "Review gates with set_gates if the defaults do not fit, then run. Make sure the commands write the result files you declared.",
      });
      return;
    }

    case "set_gates": {
      const base =
        payload.reset_defaults === true
          ? DEFAULT_GATES.map((g) => ({ ...g }))
          : project.gates;
      const { rules, rejected } = normalizeGates(payload.gates ?? []);
      const byId = new Map<string, GateRule>(base.map((g) => [g.id, g]));
      for (const rule of rules) byId.set(rule.id, rule);
      const gates = [...byId.values()];
      if (project.runs.some((r) => r.status === "running")) {
        postReceipt(context, {
          status: "rejected",
          reason: "run_in_progress",
          guidance: "Gates cannot change while a run is in progress.",
        });
        return;
      }
      store.setGates(projectId, gates);
      log("info", `Gates: ${gates.length} rule(s)`);
      postReceipt(context, {
        status: "ok",
        gates: gates.map((g) => ({ ...g, label: METRIC_LABELS[g.metric] })),
        rejected: rejected.length ? rejected : undefined,
      });
      return;
    }

    case "ask_choice": {
      const questionId = str(payload.question_id);
      const title = str(payload.title);
      const options = parseOptions(payload.options);
      if (!questionId || !title || options.length === 0) {
        postReceipt(context, {
          status: "rejected",
          reason: "invalid_question",
          shape: COMMAND_SHAPES.ask_choice,
        });
        return;
      }
      const existing = project.questions.find((q) => q.id === questionId);
      if (existing?.status === "answered") {
        postReceipt(context, {
          status: "answered",
          question_id: questionId,
          selected: existing.selected,
          other: existing.other,
          note: "already answered",
        });
        return;
      }
      const question: ChoiceQuestion = {
        id: questionId,
        title,
        prompt: str(payload.prompt),
        kind: payload.kind === "multi" ? "multi" : "single",
        options: withoutCatchAllOptions(options, payload.allow_other === true),
        allowOther: payload.allow_other === true,
        status: "open",
        selected: [],
        at: now,
      };
      store.askQuestion(projectId, question);
      log("info", `Asked: ${title}`);
      postReceipt(context, {
        status: "pending_user",
        question_id: questionId,
        guidance:
          "Wait for the user's answer; it arrives as a receipt with status 'answered'. Do not call run or complete meanwhile.",
      });
      return;
    }

    case "run": {
      const suiteIds = strList(payload.suite_ids);
      const outcome = await executeRun(projectId, {
        suiteIds: suiteIds.length ? suiteIds : undefined,
        retries: Math.min(2, Math.max(0, num(payload.retries) ?? 0)),
        triggeredBy: "agent",
        actionId: context.actionId,
        runInWorkspace: context.runInWorkspace,
        now: context.now,
        poll: context.poll,
      });
      // The next page answers it (catch-up or the run's follower).
      if (!outcome.ok && outcome.reason === "page_left") return;
      postReceipt(context, runReceiptPayload(outcome));
      return;
    }

    case "prove": {
      const file = str(payload.file);
      const suiteId = str(payload.suite_id);
      if (!file || !suiteId) {
        postReceipt(context, {
          status: "rejected",
          reason: "missing_fields",
          shape: COMMAND_SHAPES.prove,
        });
        return;
      }
      const outcome = await executeProof(projectId, {
        file,
        suiteId,
        maxMutants: Math.min(12, Math.max(1, num(payload.max_mutants) ?? 6)),
        actionId: context.actionId,
        runInWorkspace: context.runInWorkspace,
        now: context.now,
        poll: context.poll,
      });
      if (!outcome.ok && outcome.reason === "page_left") return;
      postReceipt(context, proofReceiptPayload(outcome, { file, suiteId }));
      return;
    }

    case "record_finding": {
      const secrets = scanForSecrets(payload);
      if (!secrets.ok) {
        postReceipt(context, {
          status: "rejected",
          reason: "secret_detected",
          at: secrets.at,
        });
        return;
      }
      const { findings, rejected } = parseFindings(
        payload.findings,
        now,
        project.plan,
      );
      if (findings.length === 0) {
        postReceipt(context, {
          status: "rejected",
          reason: "no_valid_findings",
          rejected,
          shape: COMMAND_SHAPES.record_finding,
        });
        return;
      }
      store.upsertFindings(projectId, findings);
      log(
        findings.some((f) => f.severity === "critical" || f.severity === "high")
          ? "error"
          : "warn",
        `${findings.length} finding(s) recorded`,
      );
      postReceipt(context, {
        status: "ok",
        recorded: findings.map((f) => ({
          id: f.id,
          severity: f.severity,
          kind: f.kind,
        })),
        rejected: rejected.length ? rejected : undefined,
      });
      return;
    }

    case "log": {
      const text = str(payload.text);
      if (!text) return;
      const level =
        payload.level === "warn" ||
        payload.level === "error" ||
        payload.level === "success"
          ? payload.level
          : "info";
      log(level, text);
      return;
    }

    case "complete": {
      const blockers = completionBlockers(project);
      if (blockers.length) {
        postReceipt(context, {
          status: "rejected",
          reason: "not_complete",
          blockers,
          guidance:
            "Every applicable suite must have run at least once, the latest run's gates must be evaluated, at least one prove run must exist when unit/integration suites do, and no card may be open. Run the missing suites, prove the files your tests cover, then complete.",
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
      const latest = latestReport(project)!;
      store.setReport(projectId, {
        summary: summary.slice(0, 4000),
        artifacts: [REPORT_MD_PATH, ...strList(payload.artifacts)].filter(
          (v, i, a) => a.indexOf(v) === i,
        ),
        at: now,
      });
      log("success", `Complete: ${reportHeadline(latest)}`);
      postReceipt(context, {
        status: "ok",
        verdict: latest.gates.verdict,
        headline: reportHeadline(latest),
        report_md: REPORT_MD_PATH,
      });
      return;
    }

    default:
      return;
  }
}
