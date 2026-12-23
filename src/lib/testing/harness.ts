/**
 * Browser side of the Neo Test harness: install it into the workspace,
 * write the plan, start a run detached (test suites outlive the runtime's
 * per-command timeout), poll its status file, read the artifacts it copied,
 * and keep the project's report files current.
 *
 * All content travels base64-encoded through `buildWriteFileCommands`; no
 * file content is ever interpolated raw into a shell command.
 *
 * @spec NT-003 — Harness
 * @spec NT-006 — Report, always present
 */
import HARNESS_SOURCE from "./neotest-runner.mjs?raw";
import { gitExcludeCommand } from "#/lib/git/exclude-entry";
import { buildWriteFileCommands } from "#/lib/knowledge/kt-workspace-export";
import type { RunInWorkspace } from "#/lib/modernization/replay-harness";
import { readWorkspaceFile } from "#/lib/synth/workspace";
import type {
  HarnessMutation,
  HarnessStatus,
  SuitePlan,
  TestReport,
} from "./model";
import { isRunnableSuite } from "./command";

export const NEOTEST_DIR = ".neotest";
export const HARNESS_PATH = `${NEOTEST_DIR}/run.mjs`;
export const PLAN_PATH = `${NEOTEST_DIR}/plan.json`;
export const RUNS_DIR = `${NEOTEST_DIR}/runs`;
export const RESULTS_DIR = `${NEOTEST_DIR}/results`;
export const REPORT_MD_PATH = `${NEOTEST_DIR}/REPORT.md`;
export const LATEST_JSON_PATH = `${NEOTEST_DIR}/latest.json`;
/** CTRF (MIT common test report format) view of the latest run. */
export const CTRF_PATH = `${NEOTEST_DIR}/ctrf.json`;
export const GIT_EXCLUDE_ENTRY = `${NEOTEST_DIR}/`;

/** Paths we read back: no quotes, no parent references. */
const SAFE_ID = /^[\w.-]+$/;
export const POLL_INTERVAL_MS = 3000;
/** A whole run may take a while; per-suite timeouts live in the plan. */
export const DEFAULT_RUN_TIMEOUT_MS = 45 * 60 * 1000;
/** Artifacts bigger than this are read in part (the parsers cope). */
export const MAX_ARTIFACT_BYTES = 6 * 1024 * 1024;

export function runDir(runId: string): string {
  return `${RUNS_DIR}/${runId}`;
}
export function statusPath(runId: string): string {
  return `${runDir(runId)}/status.json`;
}
export function mutationPath(runId: string): string {
  return `${runDir(runId)}/mutation.json`;
}
export function reportPath(runId: string): string {
  return `${runDir(runId)}/report.json`;
}
export function harnessLogPath(runId: string): string {
  return `${runDir(runId)}/harness.log`;
}

/** Writes one text file (chunked base64); false when any chunk failed. */
async function writeText(
  run: RunInWorkspace,
  path: string,
  content: string,
): Promise<boolean> {
  const dir = path.split("/").slice(0, -1).join("/");
  const commands = [
    ...(dir ? [`mkdir -p '${dir}'`] : []),
    ...buildWriteFileCommands({ path: `'${path}'`, content }),
  ];
  for (const command of commands) {
    const result = await run(command);
    if (result.exit_code !== 0) return false;
  }
  return true;
}

/** Installs (or refreshes) the harness; idempotent. */
export async function installHarness(run: RunInWorkspace): Promise<boolean> {
  try {
    const prepared = await run(
      `mkdir -p '${RUNS_DIR}' '${RESULTS_DIR}' && ${gitExcludeCommand(GIT_EXCLUDE_ENTRY)}`,
    );
    if (prepared.exit_code !== 0) return false;
    return await writeText(run, HARNESS_PATH, HARNESS_SOURCE);
  } catch {
    return false;
  }
}

/** Serialises the plan for the harness (only what it needs). */
export function planFile(suites: SuitePlan[]): string {
  return `${JSON.stringify(
    {
      version: 1,
      suites: suites.filter(isRunnableSuite).map((s) => ({
        id: s.id,
        kind: s.kind,
        name: s.name,
        command: s.command,
        cwd: s.cwd,
        env: s.env,
        timeoutSec: s.timeoutSec,
        setup: s.setup,
        teardown: s.teardown,
        results: s.results,
      })),
    },
    null,
    2,
  )}\n`;
}

export async function writePlan(
  run: RunInWorkspace,
  suites: SuitePlan[],
): Promise<boolean> {
  try {
    return await writeText(run, PLAN_PATH, planFile(suites));
  } catch {
    return false;
  }
}

/** The command the harness is started with; exported for the brief/tests. */
export function harnessCommand(
  runId: string,
  suiteIds?: string[],
  retries = 0,
): string {
  const suites = suiteIds?.length ? ` --suites ${suiteIds.join(",")}` : "";
  const again = retries > 0 ? ` --retries ${Math.floor(retries)}` : "";
  return `node ${HARNESS_PATH} --plan ${PLAN_PATH} --run ${runId}${suites}${again}`;
}

export function mutationCommand(
  runId: string,
  file: string,
  suiteId: string,
  maxMutants = 6,
): string {
  return `node ${HARNESS_PATH} --plan ${PLAN_PATH} --run ${runId} --mutate '${file}' --suite ${suiteId} --max-mutants ${maxMutants}`;
}

/**
 * Starts a run detached from the runtime command (which has its own short
 * timeout) and returns at once. Progress is read from status.json.
 */
export async function startRun(
  run: RunInWorkspace,
  runId: string,
  suiteIds?: string[],
  retries = 0,
): Promise<{ ok: boolean; error?: string }> {
  if (!SAFE_ID.test(runId)) return { ok: false, error: "bad run id" };
  const log = harnessLogPath(runId);
  const result = await run(
    `mkdir -p '${runDir(runId)}' && (nohup ${harnessCommand(runId, suiteIds, retries)} > '${log}' 2>&1 < /dev/null &) ; echo started`,
  );
  if (result.exit_code !== 0) {
    return { ok: false, error: result.stderr || "could not start the harness" };
  }
  return { ok: true };
}

export async function startMutation(
  run: RunInWorkspace,
  runId: string,
  file: string,
  suiteId: string,
  maxMutants?: number,
): Promise<{ ok: boolean; error?: string }> {
  if (!SAFE_ID.test(runId) || !SAFE_ID.test(suiteId))
    return { ok: false, error: "bad id" };
  if (!/^[\w./@ +,-]+$/.test(file) || file.includes(".."))
    return { ok: false, error: "bad file path" };
  const log = `${runDir(runId)}/mutation.log`;
  const result = await run(
    `mkdir -p '${runDir(runId)}' && (nohup ${mutationCommand(runId, file, suiteId, maxMutants)} > '${log}' 2>&1 < /dev/null &) ; echo started`,
  );
  if (result.exit_code !== 0) {
    return {
      ok: false,
      error: result.stderr || "could not start the mutation run",
    };
  }
  return { ok: true };
}

async function readJson<T>(
  run: RunInWorkspace,
  path: string,
): Promise<T | null> {
  const text = await readWorkspaceFile(run, path, MAX_ARTIFACT_BYTES);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function readStatus(run: RunInWorkspace, runId: string) {
  return readJson<HarnessStatus>(run, statusPath(runId));
}

export function readMutation(run: RunInWorkspace, runId: string) {
  return readJson<HarnessMutation>(run, mutationPath(runId));
}

export function readLatestReport(run: RunInWorkspace) {
  return readJson<TestReport>(run, LATEST_JSON_PATH);
}

/* ── Is the harness still there? ───────────────────────────────────────── */

/** The harness beats every 5 s; this long without one means it is gone. */
export const HARNESS_GONE_AFTER_SEC = 60;
/**
 * Two readings this far apart have to agree: right after a laptop wakes up,
 * the last beat is old although the harness is about to write the next one.
 */
const HEARTBEAT_CHECK_MS = 15_000;

/**
 * Seconds since the harness last gave a sign of life (its heartbeat, or the
 * start of the run when it never wrote one); null when the workspace did not
 * answer, which says nothing about the harness.
 */
async function secondsSilent(
  run: RunInWorkspace,
  runId: string,
): Promise<number | null> {
  if (!SAFE_ID.test(runId)) return null;
  const dir = runDir(runId);
  try {
    const result = await run(
      `beat=$(cut -d' ' -f1 '${dir}/heartbeat' 2>/dev/null); [ -n "$beat" ] || beat=$(stat -c %Y '${dir}/.' 2>/dev/null || stat -f %m '${dir}/.' 2>/dev/null); [ -n "$beat" ] && echo $(( $(date +%s) - beat )) || echo gone`,
    );
    const text = (result.stdout ?? "").trim();
    if (text === "gone") return Number.POSITIVE_INFINITY;
    return /^-?\d+$/.test(text) ? Number(text) : null;
  } catch {
    return null;
  }
}

/** Says once the harness process of `runId` has ended without finishing. */
function createGoneDetector(run: RunInWorkspace, runId: string) {
  let nextCheckAt: number | null = null;
  let silentBefore = false;
  return async (now: number): Promise<boolean> => {
    if (nextCheckAt === null) nextCheckAt = now + HEARTBEAT_CHECK_MS;
    if (now < nextCheckAt) return false;
    nextCheckAt = now + HEARTBEAT_CHECK_MS;
    const silent = await secondsSilent(run, runId);
    if (silent === null) return false;
    const gone = silent > HARNESS_GONE_AFTER_SEC;
    const confirmed = gone && silentBefore;
    silentBefore = gone;
    return confirmed;
  };
}

/**
 * Ends a run or proof the studio no longer waits for. The harness kills its
 * suites and puts a mutated file back when it is told to stop.
 */
export async function stopHarness(
  run: RunInWorkspace,
  runId: string,
): Promise<boolean> {
  if (!SAFE_ID.test(runId)) return false;
  try {
    // The pid is only trusted while its command line names this very run.
    const result = await run(
      `pid=$(cut -d' ' -f2 '${runDir(runId)}/heartbeat' 2>/dev/null); [ -n "$pid" ] && ps -o args= -p "$pid" 2>/dev/null | grep -q -- '${runId}' && kill -TERM "$pid" && echo stopped || true`,
    );
    return (result.stdout ?? "").includes("stopped");
  } catch {
    return false;
  }
}

/** Puts back a source file that a killed proof left mutated. */
export async function restoreAfterProof(run: RunInWorkspace): Promise<void> {
  await run(`node ${HARNESS_PATH} --restore`).catch(() => undefined);
}

/** Last lines of what the harness itself printed: why it did not start. */
export async function readHarnessLog(
  run: RunInWorkspace,
  runId: string,
): Promise<string | undefined> {
  const text = await readWorkspaceFile(run, harnessLogPath(runId), 20_000);
  return text?.trim().slice(-400) || undefined;
}

export interface WaitOptions {
  timeoutMs?: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** When the job began, for a job another page load started. */
  since?: number;
}

export interface Waited<T> {
  value: T | null;
  timedOut: boolean;
  /** The harness ended without finishing (killed, server restarted). */
  gone: boolean;
}

/**
 * Polls a file the harness keeps until it is marked finished, the harness is
 * gone, or time runs out. Always looks at least once: a job that ended while
 * no page was open is picked up however long ago that was.
 */
async function waitForFinish<T extends { finishedAt?: string }>(
  run: RunInWorkspace,
  runId: string,
  read: () => Promise<T | null>,
  options: WaitOptions,
  onRead?: (value: T) => void,
): Promise<Waited<T>> {
  const sleep =
    options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const deadline =
    (options.since ?? now()) + (options.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS);
  const isGone = createGoneDetector(run, runId);
  let last: T | null = null;
  let gone = false;
  for (;;) {
    const value = await read();
    if (value) {
      last = value;
      onRead?.(value);
      if (value.finishedAt) return { value, timedOut: false, gone: false };
    }
    if (gone) return { value: last, timedOut: false, gone: true };
    if (now() >= deadline) return { value: last, timedOut: true, gone: false };
    // Gone: read once more, it may have finished between the two looks.
    gone = await isGone(now());
    if (!gone) await sleep(options.intervalMs ?? POLL_INTERVAL_MS);
  }
}

/** Polls a status file until the harness marks it finished or time runs out. */
export async function waitForStatus(
  run: RunInWorkspace,
  runId: string,
  options: WaitOptions & {
    onProgress?: (status: HarnessStatus) => void;
  } = {},
): Promise<{
  status: HarnessStatus | null;
  timedOut: boolean;
  gone: boolean;
}> {
  let lastSignature = "";
  const { value, timedOut, gone } = await waitForFinish(
    run,
    runId,
    () => readStatus(run, runId),
    options,
    (status) => {
      const signature = status.suites
        .map((s) => `${s.id}:${s.status}`)
        .join(",");
      if (signature === lastSignature) return;
      lastSignature = signature;
      options.onProgress?.(status);
    },
  );
  return { status: value, timedOut, gone };
}

export async function waitForMutation(
  run: RunInWorkspace,
  runId: string,
  options: WaitOptions = {},
): Promise<{
  record: HarnessMutation | null;
  timedOut: boolean;
  gone: boolean;
}> {
  const { value, timedOut, gone } = await waitForFinish(
    run,
    runId,
    () => readMutation(run, runId),
    options,
  );
  return { record: value, timedOut, gone };
}

const ARTIFACT_READ_DELAYS_MS = [1_000, 3_000, 10_000];

/**
 * Reads an artifact the harness copied; null when it cannot be read. The
 * harness has already said the file exists, so a failed read is tried again:
 * one dropped request used to cost a suite all its results.
 */
export async function readArtifact(
  run: RunInWorkspace,
  path: string,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
): Promise<string | null> {
  let text = await readWorkspaceFile(run, path, MAX_ARTIFACT_BYTES);
  for (const delay of ARTIFACT_READ_DELAYS_MS) {
    if (text !== null) break;
    await sleep(delay);
    text = await readWorkspaceFile(run, path, MAX_ARTIFACT_BYTES);
  }
  return text;
}

/** Writes report.json for the run plus the always-current REPORT.md/latest.json. */
export async function writeReportFiles(
  run: RunInWorkspace,
  report: TestReport,
  markdown: string,
  ctrf?: string,
): Promise<string[]> {
  const written: string[] = [];
  const json = `${JSON.stringify(report, null, 2)}\n`;
  const files: (readonly [string, string])[] = [
    [reportPath(report.runId), json],
    [LATEST_JSON_PATH, json],
    [REPORT_MD_PATH, markdown],
    ...(ctrf ? [[CTRF_PATH, ctrf] as const] : []),
  ];
  for (const [path, content] of files) {
    if (await writeText(run, path, content).catch(() => false))
      written.push(path);
  }
  return written;
}

/** Whether KT docs exist in the workspace (the agent reads them first). */
export async function hasKtDocs(run: RunInWorkspace): Promise<boolean> {
  try {
    const result = await run(
      "test -f .neodevex/kt/INDEX.md && echo yes || true",
    );
    return (result.stdout ?? "").includes("yes");
  } catch {
    return false;
  }
}

/** Synth datasets present in the workspace (synthetic-data/<run>/manifest.json). */
export async function listSynthRunsInWorkspace(
  run: RunInWorkspace,
): Promise<string[]> {
  try {
    const result = await run("ls -1d synthetic-data/*/ 2>/dev/null | head -20");
    return (result.stdout ?? "")
      .split("\n")
      .map((l) => l.trim().replace(/\/$/, ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}
