import { create } from "zustand";
import {
  createJSONStorage,
  persist,
  type StateStorage,
} from "zustand/middleware";
import type { TestProjectStatus } from "#/constants/test-control";
import type {
  GateRule,
  Severity,
  SuitePlan,
  TestKind,
  TestReport,
} from "#/lib/testing/model";
import { DEFAULT_GATES } from "#/lib/testing/gates";
import { registerCloudSyncedStore } from "#/lib/data-platform/cloud-state-sync";
import {
  persistedStudioCard,
  reloadOnOtherTabWrite,
} from "./studio-persisted-card";
import { safeLocalStorage } from "#/utils/safe-local-storage";
import { keepFinishedWork } from "#/stores/test-studio-merge";

/**
 * Neo Test studio state.
 *
 * One store keyed by project: the stack the agent recorded, the plan
 * (suites), the gates, every run's report, the findings and the log. Runs
 * keep the parsed report (bounded per suite) so the trend survives a reload;
 * raw artifacts stay in the workspace under `.neotest/runs/<id>/`.
 *
 * @spec NT-001 — Project and source
 */

export interface ProjectSource {
  kind: "repository" | "folder";
  /** "owner/name" or an absolute path. */
  name: string;
  branch?: string;
  gitProvider?: string;
}

export interface StackInfo {
  languages: string[];
  frameworks: string[];
  runners: string[];
  /** Existing test commands/directories the agent found. */
  existingSuites: {
    kind: TestKind;
    name: string;
    command?: string;
    path?: string;
  }[];
  /** How the app is started for e2e/api/perf, when known. */
  appStart?: { command: string; url: string; readyPath?: string };
  dataSources: string[];
  ci: string[];
  notes?: string;
  evidence: string[];
  recordedAt: string;
}

export interface ChoiceOption {
  id: string;
  label: string;
  description?: string;
  recommended?: boolean;
  /** Studio-authored options carry i18n keys; `label` is the English fallback. */
  labelKey?: string;
  descriptionKey?: string;
}

export interface ChoiceQuestion {
  id: string;
  title: string;
  prompt?: string;
  /** Who asked: the agent (default) or the studio (failure triage). */
  askedBy?: "agent" | "studio";
  titleKey?: string;
  promptKey?: string;
  /** Interpolation values for the studio's keys. */
  values?: Record<string, string | number>;
  kind: "single" | "multi";
  options: ChoiceOption[];
  allowOther: boolean;
  status: "open" | "answered";
  selected: string[];
  other?: string;
  at: string;
}

export interface LogEntry {
  id: string;
  level: "info" | "warn" | "error" | "success";
  text: string;
  at: string;
}

export interface Finding {
  id: string;
  title: string;
  severity: Severity;
  kind: TestKind;
  description: string;
  file?: string;
  line?: number;
  suite?: string;
  test?: string;
  evidence: string[];
  status: "open" | "fixed" | "wontfix";
  at: string;
}

export interface TestRun {
  id: string;
  startedAt: string;
  finishedAt?: string;
  status: "running" | "done" | "failed" | "timeout";
  suiteIds: string[];
  triggeredBy: TestReport["trigger"];
  report?: TestReport;
  /**
   * Why the run ended early: `stopped` (by the user), `harness_stopped` (the
   * process died, e.g. a server restart), else a start error.
   */
  error?: string;
  /** The agent's `run` call this answers; its receipt names it. */
  actionId?: string;
  /** Live progress while running: suite id -> harness status. */
  progress: Record<string, string>;
}

/** A `prove` that is working right now; kept so a reload can pick it up. */
export interface ActiveProof {
  id: string;
  file: string;
  suiteId: string;
  startedAt: string;
  actionId?: string;
}

export interface TestSummary {
  summary: string;
  artifacts: string[];
  at: string;
}

export interface Schedule {
  automationId: string;
  name: string;
  kind: "cron" | "event";
  description: string;
  createdAt: string;
}

/** What Neo knows about the project's KT docs (see src/lib/testing/kt.ts). */
export interface TestKtState {
  status: "unknown" | "none" | "available" | "generating" | "error";
  /** Where the docs came from when available. */
  from?: "store" | "supabase" | "generated";
  commitSha?: string;
  generatedAt?: string;
  title?: string;
  pages?: {
    id: string;
    title: string;
    path: string;
    importance: "high" | "medium" | "low";
  }[];
  indexPath?: string;
  /** Commit of the docs written into the workspace, when written. */
  exportedCommit: string | null;
  error?: string;
  checkedAt: string;
}

export interface TestProject {
  id: string;
  name: string;
  source: ProjectSource;
  conversationId: string | null;
  status: TestProjectStatus;
  stack: StackInfo | null;
  plan: SuitePlan[];
  gates: GateRule[];
  questions: ChoiceQuestion[];
  runs: TestRun[];
  proof?: ActiveProof | null;
  findings: Finding[];
  log: LogEntry[];
  report: TestSummary | null;
  schedule: Schedule | null;
  kt: TestKtState;
  /** Ids of test_control actions already dispatched (replay protection). */
  handledActionIds: string[];
  createdAt: string;
  updatedAt: string;
}

export const MAX_LOG_ENTRIES = 400;
export const MAX_HANDLED_ACTIONS = 300;
export const MAX_RUNS = 40;
export const MAX_FINDINGS = 200;

interface TestStudioState {
  projects: Record<string, TestProject>;
  activeProjectId: string | null;
}

interface TestStudioActions {
  createProject: (input: {
    id?: string;
    name: string;
    source: ProjectSource;
  }) => TestProject;
  setActiveProject: (id: string | null) => void;
  setConversationId: (projectId: string, conversationId: string | null) => void;
  setStatus: (projectId: string, status: TestProjectStatus) => void;
  removeProject: (projectId: string) => void;
  setStack: (projectId: string, stack: StackInfo) => void;
  /** Merge suites by id (replace: drop the ones not mentioned). */
  upsertSuites: (
    projectId: string,
    suites: SuitePlan[],
    options?: { replace?: boolean },
  ) => void;
  removeSuite: (projectId: string, suiteId: string) => void;
  setGates: (projectId: string, gates: GateRule[]) => void;
  askQuestion: (projectId: string, question: ChoiceQuestion) => void;
  answerQuestion: (
    projectId: string,
    questionId: string,
    selected: string[],
    other?: string,
  ) => ChoiceQuestion | null;
  addRun: (projectId: string, run: TestRun) => void;
  updateRun: (
    projectId: string,
    runId: string,
    patch: Partial<TestRun>,
  ) => TestRun | null;
  setProof: (projectId: string, proof: ActiveProof | null) => void;
  upsertFindings: (projectId: string, findings: Finding[]) => void;
  setFindingStatus: (
    projectId: string,
    findingId: string,
    status: Finding["status"],
  ) => void;
  appendLog: (projectId: string, entry: LogEntry) => void;
  setReport: (projectId: string, report: TestSummary | null) => void;
  setSchedule: (projectId: string, schedule: Schedule | null) => void;
  setKt: (projectId: string, kt: Partial<TestKtState>) => void;
  markActionHandled: (projectId: string, actionId: string) => boolean;
  /** Hands a call back to the next catch-up: it was not answered after all. */
  releaseActionHandled: (projectId: string, actionId: string) => void;
  /** Removes a run that never started and hands its call back. */
  dropUnstartedRun: (
    projectId: string,
    runId: string,
    actionId?: string,
  ) => void;
  reset: () => void;
}

export type TestStudioStore = TestStudioState & TestStudioActions;

const EMPTY_STATE: TestStudioState = { projects: {}, activeProjectId: null };

function now() {
  return new Date().toISOString();
}

function newId(prefix: string) {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}

export function emptyTestProject(input: {
  id?: string;
  name: string;
  source: ProjectSource;
}): TestProject {
  const at = now();
  return {
    id: input.id ?? newId("nt"),
    name: input.name,
    source: input.source,
    conversationId: null,
    status: "intake",
    stack: null,
    plan: [],
    gates: DEFAULT_GATES.map((g) => ({ ...g })),
    questions: [],
    runs: [],
    findings: [],
    log: [],
    report: null,
    schedule: null,
    kt: { status: "unknown", exportedCommit: null, checkedAt: at },
    handledActionIds: [],
    createdAt: at,
    updatedAt: at,
  };
}

/** The latest finished run with a report, if any. */
export function latestReport(
  project: Pick<TestProject, "runs">,
): TestReport | undefined {
  for (let i = project.runs.length - 1; i >= 0; i -= 1) {
    const report = project.runs[i].report;
    if (report) return report;
  }
  return undefined;
}

export const TEST_STUDIO_STORAGE_KEY = "openhands-test-studio";

/**
 * Saves never undo a finished run another tab recorded (see
 * `keepFinishedWork`); when a save had to put one back, this tab reloads the
 * saved copy so it shows it too.
 */
const finishedWorkGuardedStorage: StateStorage = {
  getItem: safeLocalStorage.getItem,
  removeItem: safeLocalStorage.removeItem,
  setItem: (name, value) => {
    const saved = safeLocalStorage.getItem(name);
    const { value: merged, changed } = keepFinishedWork(
      typeof saved === "string" ? saved : null,
      value,
    );
    safeLocalStorage.setItem(name, merged);
    if (changed)
      queueMicrotask(() => {
        void useTestStudioStore.persist?.rehydrate();
      });
  },
};

export const useTestStudioStore = create<TestStudioStore>()(
  persist(
    (set, get) => {
      const patchProject = (
        projectId: string,
        updater: (project: TestProject) => TestProject,
      ) => {
        const project = get().projects[projectId];
        if (!project) return;
        set((state) => ({
          projects: {
            ...state.projects,
            [projectId]: { ...updater(project), updatedAt: now() },
          },
        }));
      };
      return {
        ...EMPTY_STATE,

        createProject: (input) => {
          const project = emptyTestProject(input);
          set((state) => ({
            projects: { ...state.projects, [project.id]: project },
            activeProjectId: project.id,
          }));
          return project;
        },

        setActiveProject: (id) => set({ activeProjectId: id }),

        setConversationId: (projectId, conversationId) =>
          patchProject(projectId, (p) => ({ ...p, conversationId })),

        setStatus: (projectId, status) =>
          patchProject(projectId, (p) => ({ ...p, status })),

        removeProject: (projectId) =>
          set((state) => {
            const projects = { ...state.projects };
            delete projects[projectId];
            return {
              projects,
              activeProjectId:
                state.activeProjectId === projectId
                  ? null
                  : state.activeProjectId,
            };
          }),

        setStack: (projectId, stack) =>
          patchProject(projectId, (p) => ({ ...p, stack })),

        upsertSuites: (projectId, suites, options) =>
          patchProject(projectId, (p) => {
            const byId = new Map(
              options?.replace ? [] : p.plan.map((s) => [s.id, s]),
            );
            for (const suite of suites) {
              const existing = byId.get(suite.id);
              byId.set(suite.id, existing ? { ...existing, ...suite } : suite);
            }
            return { ...p, plan: [...byId.values()] };
          }),

        removeSuite: (projectId, suiteId) =>
          patchProject(projectId, (p) => ({
            ...p,
            plan: p.plan.filter((s) => s.id !== suiteId),
          })),

        setGates: (projectId, gates) =>
          patchProject(projectId, (p) => ({ ...p, gates })),

        askQuestion: (projectId, question) =>
          patchProject(projectId, (p) => ({
            ...p,
            questions: [
              ...p.questions.filter((q) => q.id !== question.id),
              question,
            ],
          })),

        answerQuestion: (projectId, questionId, selected, other) => {
          const project = get().projects[projectId];
          const question = project?.questions.find((q) => q.id === questionId);
          if (!project || !question || question.status === "answered") {
            return null;
          }
          // Another tab may have answered it already: show that answer here
          // and send nothing, so the agent never gets two.
          const saved = persistedStudioCard<ChoiceQuestion>(
            TEST_STUDIO_STORAGE_KEY,
            projectId,
            "questions",
            questionId,
          );
          if (saved?.status === "answered") {
            patchProject(projectId, (p) => ({
              ...p,
              questions: p.questions.map((q) =>
                q.id === questionId ? { ...q, ...saved } : q,
              ),
            }));
            return null;
          }
          const answered: ChoiceQuestion = {
            ...question,
            status: "answered",
            selected,
            other,
          };
          patchProject(projectId, (p) => ({
            ...p,
            questions: p.questions.map((q) =>
              q.id === questionId ? answered : q,
            ),
          }));
          return answered;
        },

        addRun: (projectId, run) =>
          patchProject(projectId, (p) => ({
            ...p,
            runs: [...p.runs, run].slice(-MAX_RUNS),
          })),

        updateRun: (projectId, runId, patch) => {
          const project = get().projects[projectId];
          const run = project?.runs.find((r) => r.id === runId);
          if (!project || !run) return null;
          const updated: TestRun = { ...run, ...patch };
          patchProject(projectId, (p) => ({
            ...p,
            runs: p.runs.map((r) => (r.id === runId ? updated : r)),
          }));
          return updated;
        },

        setProof: (projectId, proof) =>
          patchProject(projectId, (p) => ({ ...p, proof })),

        upsertFindings: (projectId, findings) =>
          patchProject(projectId, (p) => {
            const byId = new Map(p.findings.map((f) => [f.id, f]));
            for (const f of findings)
              byId.set(f.id, { ...byId.get(f.id), ...f });
            return { ...p, findings: [...byId.values()].slice(-MAX_FINDINGS) };
          }),

        setFindingStatus: (projectId, findingId, status) =>
          patchProject(projectId, (p) => ({
            ...p,
            findings: p.findings.map((f) =>
              f.id === findingId ? { ...f, status } : f,
            ),
          })),

        appendLog: (projectId, entry) =>
          patchProject(projectId, (p) => ({
            ...p,
            log: [...p.log, entry].slice(-MAX_LOG_ENTRIES),
          })),

        setReport: (projectId, report) =>
          patchProject(projectId, (p) => ({
            ...p,
            report,
            status: report ? "done" : p.status,
          })),

        setKt: (projectId, kt) =>
          patchProject(projectId, (p) => ({
            ...p,
            kt: { ...p.kt, ...kt, checkedAt: now() },
          })),

        setSchedule: (projectId, schedule) =>
          patchProject(projectId, (p) => ({ ...p, schedule })),

        markActionHandled: (projectId, actionId) => {
          const project = get().projects[projectId];
          if (!project) return false;
          const handled = project.handledActionIds ?? [];
          if (handled.includes(actionId)) return false;
          patchProject(projectId, (p) => ({
            ...p,
            handledActionIds: [...(p.handledActionIds ?? []), actionId].slice(
              -MAX_HANDLED_ACTIONS,
            ),
          }));
          return true;
        },

        releaseActionHandled: (projectId, actionId) =>
          patchProject(projectId, (p) => ({
            ...p,
            handledActionIds: (p.handledActionIds ?? []).filter(
              (id) => id !== actionId,
            ),
          })),

        dropUnstartedRun: (projectId, runId, actionId) =>
          patchProject(projectId, (p) => ({
            ...p,
            status: p.status === "running" ? "ready" : p.status,
            runs: p.runs.filter((r) => r.id !== runId),
            handledActionIds: actionId
              ? (p.handledActionIds ?? []).filter((id) => id !== actionId)
              : p.handledActionIds,
          })),

        reset: () => set({ ...EMPTY_STATE }),
      };
    },
    {
      name: TEST_STUDIO_STORAGE_KEY,
      version: 2,
      storage: createJSONStorage(() => finishedWorkGuardedStorage),
      // v2: `kt` on every project.
      migrate: (persisted, version) => {
        const state = persisted as TestStudioState;
        if (version < 2 && state?.projects) {
          for (const project of Object.values(state.projects)) {
            project.kt ??= {
              status: "unknown",
              exportedCommit: null,
              checkedAt: project.updatedAt,
            };
          }
        }
        return state;
      },
    },
  ),
);

export { newId as newTestId };

// A merged cloud copy (another browser, localhost or production) replaces
// the in-memory state.
registerCloudSyncedStore(TEST_STUDIO_STORAGE_KEY, useTestStudioStore);
reloadOnOtherTabWrite(TEST_STUDIO_STORAGE_KEY, useTestStudioStore);
