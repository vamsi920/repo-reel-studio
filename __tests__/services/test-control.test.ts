import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMMAND_SHAPES,
  RECEIPT_NEXT_STEP,
  TRIAGE_QUESTION_PREFIX,
  completionBlockers,
  executeRun,
  handleTestControlAction,
  openFailureTriage,
  syncProjectKt,
  replayMissedTestCommands,
  resumeTestJobs,
  shouldAutoContinue,
  shouldContinueMidPlan,
  stopActiveRun,
  withNextStep,
  workIsLeft,
} from "#/services/test-control";
import { TEST_RESULT_PREFIX } from "#/constants/test-control";
import { dispatchAfterMissedCalls } from "#/services/studio-live-dispatch";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { isTestReceiptEvent } from "#/utils/test-receipt";
import { useTestStudioStore } from "#/stores/test-studio-store";
import { useSynthStudioStore } from "#/stores/synth-studio-store";
import type { TestControlAction } from "#/types/agent-server/core";
import type { RunInWorkspace } from "#/lib/modernization/replay-harness";

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({
    default: {
      sendMessage: vi.fn().mockResolvedValue(undefined),
      resolveConversationWorkingDir: vi.fn().mockResolvedValue("/work/shop"),
    },
  }),
);
vi.mock("#/lib/knowledge/persisted-knowledge", () => ({
  loadPersistedKnowledge: vi.fn().mockResolvedValue({ status: "not-found" }),
}));
vi.mock("#/lib/knowledge/kt-workspace-export", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#/lib/knowledge/kt-workspace-export")
    >();
  return {
    ...actual,
    readWorkspaceKtCommit: vi.fn().mockResolvedValue(null),
    exportKtToWorkspace: vi.fn().mockResolvedValue({ ok: true }),
  };
});
import { useKnowledgeStore } from "#/stores/knowledge-store";

const CONVERSATION = "conv-test";

function action(
  command: string,
  payload?: Record<string, unknown>,
): TestControlAction {
  return {
    kind: "ClientAction_test_control",
    command,
    payload: payload ?? null,
  } as unknown as TestControlAction;
}

function parseReceipt(message: string): Record<string, unknown> {
  expect(message.startsWith(TEST_RESULT_PREFIX)).toBe(true);
  return JSON.parse(message.slice(TEST_RESULT_PREFIX.length));
}

const GREEN = `<testsuites><testsuite name="s"><testcase name="ok" classname="s"/></testsuite></testsuites>`;
const JUNIT = `<testsuites><testsuite name="s"><testcase name="a" classname="s"/><testcase name="b" classname="s"><failure message="nope">nope</failure></testcase></testsuite></testsuites>`;

/**
 * A fake workspace: a Node project on disk, a harness that "runs" the
 * moment it is started (status.json appears finished), writes recorded.
 */
interface FakeOptions {
  junit?: string;
  startFails?: boolean;
  /** Artifact text per suite id, format auto-detected. */
  results?: Record<string, string>;
  treeHash?: string;
  /** Suites the harness never got to: the run then never finishes. */
  unfinished?: Record<string, "pending" | "running">;
  /** Seconds since the harness last gave a sign of life (default: just now). */
  silentFor?: number;
  /** Killed or not, per mutant of the next proof. */
  mutants?: boolean[];
}

/** Options are read when a command runs, so a test can change them later. */
function fakeWorkspace(options: FakeOptions = {}) {
  const written: string[] = [];
  const commands: string[] = [];
  let started: { runId: string; suites: string[] } | null = null;
  const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
  const run: RunInWorkspace = async (command) => {
    commands.push(command);
    if (command.startsWith("find ."))
      return { exit_code: 0, stdout: "./package.json\n./vitest.config.ts\n" };
    if (command.startsWith("test -f .neodevex/kt/INDEX.md"))
      return { exit_code: 0, stdout: "yes\n" };
    if (command.startsWith("ls -1d synthetic-data"))
      return { exit_code: 0, stdout: "synthetic-data/run_1/\n" };
    const read = command.match(
      /^test -f '([^']+)' && head -c \d+ '[^']+' \| base64/,
    );
    if (read) {
      const path = read[1];
      if (path === "package.json")
        return {
          exit_code: 0,
          stdout: b64(JSON.stringify({ devDependencies: { vitest: "1" } })),
        };
      if (path.endsWith("status.json") && started) {
        const status = {
          version: 1,
          runId: started.runId,
          startedAt: "2026-10-30T10:00:00Z",
          finishedAt: options.unfinished ? undefined : "2026-10-30T10:01:00Z",
          commit: "abc123",
          treeHash: options.treeHash,
          suites: started.suites.map((id) =>
            options.unfinished?.[id]
              ? { id, status: options.unfinished[id], artifacts: [] }
              : {
                  id,
                  status: "passed",
                  exitCode: 0,
                  durationMs: 1200,
                  stdoutTail: `${id} output`,
                  artifacts: [
                    {
                      path: `.neotest/runs/${started!.runId}/artifacts/${id}/junit.xml`,
                      format: options.results?.[id] ? "auto" : "junit",
                      bytes: 10,
                    },
                  ],
                },
          ),
        };
        return { exit_code: 0, stdout: b64(JSON.stringify(status)) };
      }
      if (path.endsWith("mutation.json") && started) {
        return {
          exit_code: 0,
          stdout: b64(
            JSON.stringify({
              version: 1,
              runId: started.runId,
              suiteId: "unit",
              file: "src/a.ts",
              startedAt: "a",
              finishedAt: "b",
              mutants: options.mutants?.map((killed, i) => ({
                file: "src/a.ts",
                line: i + 1,
                from: "<",
                to: ">=",
                killed,
              })) ?? [
                {
                  file: "src/a.ts",
                  line: 2,
                  from: "<",
                  to: ">=",
                  killed: true,
                },
                {
                  file: "src/a.ts",
                  line: 5,
                  from: "&&",
                  to: "||",
                  killed: false,
                },
              ],
            }),
          ),
        };
      }
      if (path.endsWith("junit.xml")) {
        const suiteId = path.split("/").at(-2)!;
        return {
          exit_code: 0,
          stdout: b64(options.results?.[suiteId] ?? options.junit ?? JUNIT),
        };
      }
      return { exit_code: 0, stdout: "" };
    }
    if (command.includes("nohup node .neotest/run.mjs")) {
      if (options.startFails)
        return { exit_code: 1, stdout: "", stderr: "node: not found" };
      const runId = command.match(/--run (\S+)/)![1];
      const suites = command.match(/--suites (\S+)/)?.[1].split(",") ?? [
        "unit",
        "api",
      ];
      started = {
        runId,
        suites: command.includes("--mutate") ? ["unit"] : suites,
      };
      return { exit_code: 0, stdout: "started" };
    }
    if (command.includes("/heartbeat") && command.includes("date +%s"))
      return { exit_code: 0, stdout: `${options.silentFor ?? 0}\n` };
    if (command.includes("kill -TERM"))
      return { exit_code: 0, stdout: "stopped\n" };
    const write = command.match(/base64 -d >>? '?([^' ]+)'?$/);
    if (write) {
      if (!written.includes(write[1])) written.push(write[1]);
      return { exit_code: 0, stdout: "" };
    }
    return { exit_code: 0, stdout: "" };
  };
  return { run, written, commands };
}

const POLL = { intervalMs: 0, sleep: async () => {}, timeoutMs: 10_000 };

async function dispatch(
  command: string,
  payload?: Record<string, unknown>,
  runInWorkspace?: RunInWorkspace,
) {
  const postResult = vi.fn();
  await handleTestControlAction(action(command, payload), {
    postResult,
    conversationId: CONVERSATION,
    runInWorkspace,
    now: () => Date.parse("2026-10-30T10:00:00Z"),
    poll: POLL,
  });
  return postResult.mock.calls.map((c) => parseReceipt(c[0] as string));
}

function seedProject() {
  const store = useTestStudioStore.getState();
  store.reset();
  const project = store.createProject({
    name: "shop",
    source: { kind: "folder", name: "/work/shop" },
  });
  store.setConversationId(project.id, CONVERSATION);
  return project.id;
}

const STACK = {
  languages: ["javascript/typescript"],
  runners: ["vitest"],
  app_start: { command: "npm start", url: "http://localhost:3000" },
  existing_suites: [
    { kind: "unit", name: "vitest", command: "npx vitest run" },
  ],
  evidence: ["package.json", "vitest.config.ts"],
};

const PLAN = {
  suites: [
    {
      id: "unit",
      kind: "unit",
      name: "Vitest",
      command:
        "npx vitest run --reporter=junit --outputFile=.neotest/results/junit.xml",
      results: [{ path: ".neotest/results/junit.xml", format: "junit" }],
      origin: "existing",
    },
    {
      id: "api",
      kind: "api",
      name: "API",
      command: "node api.test.mjs",
      results: [{ path: ".neotest/results/api-junit.xml" }],
    },
    {
      kind: "accessibility",
      name: "axe",
      not_applicable: "CLI tool, no pages",
    },
  ],
};

describe("test_control dispatcher", () => {
  let projectId: string;
  beforeEach(() => {
    projectId = seedProject();
    useSynthStudioStore.getState().reset();
  });

  it("rejects unknown commands and conversations without a project", async () => {
    expect((await dispatch("nope"))[0]).toEqual(
      expect.objectContaining({
        status: "rejected",
        reason: "unknown_command",
      }),
    );
    useTestStudioStore.getState().reset();
    expect((await dispatch("describe"))[0]).toEqual(
      expect.objectContaining({ status: "rejected", reason: "no_project" }),
    );
  });

  it("describe reports stack hints, KT docs, Synth datasets, shapes and blockers", async () => {
    const synth = useSynthStudioStore.getState();
    const sp = synth.createProject({
      name: "shop",
      source: { kind: "folder", name: "/work/shop" },
    });
    synth.addRun(sp.id, {
      id: "run_1",
      scenarioId: "realistic",
      scenarioName: "Realistic",
      seed: 1,
      modelHash: "h",
      formats: ["json"],
      startedAt: "a",
      finishedAt: "b",
      rowsTotal: 500,
      rowsPerEntity: {},
      edgeRowsPerEntity: {},
      validation: { ok: true, checksTotal: 1, checksPassed: 1, failed: [] },
      warnings: [],
      workspaceDir: "synthetic-data/run_1",
      writtenFiles: [],
      preview: {},
      triggeredBy: "agent",
    });
    const { run } = fakeWorkspace();
    const [receipt] = await dispatch("describe", {}, run);
    expect(receipt.status).toBe("ok");
    expect(receipt.resumed).toBe(false);
    const hints = receipt.stack_hints as {
      runners: string[];
      suggested_suites: unknown[];
    };
    expect(hints.runners).toContain("vitest");
    expect(hints.suggested_suites.length).toBeGreaterThan(0);
    expect(
      (receipt.kt_docs as { present_in_workspace: boolean })
        .present_in_workspace,
    ).toBe(true);
    const synthData = receipt.synth_data as {
      datasets: { dir: string; rows: number }[];
      workspace_dirs: string[];
    };
    expect(synthData.datasets[0]).toEqual(
      expect.objectContaining({ dir: "synthetic-data/run_1", rows: 500 }),
    );
    expect(synthData.workspace_dirs).toEqual(["synthetic-data/run_1"]);
    expect(receipt.completion_blockers).toEqual([
      "no_stack",
      "no_plan",
      "no_run",
    ]);
    expect(receipt.commands).toEqual(COMMAND_SHAPES);
  });

  it("refuses set_plan before record_stack, and record_stack without evidence or with a secret", async () => {
    expect((await dispatch("set_plan", PLAN))[0]).toEqual(
      expect.objectContaining({ status: "rejected", reason: "stack_required" }),
    );
    expect(
      (await dispatch("record_stack", { ...STACK, evidence: [] }))[0].reason,
    ).toBe("missing_evidence");
    expect(
      (
        await dispatch("record_stack", {
          ...STACK,
          notes: "DATABASE_URL=postgres://user:hunter2secret@db/x",
        })
      )[0].reason,
    ).toBe("secret_detected");
    // A throwaway login on this machine is what test commands run with.
    const [ok] = await dispatch("record_stack", {
      ...STACK,
      notes:
        "DATABASE_URL=postgres://postgres:postgres@localhost:5432/shop npm test",
    });
    expect(ok.status).toBe("ok");
    expect(
      useTestStudioStore.getState().projects[projectId].stack?.appStart?.url,
    ).toBe("http://localhost:3000");
    expect(useTestStudioStore.getState().projects[projectId].status).toBe(
      "planning",
    );
  });

  it("set_plan validates suites, keeps not-applicable kinds with a reason, and warns about missing result files", async () => {
    await dispatch("record_stack", STACK);
    const [receipt] = await dispatch("set_plan", {
      suites: [
        ...PLAN.suites,
        { kind: "e2e", name: "no command" },
        { kind: "bogus", name: "x", command: "y" },
        // Would silently replace the unit suite above.
        { id: "Unit", kind: "unit", name: "other", command: "npm run other" },
      ],
    });
    expect(receipt.status).toBe("ok");
    expect((receipt.rejected as string[]).length).toBe(3);
    const plan = useTestStudioStore.getState().projects[projectId].plan;
    expect(plan.map((s) => s.id)).toEqual(["unit", "api", "accessibility-axe"]);
    expect(plan[2].notApplicable).toBe("CLI tool, no pages");
    expect(plan[1].results[0].format).toBe("auto");
    expect(receipt.kinds_without_suite).not.toContain("unit");
    // The same number as the workbench's Suites tile.
    expect(
      useTestStudioStore.getState().projects[projectId].log.at(-1)?.text,
    ).toBe("Plan: 2 suites added, 1 not applicable");
    await dispatch("set_plan", { suites: [PLAN.suites[0]], replace: true });
    expect(
      useTestStudioStore.getState().projects[projectId].log.at(-1)?.text,
    ).toBe("Plan: 1 suite set");
    expect(useTestStudioStore.getState().projects[projectId].status).toBe(
      "ready",
    );
  });

  it("refuses to wave away security, and HTTP kinds once an app start is recorded", async () => {
    await dispatch("record_stack", STACK);
    const [receipt] = await dispatch("set_plan", {
      suites: [
        ...PLAN.suites,
        { kind: "security", name: "audit", not_applicable: "no deps" },
        { kind: "performance", name: "load", not_applicable: "not needed" },
        { kind: "contract", name: "pact", not_applicable: "no consumers" },
      ],
    });
    const rejected = receipt.rejected as string[];
    expect(
      rejected.some((r) => r.includes("security is always applicable")),
    ).toBe(true);
    expect(rejected.some((r) => r.includes("performance is applicable"))).toBe(
      true,
    );
    const plan = useTestStudioStore.getState().projects[projectId].plan;
    expect(plan.some((s) => s.kind === "contract" && s.notApplicable)).toBe(
      true,
    );
    expect(plan.some((s) => s.kind === "security")).toBe(false);
  });

  it("set_gates merges valid rules by id and reports rejected ones", async () => {
    const [receipt] = await dispatch("set_gates", {
      gates: [
        { id: "p95-budget", metric: "p95_ms", threshold: 300 },
        { metric: "nope", threshold: 1 },
      ],
    });
    expect(receipt.status).toBe("ok");
    expect(receipt.rejected).toHaveLength(1);
    const gates = useTestStudioStore.getState().projects[projectId].gates;
    expect(gates.find((g) => g.id === "p95-budget")?.threshold).toBe(300);
    expect(gates.length).toBe(11);
  });

  it("ask_choice opens a card and answers pending_user; a repeated question returns the saved answer", async () => {
    const question = {
      question_id: "flows",
      title: "Which flows matter most?",
      kind: "multi",
      options: [
        { id: "checkout", label: "Checkout", recommended: true },
        { id: "login", label: "Login" },
      ],
    };
    expect((await dispatch("ask_choice", question))[0]).toEqual(
      expect.objectContaining({ status: "pending_user", question_id: "flows" }),
    );
    expect(
      useTestStudioStore.getState().projects[projectId].questions[0].status,
    ).toBe("open");
    useTestStudioStore
      .getState()
      .answerQuestion(projectId, "flows", ["checkout"]);
    expect((await dispatch("ask_choice", question))[0]).toEqual(
      expect.objectContaining({ status: "answered", selected: ["checkout"] }),
    );
    expect((await dispatch("ask_choice", { title: "no id" }))[0].reason).toBe(
      "invalid_question",
    );
  });

  it("run is refused without a plan or runtime, then executes the harness, parses artifacts and files the report", async () => {
    await dispatch("record_stack", STACK);
    expect((await dispatch("run", {}))[0].reason).toBe("no_runtime");
    const { run, written } = fakeWorkspace();
    expect((await dispatch("run", {}, run))[0].reason).toBe("no_plan");
    await dispatch("set_plan", PLAN);
    expect((await dispatch("run", { suite_ids: ["ghost"] }, run))[0]).toEqual(
      expect.objectContaining({ reason: "unknown_suites", detail: "ghost" }),
    );

    const [receipt] = await dispatch("run", {}, run);
    expect(receipt.status).toBe("ok");
    expect(receipt.verdict).toBe("failed");
    expect(receipt.tests).toEqual({
      total: 4,
      passed: 2,
      failed: 2,
      skipped: 0,
      error: 0,
      flaky: 0,
    });
    expect((receipt.failures as unknown[]).length).toBe(2);
    expect(receipt.report_md).toBe(".neotest/REPORT.md");
    expect(written).toEqual(
      expect.arrayContaining([
        ".neotest/run.mjs",
        ".neotest/plan.json",
        ".neotest/REPORT.md",
        ".neotest/latest.json",
      ]),
    );
    const project = useTestStudioStore.getState().projects[projectId];
    expect(project.runs).toHaveLength(1);
    expect(project.runs[0].status).toBe("done");
    expect(project.runs[0].report?.suites.map((s) => s.status)).toEqual([
      "failed",
      "failed",
    ]);
    expect(project.status).toBe("reporting");
    expect(project.log.some((l) => l.text.includes("FAILED"))).toBe(true);
  });

  it("run reports start failures with guidance and does not leave the run hanging", async () => {
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
    const { run } = fakeWorkspace({ startFails: true });
    const [receipt] = await dispatch("run", {}, run);
    expect(receipt).toEqual(
      expect.objectContaining({ status: "rejected", reason: "start_failed" }),
    );
    const project = useTestStudioStore.getState().projects[projectId];
    expect(project.runs[0].status).toBe("failed");
    expect(project.status).toBe("ready");
  });

  it("prove runs the mutation mode and attaches the score to the latest report", async () => {
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
    const { run } = fakeWorkspace({
      junit: `<testsuites><testsuite name="s"><testcase name="a" classname="s"/></testsuite></testsuites>`,
    });
    await dispatch("run", { suite_ids: ["unit"] }, run);
    expect((await dispatch("prove", { file: "src/a.ts" }, run))[0].reason).toBe(
      "missing_fields",
    );
    expect(
      (
        await dispatch(
          "prove",
          { file: "../etc/passwd", suite_id: "unit" },
          run,
        )
      )[0].reason,
    ).toBe("bad_file");
    const [receipt] = await dispatch(
      "prove",
      { file: "src/a.ts", suite_id: "unit" },
      run,
    );
    expect(receipt).toEqual(
      expect.objectContaining({ status: "ok", killed: 1, total: 2 }),
    );
    expect(receipt.survivors).toEqual([{ line: 5, mutator: "&& → ||" }]);
    const report =
      useTestStudioStore.getState().projects[projectId].runs[0].report!;
    expect(report.mutation?.score).toBe(50);
    expect(
      report.gates.results.find((g) => g.rule.id === "mutation")?.verdict,
    ).toBe("warned");
    // A later run on the same commit keeps the proof.
    await dispatch("run", { suite_ids: ["unit"] }, run);
    const later =
      useTestStudioStore.getState().projects[projectId].runs[1].report!;
    expect(later.mutation?.score).toBe(50);
  });

  it("record_finding requires evidence and rejects secrets", async () => {
    expect(
      (
        await dispatch("record_finding", {
          findings: [
            { title: "x", severity: "high", kind: "unit", description: "d" },
          ],
        })
      )[0].reason,
    ).toBe("no_valid_findings");
    const [ok] = await dispatch("record_finding", {
      findings: [
        {
          title: "Discount can go negative",
          severity: "high",
          kind: "unit",
          description: "applyDiscount accepts -1",
          file: "src/cart.ts",
          line: 42,
          evidence: ["tests/cart.test.ts::rejects negative"],
        },
      ],
    });
    expect(ok.status).toBe("ok");
    expect(
      useTestStudioStore.getState().projects[projectId].findings[0],
    ).toEqual(expect.objectContaining({ severity: "high", status: "open" }));
  });

  it("record_finding accepts other spellings of severity and takes an unclear kind from the suite", async () => {
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
    const finding = (over: Record<string, unknown>) => ({
      description: "d",
      evidence: ["tests/cart.test.ts"],
      ...over,
    });
    const [receipt] = await dispatch("record_finding", {
      findings: [
        finding({ title: "a", severity: "High", kind: "Unit" }),
        finding({ title: "b", severity: "major", kind: "bug", suite: "api" }),
        finding({ title: "c", severity: "moderate", suite: "Vitest" }),
        finding({
          title: "d",
          severity: "MINOR",
          kind: "functional",
          suite: "API",
        }),
      ],
    });
    expect(receipt.status).toBe("ok");
    expect(receipt.rejected).toBeUndefined();
    expect(
      useTestStudioStore
        .getState()
        .projects[projectId].findings.map((f) => [f.title, f.severity, f.kind]),
    ).toEqual([
      ["a", "high", "unit"],
      ["b", "high", "api"],
      ["c", "medium", "unit"],
      ["d", "low", "api"],
    ]);
  });

  it("record_finding names the field that is missing or invalid, and never guesses a severity", async () => {
    const [receipt] = await dispatch("record_finding", {
      findings: [
        {
          title: "a",
          severity: "spicy",
          kind: "unit",
          description: "d",
          evidence: ["x"],
        },
        { title: "b", severity: "high", kind: "bug", evidence: ["x"] },
      ],
    });
    expect(receipt.reason).toBe("no_valid_findings");
    const [severity, kind] = receipt.rejected as string[];
    expect(severity).toContain('severity "spicy"');
    expect(severity).toContain("critical, high, medium, low, info");
    expect(severity).not.toContain("description");
    expect(kind).toContain('kind "bug"');
    expect(kind).toContain("accessibility");
    expect(kind).toContain("description is missing");
    expect(kind).not.toContain("severity");
  });

  it("refuses a suite whose command is a studio command, and never runs one saved earlier", async () => {
    await dispatch("record_stack", STACK);
    const [receipt] = await dispatch("set_plan", {
      suites: [
        PLAN.suites[0],
        {
          id: "mut",
          kind: "mutation",
          name: "Mutants",
          command: "cd . && test_control prove --file src/a.ts --suite unit",
        },
      ],
    });
    expect((receipt.rejected as string[])[0]).toContain("prove command");
    const store = useTestStudioStore.getState();
    expect(store.projects[projectId].plan.map((s) => s.id)).toEqual(["unit"]);

    // A plan saved before this check still holds one.
    store.upsertSuites(projectId, [
      {
        id: "mut",
        kind: "mutation",
        name: "Mutants",
        command: "test_control prove src/a.ts",
        results: [],
        origin: "agent",
      },
    ]);
    const { run, commands } = fakeWorkspace();
    await dispatch("run", {}, run);
    const project = useTestStudioStore.getState().projects[projectId];
    expect(project.runs[0].suiteIds).toEqual(["unit"]);
    const planWrites = commands
      .filter((c) => c.includes(".neotest/plan.json"))
      .map((c) => c.match(/[A-Za-z0-9+/=]{40,}/)?.[0] ?? "")
      .map((b) => Buffer.from(b, "base64").toString("utf8"));
    expect(planWrites.join("")).toContain("npx vitest run");
    expect(planWrites.join("")).not.toContain("test_control");
    expect(completionBlockers(project).join()).not.toContain(
      "suites_never_run",
    );
  });

  it("complete is refused until every applicable suite ran and no card is open", async () => {
    expect((await dispatch("complete", { summary: "done" }))[0]).toEqual(
      expect.objectContaining({
        reason: "not_complete",
        blockers: ["no_stack", "no_plan", "no_run"],
      }),
    );
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
    const { run } = fakeWorkspace();
    await dispatch("run", { suite_ids: ["unit"] }, run);
    const blockers = completionBlockers(
      useTestStudioStore.getState().projects[projectId],
    );
    expect(blockers).toEqual([
      "suites_never_run:api",
      "no_mutation_proof",
      "open_questions",
    ]);
    // The failing run opened a triage card; answer it as the user would.
    const answerTriage = () => {
      const open = useTestStudioStore
        .getState()
        .projects[
          projectId
        ].questions.find((q) => q.status === "open" && q.id.startsWith("triage-"));
      if (open)
        useTestStudioStore
          .getState()
          .answerQuestion(projectId, open.id, ["findings_only"]);
    };
    answerTriage();
    await dispatch("run", { suite_ids: ["api"] }, run);
    answerTriage();
    expect(
      (await dispatch("complete", { summary: "done" }))[0].blockers,
    ).toEqual(["no_mutation_proof"]);
    await dispatch("prove", { file: "src/a.ts", suite_id: "unit" }, run);
    await dispatch("ask_choice", {
      question_id: "q",
      title: "t",
      options: [{ id: "a", label: "A" }],
    });
    expect(
      (await dispatch("complete", { summary: "done" }))[0].blockers,
    ).toEqual(["open_questions"]);
    useTestStudioStore.getState().answerQuestion(projectId, "q", ["a"]);
    expect((await dispatch("complete", {}))[0].reason).toBe("missing_summary");
    const [done] = await dispatch("complete", {
      summary: "Unit and API suites run; two failures recorded as findings.",
    });
    expect(done).toEqual(
      expect.objectContaining({
        status: "ok",
        verdict: "failed",
        report_md: ".neotest/REPORT.md",
      }),
    );
    expect(useTestStudioStore.getState().projects[projectId].status).toBe(
      "done",
    );
  });

  it("log appends to the live log without a receipt; actions are dispatched once per id", async () => {
    expect(
      await dispatch("log", { text: "reading routes", level: "info" }),
    ).toEqual([]);
    expect(useTestStudioStore.getState().projects[projectId].log[0].text).toBe(
      "reading routes",
    );
    const postResult = vi.fn();
    const ctx = { postResult, conversationId: CONVERSATION, actionId: "evt-1" };
    await handleTestControlAction(action("describe"), ctx);
    await handleTestControlAction(action("describe"), ctx);
    expect(postResult).toHaveBeenCalledTimes(1);
  });
});

describe("receipts and nudges", () => {
  beforeEach(() => {
    seedProject();
  });

  it("adds the next-step hint to receipts once and hides receipts from the transcript", () => {
    const once = withNextStep(`${TEST_RESULT_PREFIX}{"status":"ok"}`);
    expect(JSON.parse(once.slice(TEST_RESULT_PREFIX.length)).next).toBe(
      RECEIPT_NEXT_STEP,
    );
    expect(withNextStep(once)).toBe(once);
    expect(withNextStep("plain text")).toBe("plain text");
    const event = {
      kind: "MessageEvent",
      id: "m1",
      timestamp: "t",
      source: "user",
      llm_message: {
        role: "user",
        content: [{ type: "text", text: `${TEST_RESULT_PREFIX}{}` }],
      },
    } as never;
    expect(isTestReceiptEvent(event)).toBe(true);
  });

  it("nudges once after an answered card and once per idle period mid-plan, never with a card open", () => {
    const project = Object.values(useTestStudioStore.getState().projects)[0];
    const base = {
      agentIdle: true,
      lastReceiptAt: 1000,
      nudgedForReceiptAt: null,
      now: 2000,
      project,
    };
    expect(shouldAutoContinue(base)).toBe(true);
    expect(shouldAutoContinue({ ...base, nudgedForReceiptAt: 1000 })).toBe(
      false,
    );
    expect(shouldAutoContinue({ ...base, now: 1000 + 200_000 })).toBe(false);
    const mid = {
      agentIdle: true,
      idleAt: 5,
      nudgedForIdleAt: null,
      nudgesWithoutProgress: 0,
      lastAgentText: "Now I will write the plan.",
      project,
    };
    expect(shouldContinueMidPlan(mid)).toBe(true);
    expect(
      shouldContinueMidPlan({
        ...mid,
        lastAgentText: "The plan is set. Say go and I will run it.",
      }),
    ).toBe(false);
    // The user's answer was acted on and the agent handed the turn back.
    expect(shouldAutoContinue({ ...base, handedBack: true })).toBe(false);
    expect(
      shouldContinueMidPlan({
        ...mid,
        lastAgentText: "Which flows matter most?",
      }),
    ).toBe(false);
    expect(shouldContinueMidPlan({ ...mid, nudgesWithoutProgress: 3 })).toBe(
      false,
    );
    expect(
      shouldContinueMidPlan({
        ...mid,
        project: {
          ...project,
          questions: [
            {
              id: "q",
              title: "t",
              kind: "single",
              options: [],
              allowOther: false,
              status: "open",
              selected: [],
              at: "t",
            },
          ],
        },
      }),
    ).toBe(false);
  });

  // @spec BF-560 — a page frozen or closed for more than ten minutes.
  it("replay applies an unanswered call over ten minutes old and records its receipt without starting the agent", async () => {
    const send = vi.mocked(AgentServerConversationService.sendMessage);
    send.mockClear();
    const projectId = Object.keys(useTestStudioStore.getState().projects)[0];
    const postResult = vi.fn();
    const replayed = await replayMissedTestCommands(
      [
        {
          kind: "MessageEvent",
          id: "r0",
          source: "user",
          llm_message: {
            role: "user",
            content: [
              {
                type: "text",
                text: `${TEST_RESULT_PREFIX}${JSON.stringify({ status: "ok", action_id: "z0" })}`,
              },
            ],
          },
        },
        {
          kind: "ActionEvent",
          id: "late1",
          timestamp: new Date(Date.now() - 30 * 60_000).toISOString(),
          source: "agent",
          tool_name: "test_control",
          tool_call_id: "late1",
          action: action("record_stack", STACK),
        },
      ] as never[],
      { postResult, conversationId: CONVERSATION },
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalled());

    expect(replayed).toEqual(["late1"]);
    expect(postResult).not.toHaveBeenCalled();
    expect(send.mock.calls.every((c) => c[3]?.run === false)).toBe(true);
    expect(
      useTestStudioStore.getState().projects[projectId].stack,
    ).not.toBeNull();
  });

  it("replays missed commands except run/prove, which are answered with studio_was_away", async () => {
    const projectId = Object.keys(useTestStudioStore.getState().projects)[0];
    const postResult = vi.fn();
    const events = [
      {
        kind: "ActionEvent",
        id: "e1",
        timestamp: "t",
        source: "agent",
        tool_name: "test_control",
        tool_call_id: "c1",
        action: action("record_stack", STACK),
      },
      {
        kind: "ActionEvent",
        id: "e2",
        timestamp: "t",
        source: "agent",
        tool_name: "test_control",
        tool_call_id: "c2",
        action: action("run", {}),
      },
      {
        kind: "ActionEvent",
        id: "e3",
        timestamp: "t",
        source: "agent",
        tool_name: "test_control",
        tool_call_id: "c3",
        action: action("log", { text: "x" }),
      },
    ] as never[];
    const replayed = await replayMissedTestCommands(events, {
      postResult,
      conversationId: CONVERSATION,
    });
    expect(replayed).toEqual(["e1", "e2"]);
    expect(
      useTestStudioStore.getState().projects[projectId].stack,
    ).not.toBeNull();
    const receipts = postResult.mock.calls.map((c) =>
      parseReceipt(c[0] as string),
    );
    expect(receipts.find((r) => r.reason === "studio_was_away")).toBeTruthy();
    expect(
      useTestStudioStore.getState().projects[projectId].handledActionIds,
    ).toEqual(["e1", "e2", "e3"]);
    expect(
      await replayMissedTestCommands(events, {
        postResult,
        conversationId: CONVERSATION,
      }),
    ).toEqual([]);
  });
});

describe("executeRun from the workbench", () => {
  it("records a user-triggered run", async () => {
    const projectId = seedProject();
    const store = useTestStudioStore.getState();
    store.upsertSuites(projectId, [
      {
        id: "unit",
        kind: "unit",
        name: "Unit",
        command: "npm test",
        results: [{ path: "j.xml", format: "junit" }],
        origin: "existing",
      },
    ]);
    const { run } = fakeWorkspace();
    const outcome = await executeRun(projectId, {
      triggeredBy: "user",
      runInWorkspace: run,
      poll: POLL,
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.report.trigger).toBe("user");
      expect(outcome.report.commit).toBe("abc123");
    }
    expect(
      (await executeRun(projectId, { triggeredBy: "user", poll: POLL })).ok,
    ).toBe(false);
  });
});

describe("live log of a run", () => {
  it("logs each suite once, when it finishes", async () => {
    const projectId = seedProject();
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
    const options: FakeOptions = {};
    const { run } = fakeWorkspace(options);
    // What status.json says each time the studio polls it.
    const polls: FakeOptions["unfinished"][] = [
      { unit: "running", api: "pending" },
      { api: "pending" },
      { api: "running" },
      undefined,
    ];
    const polled: RunInWorkspace = (command) => {
      if (command.includes("status.json")) options.unfinished = polls.shift();
      return run(command);
    };

    await dispatch("run", {}, polled);

    const lines = useTestStudioStore
      .getState()
      .projects[projectId].log.map((l) => l.text)
      .filter((text) => / in \d+s$/.test(text));
    expect(lines).toEqual(["Vitest: passed in 1s", "API: passed in 1s"]);
  });
});

describe("a run of some suites reports on the whole project", () => {
  const CLEAN_AUDIT = JSON.stringify({ vulnerabilities: {}, metadata: {} });
  const CRITICAL_AUDIT = JSON.stringify({
    vulnerabilities: { lodash: { severity: "critical", via: [] } },
    metadata: {},
  });
  const FULL_PLAN = {
    suites: [
      ...PLAN.suites,
      {
        id: "audit",
        kind: "security",
        name: "Audit",
        command: "npm audit --json",
        results: [{ path: ".neotest/results/audit.json" }],
      },
    ],
  };
  const ALL = ["unit", "api", "audit"];
  let projectId: string;
  const project = () => useTestStudioStore.getState().projects[projectId];
  const openCards = () =>
    project().questions.filter((q) => q.status === "open");
  const answerTriage = () =>
    openCards().forEach((q) =>
      useTestStudioStore
        .getState()
        .answerQuestion(projectId, q.id, ["findings_only"]),
    );
  const runSuites = async (run: RunInWorkspace, suiteIds: string[]) => {
    const [receipt] = await dispatch("run", { suite_ids: suiteIds }, run);
    return { receipt, report: project().runs.at(-1)!.report! };
  };
  /** A run the studio stops waiting for. */
  const runUntilTimeout = (run: RunInWorkspace, suiteIds: string[]) => {
    let clock = 0;
    return executeRun(projectId, {
      suiteIds,
      triggeredBy: "user",
      runInWorkspace: run,
      now: () => (clock += 1_000),
      poll: POLL,
    });
  };

  beforeEach(async () => {
    projectId = seedProject();
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", FULL_PLAN);
  });

  it("keeps the last results of the suites it did not run, without asking about them again", async () => {
    const { run } = fakeWorkspace({
      results: { unit: JUNIT, api: GREEN, audit: CLEAN_AUDIT },
    });
    const first = await runSuites(run, ALL);
    answerTriage();

    await runSuites(run, ["audit"]);
    const { receipt, report } = await runSuites(run, ["audit"]);

    expect(report.gates.verdict).toBe("failed");
    expect(report.counts).toEqual(first.report.counts);
    expect(report.kindsNotRun).toEqual([]);
    expect(report.flaky).toEqual([]);
    // The run that executed them, not the partial run in between.
    expect(report.suites.map((s) => [s.id, s.carriedFrom])).toEqual([
      ["unit", first.report.runId],
      ["api", first.report.runId],
      ["audit", undefined],
    ]);
    expect(report.suites.map((s) => s.stdoutTail)).toEqual([
      undefined,
      undefined,
      "audit output",
    ]);
    expect(receipt.carried_suites).toEqual([
      { id: "unit", from_run: first.report.runId },
      { id: "api", from_run: first.report.runId },
    ]);
    expect(openCards()).toEqual([]);
  });

  it("asks only about what the suites of this run broke", async () => {
    const options: FakeOptions = {
      results: { unit: JUNIT, api: GREEN, audit: CLEAN_AUDIT },
    };
    const { run } = fakeWorkspace(options);
    await runSuites(run, ALL);
    answerTriage();

    options.results!.audit = CRITICAL_AUDIT;
    await runSuites(run, ["audit"]);

    expect(openCards().map((q) => q.title)).toEqual([
      "Quality gate failed: Critical/high security findings",
    ]);
  });

  it("warns that carried results are from earlier code, and does not call the fix flaky", async () => {
    const options: FakeOptions = {
      treeHash: "tree-a",
      results: { unit: JUNIT, api: GREEN, audit: CLEAN_AUDIT },
    };
    const { run } = fakeWorkspace(options);
    await runSuites(run, ALL);
    const sameCode = await runSuites(run, ["audit"]);
    options.treeHash = "tree-b";
    const changed = await runSuites(run, ["audit"]);
    options.results!.unit = JUNIT.replace(/<failure.*<\/failure>/, "");
    const fixed = await runSuites(run, ["unit"]);

    const about = (report: typeof changed.report) =>
      report.warnings.filter((w) => w.includes("earlier code"));
    expect(about(sameCode.report)).toEqual([]);
    expect(about(changed.report)).toEqual([
      expect.stringContaining("Vitest, API"),
    ]);
    expect(fixed.report.counts.failed).toBe(0);
    expect(fixed.report.flaky).toEqual([]);
  });

  it("keeps a flaky test flaky while its suite is not run again", async () => {
    const options: FakeOptions = {
      treeHash: "tree-a",
      results: { unit: JUNIT, api: GREEN, audit: CLEAN_AUDIT },
    };
    const { run } = fakeWorkspace(options);
    await runSuites(run, ALL);
    options.results!.unit = JUNIT.replace(/<failure.*<\/failure>/, "");
    const flipped = await runSuites(run, ["unit"]);
    const later = await runSuites(run, ["audit"]);

    expect(flipped.report.counts.flaky).toBe(1);
    expect(later.report.counts.flaky).toBe(1);
  });

  it("a run that timed out counts only the suites it finished", async () => {
    const options: FakeOptions = {
      results: { unit: GREEN, api: GREEN, audit: CLEAN_AUDIT },
      unfinished: { api: "running", audit: "pending" },
    };
    const { run } = fakeWorkspace(options);

    await runUntilTimeout(run, ALL);

    expect(project().runs[0].status).toBe("timeout");
    expect(project().runs[0].report!.kindsNotRun).toEqual(["api", "security"]);
    expect(completionBlockers(project())).toContain(
      "suites_never_run:api,audit",
    );

    options.unfinished = undefined;
    const { report: partial } = await runSuites(run, ["unit"]);
    expect(partial.suites.map((s) => s.id)).toEqual(["unit"]);

    const { report: full } = await runSuites(run, ALL);
    options.unfinished = { api: "running", audit: "pending" };
    await runUntilTimeout(run, ALL);
    const last = project().runs.at(-1)!.report!;
    expect(last.suites.map((s) => s.carriedFrom)).toEqual([
      undefined,
      full.runId,
      full.runId,
    ]);
    expect(last.counts.total).toBe(2);
    expect(last.warnings).toContain(
      "API: did not finish in this run; its last results are kept",
    );
  });

  describe("mutation proofs", () => {
    const prove = (run: RunInWorkspace, file: string) =>
      dispatch("prove", { file, suite_id: "unit" }, run);
    const mutation = () => {
      const summary = project().runs.at(-1)!.report!.mutation;
      return summary && [summary.killed, summary.total];
    };

    it("adds up the proofs of different files, newest per file, and counts each once", async () => {
      const options: FakeOptions = { junit: GREEN, mutants: [true, false] };
      const { run } = fakeWorkspace(options);
      await runSuites(run, ["unit"]);
      await prove(run, "src/a.ts");
      options.mutants = [true, true, true];
      await prove(run, "src/b.ts");
      expect(mutation()).toEqual([4, 5]);

      options.mutants = [true, true];
      await prove(run, "./src/a.ts");
      expect(mutation()).toEqual([5, 5]);

      await runSuites(run, ["unit"]);
      await runSuites(run, ["unit"]);
      expect(mutation()).toEqual([5, 5]);
    });

    it("reads reports stored before proofs were kept, without adding them up", async () => {
      const { run } = fakeWorkspace({ junit: GREEN, mutants: [true, false] });
      await runSuites(run, ["unit"]);
      await prove(run, "src/a.ts");
      await runSuites(run, ["unit"]);
      for (const stored of project().runs) {
        const { proofs: _proofs, ...report } = stored.report!;
        useTestStudioStore
          .getState()
          .updateRun(projectId, stored.id, { report });
      }

      await runSuites(run, ["unit"]);

      expect(mutation()).toEqual([1, 2]);
    });

    it("leaves the score of a real mutation suite alone", async () => {
      await dispatch("set_plan", {
        suites: [
          {
            id: "stryker",
            kind: "mutation",
            name: "Stryker",
            command: "npx stryker run",
            results: [{ path: ".neotest/results/stryker.json" }],
          },
        ],
      });
      const { run } = fakeWorkspace({
        junit: GREEN,
        mutants: [false],
        results: {
          stryker: JSON.stringify({
            schemaVersion: "1",
            files: {
              "src/a.ts": {
                mutants: Array.from({ length: 10 }, () => ({
                  status: "Killed",
                })),
              },
            },
          }),
        },
      });
      await runSuites(run, ["unit", "stryker"]);
      await prove(run, "src/a.ts");
      expect(mutation()).toEqual([10, 10]);
      await runSuites(run, ["unit"]);
      expect(mutation()).toEqual([10, 10]);
    });
  });
});

describe("failure triage and KT docs", () => {
  let projectId: string;
  beforeEach(() => {
    projectId = seedProject();
  });

  it("a run with failures opens one studio-authored triage card that blocks complete until answered", async () => {
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
    const { run } = fakeWorkspace(); // JUNIT has one failure
    const [receipt] = await dispatch("run", { suite_ids: ["unit"] }, run);
    expect(receipt.verdict).toBe("failed");
    const project = useTestStudioStore.getState().projects[projectId];
    const triage = project.questions.find((q) =>
      q.id.startsWith(TRIAGE_QUESTION_PREFIX),
    );
    expect(triage).toEqual(
      expect.objectContaining({
        askedBy: "studio",
        status: "open",
        titleKey: "TESTING$TRIAGE_TESTS_FAILED",
      }),
    );
    expect(triage?.options.map((o) => o.id)).toEqual([
      "fix_app",
      "fix_tests",
      "findings_only",
    ]);
    expect(triage?.values?.failed).toBe(1);
    expect(completionBlockers(project)).toContain("open_questions");
    // A second failing run does not stack a second card.
    await dispatch("run", { suite_ids: ["unit"] }, run);
    const open = useTestStudioStore
      .getState()
      .projects[projectId].questions.filter((q) => q.status === "open");
    expect(open).toHaveLength(1);
    // A green report opens nothing.
    const greenReport = {
      ...useTestStudioStore.getState().projects[projectId].runs[0].report!,
      counts: {
        total: 1,
        passed: 1,
        failed: 0,
        skipped: 0,
        error: 0,
        flaky: 0,
      },
      gates: { verdict: "passed" as const, results: [] },
    };
    useTestStudioStore
      .getState()
      .answerQuestion(projectId, triage!.id, ["fix_app"]);
    expect(openFailureTriage(projectId, greenReport, "t")).toBe(false);
  });

  it("a run where only a non-test gate failed names the gate and recommends recording findings", async () => {
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
    const { run } = fakeWorkspace();
    await dispatch("run", { suite_ids: ["unit"] }, run);
    const project = useTestStudioStore.getState().projects[projectId];
    const first = project.questions.find((q) => q.status === "open")!;
    useTestStudioStore
      .getState()
      .answerQuestion(projectId, first.id, ["fix_app"]);
    const report = {
      ...project.runs[0].report!,
      runId: "run-gates",
      counts: {
        total: 1,
        passed: 1,
        failed: 0,
        skipped: 0,
        error: 0,
        flaky: 0,
      },
      gates: {
        verdict: "failed" as const,
        results: [
          {
            rule: {
              id: "security",
              metric: "security_critical_high" as const,
              op: "<=" as const,
              threshold: 0,
              blocking: true,
            },
            actual: 8,
            verdict: "failed" as const,
          },
        ],
      },
    };

    expect(openFailureTriage(projectId, report, "t")).toBe(true);

    const card = useTestStudioStore
      .getState()
      .projects[projectId].questions.find((q) => q.status === "open")!;
    expect(card.title).toBe(
      "Quality gate failed: Critical/high security findings",
    );
    expect(card.title).not.toContain("run-gates");
    expect(card.titleKey).toBe("TESTING$TRIAGE_GATES_FAILED");
    expect(card.options.filter((o) => o.recommended).map((o) => o.id)).toEqual([
      "findings_only",
    ]);
  });

  it("describe reports KT docs Neo generated and writes them into the workspace", async () => {
    useKnowledgeStore.getState().hydrate(
      "local:/work/shop",
      {
        repositoryId: "local:/work/shop",
        owner: "local",
        repo: "shop",
        branch: "",
        commitSha: "abc123",
        localPath: "/work/shop",
      },
      {
        repositoryId: "local:/work/shop",
        commitSha: "abc123",
        title: "Shop",
        summary: "A shop",
        sections: [],
        pages: [
          {
            id: "pricing",
            title: "Pricing",
            description: "",
            contentMarkdown: "# Pricing",
            importance: "high",
            relevantFiles: [],
            diagrams: [],
            relatedPageIds: [],
          },
        ],
        generatedAt: "2026-11-01T00:00:00Z",
      },
      [],
    );
    const { run } = fakeWorkspace();
    const postResult = vi.fn();
    await handleTestControlAction(action("describe"), {
      postResult,
      conversationId: CONVERSATION,
      runInWorkspace: run,
      runtime: {
        conversationUrl: "http://rt",
        sessionApiKey: "k",
        workingDir: "/work/shop",
      },
    });
    const receipt = parseReceipt(postResult.mock.calls[0][0] as string);
    const kt = receipt.kt_docs as Record<string, unknown>;
    expect(kt.status).toBe("available");
    expect(kt.generated_in_neo).toBe(true);
    expect(kt.commit).toBe("abc123");
    expect((kt.pages as { title: string }[])[0].title).toBe("Pricing");
    expect(useTestStudioStore.getState().projects[projectId].kt).toEqual(
      expect.objectContaining({
        status: "available",
        exportedCommit: "abc123",
        from: "store",
      }),
    );
    expect(receipt.tool_catalog).toBeTruthy();
    expect(Array.isArray(receipt.changed_files)).toBe(true);
  });

  it("describe says none when Neo has no docs, and syncProjectKt records it", async () => {
    useKnowledgeStore.setState({ byRepositoryId: {} });
    const kt = await syncProjectKt(projectId, {
      conversationUrl: "http://rt",
      sessionApiKey: null,
      workingDir: "/work/shop",
    });
    expect(kt?.status).toBe("none");
  });
});

describe("historic actions re-sent by the socket (BF-273)", () => {
  const NOW = Date.parse("2026-12-18T12:00:00Z");
  const OLD = "2026-11-15T09:00:00Z";
  const FRESH = "2026-12-18T11:59:50Z";

  it("answers a fresh action with no project once, and an old one never", async () => {
    useTestStudioStore.getState().reset();
    const postResult = vi.fn();
    const ctx = { postResult, conversationId: "conv-orphan", now: () => NOW };

    await handleTestControlAction(action("describe"), {
      ...ctx,
      actionId: "fresh-1",
      actionAt: FRESH,
    });
    await handleTestControlAction(action("describe"), {
      ...ctx,
      actionId: "fresh-1",
      actionAt: FRESH,
    });
    await handleTestControlAction(action("describe"), {
      ...ctx,
      actionId: "old-1",
      actionAt: OLD,
    });

    expect(postResult).toHaveBeenCalledTimes(1);
    expect(parseReceipt(postResult.mock.calls[0][0] as string).reason).toBe(
      "no_project",
    );
  });

  it("does not dispatch an old action against the project active in this browser", async () => {
    const activeId = seedProject();
    const postResult = vi.fn();

    await handleTestControlAction(action("describe"), {
      postResult,
      conversationId: "conv-month-old",
      actionId: "old-2",
      actionAt: OLD,
      now: () => NOW,
    });

    expect(postResult).not.toHaveBeenCalled();
    expect(
      useTestStudioStore.getState().projects[activeId].handledActionIds ?? [],
    ).not.toContain("old-2");
  });
});

describe("mount-time replay of an old conversation (BF-279)", () => {
  const NOW = Date.parse("2026-12-19T14:00:00Z");
  const MONTH_OLD = "2026-11-20T09:00:00Z";
  const ONE_MINUTE_OLD = "2026-12-19T13:59:00Z";

  const call = (id: string, command: string, timestamp: string) =>
    ({
      kind: "ActionEvent",
      id,
      timestamp,
      source: "agent",
      tool_name: "test_control",
      tool_call_id: id,
      action: action(command, command === "record_stack" ? STACK : {}),
    }) as never;
  const receipt = (id: string, timestamp: string) =>
    ({
      kind: "MessageEvent",
      id,
      timestamp,
      source: "user",
      llm_message: {
        role: "user",
        content: [{ type: "text", text: `${TEST_RESULT_PREFIX}{}` }],
      },
    }) as never;
  const agentMessage = (id: string, timestamp: string) =>
    ({
      kind: "MessageEvent",
      id,
      timestamp,
      source: "agent",
      llm_message: { role: "assistant", content: [] },
    }) as never;

  it("posts nothing for answered calls even when the handled list is empty", async () => {
    const projectId = seedProject();
    const postResult = vi.fn();
    const events = [
      call("o1", "describe", MONTH_OLD),
      receipt("r1", MONTH_OLD),
      call("o2", "run", MONTH_OLD),
      receipt("r2", MONTH_OLD),
      call("o3", "record_stack", ONE_MINUTE_OLD),
      agentMessage("a1", ONE_MINUTE_OLD),
    ];

    const replayed = await replayMissedTestCommands(events, {
      postResult,
      conversationId: CONVERSATION,
      now: () => NOW,
    });

    expect(replayed).toEqual([]);
    expect(postResult).not.toHaveBeenCalled();
    expect(
      useTestStudioStore.getState().projects[projectId].handledActionIds,
    ).toEqual(expect.arrayContaining(["o1", "o2", "o3"]));
  });

  it("never answers a month-old trailing call that has no receipt", async () => {
    seedProject();
    const postResult = vi.fn();

    await replayMissedTestCommands(
      [call("o4", "describe", MONTH_OLD), call("o5", "run", MONTH_OLD)],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );
    await handleTestControlAction(action("describe"), {
      postResult,
      conversationId: CONVERSATION,
      actionId: "o6",
      actionAt: MONTH_OLD,
      now: () => NOW,
    });

    expect(postResult).not.toHaveBeenCalled();
  });

  it("still replays a call missed a minute ago", async () => {
    seedProject();
    const postResult = vi.fn();

    const replayed = await replayMissedTestCommands(
      [call("f1", "describe", ONE_MINUTE_OLD)],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );

    expect(replayed).toEqual(["f1"]);
    expect(parseReceipt(postResult.mock.calls[0][0] as string).status).toBe(
      "ok",
    );
  });
});

/* The harness is a process in the workspace: it does not notice that the page
 * was reloaded. The studio used to write such a run off as "interrupted": its
 * results were lost and the agent waited for its receipt for good. */
describe("picking up a run or proof after a reload", () => {
  let projectId = "";
  const stored = () => useTestStudioStore.getState().projects[projectId];
  const NOW = Date.parse("2026-10-30T10:01:05Z");

  beforeEach(async () => {
    projectId = seedProject();
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
  });

  /** The page that started the job is gone; only the store and disk remain. */
  async function startAndLeave(
    fake: ReturnType<typeof fakeWorkspace>,
    kind: "run" | "prove",
    actionId = "call-1",
  ) {
    const id = kind === "run" ? "run-left" : "prove-left";
    await fake.run(
      `(nohup node .neotest/run.mjs --run ${id}${kind === "prove" ? " --mutate src/a.ts" : ""} &)`,
    );
    const store = useTestStudioStore.getState();
    const startedAt = "2026-10-30T10:00:00Z";
    if (kind === "prove")
      store.setProof(projectId, {
        id,
        file: "src/a.ts",
        suiteId: "unit",
        startedAt,
        actionId,
      });
    else {
      store.addRun(projectId, {
        id,
        startedAt,
        status: "running",
        suiteIds: ["unit", "api"],
        triggeredBy: "agent",
        actionId,
        progress: {},
      });
      store.setStatus(projectId, "running");
    }
  }

  async function reopen(run: RunInWorkspace, now = () => NOW) {
    const postResult = vi.fn();
    await resumeTestJobs(projectId, {
      postResult,
      conversationId: CONVERSATION,
      runInWorkspace: run,
      now,
      poll: POLL,
    });
    return postResult.mock.calls.map((c) => parseReceipt(c[0] as string));
  }

  it("records the results of a run that went on without the page, and answers the agent's call", async () => {
    const fake = fakeWorkspace({ junit: GREEN });
    await startAndLeave(fake, "run");

    const receipts = await reopen(fake.run);

    expect(stored().runs[0]).toMatchObject({ status: "done" });
    expect(stored().runs[0].report?.counts.passed).toBeGreaterThan(0);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ status: "ok", action_id: "call-1" });
  });

  it("follows a job once, however often the page asks", async () => {
    const fake = fakeWorkspace({ junit: GREEN });
    await startAndLeave(fake, "run");
    const receipts = await Promise.all([reopen(fake.run), reopen(fake.run)]);
    expect(receipts.flat()).toHaveLength(1);
  });

  it("keeps the results of an old run but does not wake the agent for it (BF-279)", async () => {
    const fake = fakeWorkspace({ junit: GREEN });
    await startAndLeave(fake, "run");
    const receipts = await reopen(fake.run, () => NOW + 24 * 3600_000);
    expect(stored().runs[0].status).toBe("done");
    expect(receipts).toEqual([]);
  });

  it("finishes a proof the page left, and frees the studio for the next one", async () => {
    const fake = fakeWorkspace({ junit: GREEN, mutants: [true, true] });
    await startAndLeave(fake, "prove");
    const receipts = await reopen(fake.run);
    expect(stored().proof).toBeNull();
    expect(receipts).toEqual([
      expect.objectContaining({
        status: "ok",
        killed: 2,
        total: 2,
        action_id: "call-1",
      }),
    ]);
  });

  /** A clock that moves with every look, as the real one does. */
  function ticking() {
    let now = NOW;
    return () => {
      now += 1000;
      return now;
    };
  }

  it("a harness that died ends the run within a minute or two, with the finished suites kept", async () => {
    const fake = fakeWorkspace({
      junit: GREEN,
      unfinished: { api: "running" },
      silentFor: 300,
    });
    await startAndLeave(fake, "run");
    const postResult = vi.fn();
    await resumeTestJobs(projectId, {
      postResult,
      conversationId: CONVERSATION,
      runInWorkspace: fake.run,
      now: ticking(),
      poll: { ...POLL, timeoutMs: 45 * 60_000 },
    });
    const [ended] = stored().runs;
    expect(ended).toMatchObject({ status: "failed", error: "harness_stopped" });
    expect(ended.report?.suites[0]).toMatchObject({
      id: "unit",
      status: "passed",
    });
    expect(ended.report?.kindsNotRun).toContain("api");
    expect(stored().status).not.toBe("running");
    expect(parseReceipt(postResult.mock.calls[0][0])).toMatchObject({
      status: "partial",
      action_id: "call-1",
    });
  });

  it("a dead proof puts the user's file back", async () => {
    const fake = fakeWorkspace({ silentFor: 300 });
    await startAndLeave(fake, "prove");
    const run: RunInWorkspace = async (command) =>
      command.includes("mutation.json")
        ? { exit_code: 0, stdout: "" }
        : fake.run(command);
    const postResult = vi.fn();
    await resumeTestJobs(projectId, {
      postResult,
      conversationId: CONVERSATION,
      runInWorkspace: run,
      now: ticking(),
      poll: { ...POLL, timeoutMs: 45 * 60_000 },
    });
    expect(fake.commands).toContain("node .neotest/run.mjs --restore");
    expect(parseReceipt(postResult.mock.calls[0][0])).toMatchObject({
      status: "rejected",
      reason: "harness_stopped",
    });
    expect(stored().proof).toBeNull();
  });

  it("a run that takes too long is ended in the workspace too", async () => {
    const fake = fakeWorkspace({ unfinished: { unit: "running" } });
    let now = NOW;
    await executeRun(projectId, {
      triggeredBy: "user",
      runInWorkspace: fake.run,
      now: () => {
        now += 1000;
        return now;
      },
      poll: POLL,
    });
    expect(stored().runs.at(-1)?.status).toBe("timeout");
    expect(fake.commands.some((c) => c.includes("kill -TERM"))).toBe(true);
  });

  it("stops the active run on request, and only when there is one", async () => {
    const fake = fakeWorkspace();
    expect(await stopActiveRun(projectId, fake.run)).toBe(false);
    await startAndLeave(fake, "run");
    expect(await stopActiveRun(projectId, fake.run)).toBe(true);
    expect(fake.commands.at(-1)).toContain("run-left");
  });

  it("a run the user stopped is no pass, and does not get the agent nudged on", async () => {
    const fake = fakeWorkspace({
      junit: GREEN,
      unfinished: { api: "running" },
    });
    await startAndLeave(fake, "run");
    const run: RunInWorkspace = async (command) => {
      const result = await fake.run(command);
      if (!/test -f '[^']*status\.json'/.test(command)) return result;
      const status = JSON.parse(
        Buffer.from(result.stdout ?? "", "base64").toString("utf8"),
      );
      Object.assign(status, {
        stopped: true,
        finishedAt: "2026-10-30T10:01:00Z",
      });
      return {
        ...result,
        stdout: Buffer.from(JSON.stringify(status)).toString("base64"),
      };
    };
    const [answer] = await reopen(run);
    expect(answer.status).toBe("partial");
    expect(answer.guidance).toContain("The user stopped this run");
    expect(stored().runs[0].report?.gates.verdict).not.toBe("passed");
    expect(answer.headline).not.toContain("API");
    expect(
      shouldContinueMidPlan({
        agentIdle: true,
        idleAt: 1,
        nudgedForIdleAt: null,
        nudgesWithoutProgress: 0,
        lastAgentText: "Working on it.",
        project: stored(),
      }),
    ).toBe(false);
    expect(workIsLeft(stored())).toBe(true);
  });

  it("only an unfinished project that nothing works on or waits for needs a push", async () => {
    expect(workIsLeft(stored())).toBe(true);
    await startAndLeave(fakeWorkspace(), "run");
    expect(workIsLeft(stored())).toBe(false);
  });
});

describe("retries asked for by the agent", () => {
  it("reach the harness, and a suite that passed only on a retry counts as flaky", async () => {
    const id = seedProject();
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
    const fake = fakeWorkspace({ junit: GREEN });
    const run: RunInWorkspace = async (command) => {
      const result = await fake.run(command);
      if (!/test -f '[^']*status\.json'/.test(command)) return result;
      const status = JSON.parse(
        Buffer.from(result.stdout ?? "", "base64").toString("utf8"),
      );
      status.suites[0].retries = 1;
      return {
        ...result,
        stdout: Buffer.from(JSON.stringify(status)).toString("base64"),
      };
    };
    await dispatch("run", { suite_ids: ["unit"], retries: 1 }, run);
    expect(fake.commands.find((c) => c.includes("nohup"))).toContain(
      "--retries 1",
    );
    const { report } = useTestStudioStore.getState().projects[id].runs[0];
    expect(report?.counts.flaky).toBe(1);
    expect(report?.flaky[0].name).toBe("Vitest");
  });
});

// Calls made before the page's socket opened arrive through the history;
// a live call after them used to run first (seen on the local stack).
describe("a live call after calls the page missed", () => {
  const event = (id: string, command: string, payload?: object) =>
    ({
      kind: "ActionEvent",
      id,
      timestamp: new Date().toISOString(),
      source: "agent",
      tool_name: "test_control",
      tool_call_id: `tc-${id}`,
      action: action(command, payload as Record<string, unknown>),
    }) as never;

  it("is answered after them, so set_plan is not refused for a missing stack", async () => {
    const projectId = seedProject();
    const postResult = vi.fn();
    const context = { postResult, conversationId: CONVERSATION };
    const describeCall = event("m1", "describe");
    const stackCall = event("m2", "record_stack", STACK);
    const planCall = event("m3", "set_plan", PLAN);
    const history = [describeCall, stackCall, planCall];

    await dispatchAfterMissedCalls(
      planCall,
      history,
      (earlier) => replayMissedTestCommands(earlier, context),
      () =>
        handleTestControlAction(action("set_plan", PLAN), {
          ...context,
          actionId: "m3",
          actionAt: new Date().toISOString(),
        }),
    );

    const receipts = postResult.mock.calls.map((c) =>
      parseReceipt(c[0] as string),
    );
    expect(receipts.map((r) => [r.action_id, r.status])).toEqual([
      ["m1", "ok"],
      ["m2", "ok"],
      ["m3", "ok"],
    ]);
    expect(
      useTestStudioStore.getState().projects[projectId].plan.length,
    ).toBeGreaterThan(0);
  });

  it("is left alone by the page's own catch-up while it waits its turn", async () => {
    const projectId = seedProject();
    const postResult = vi.fn();
    const context = { postResult, conversationId: CONVERSATION };
    const stackCall = event("p1", "record_stack", STACK);
    const planCall = event("p2", "set_plan", PLAN);
    const runCall = event("p3", "run", {});
    const history = [stackCall, planCall, runCall];
    let releaseCatchUp!: () => void;
    const catchUpGate = new Promise<void>((resolve) => {
      releaseCatchUp = resolve;
    });
    const live = vi.fn(async () => {});

    const waiting = dispatchAfterMissedCalls(
      runCall,
      history,
      async (earlier) => {
        await catchUpGate;
        return replayMissedTestCommands(earlier, context);
      },
      live,
    );
    // The page's timer runs its catch-up over everything it loaded.
    await replayMissedTestCommands(history, context);
    releaseCatchUp();
    await waiting;

    const receipts = postResult.mock.calls.map((c) =>
      parseReceipt(c[0] as string),
    );
    expect(receipts.filter((r) => r.action_id === "p3")).toEqual([]);
    expect(live).toHaveBeenCalledTimes(1);
    expect(
      useTestStudioStore.getState().projects[projectId].handledActionIds,
    ).not.toContain("p3");
  });

  it("still gets its receipt when the catch-up fails", async () => {
    seedProject();
    const postResult = vi.fn();
    await dispatchAfterMissedCalls(
      event("n1", "describe"),
      [],
      () => Promise.reject(new Error("history unavailable")),
      () =>
        handleTestControlAction(action("record_stack", STACK), {
          postResult,
          conversationId: CONVERSATION,
          actionId: "n1",
          actionAt: new Date().toISOString(),
        }),
    );
    expect(parseReceipt(postResult.mock.calls[0][0] as string)).toMatchObject({
      status: "ok",
      action_id: "n1",
    });
  });
});

// A reload a moment after run/prove started cut the studio's install
// requests off; the run was recorded as install_failed and the agent was told
// the folder was not writable or not a git checkout (seen on the local stack).
describe("the page going away while a run or proof starts", () => {
  afterEach(() => {
    window.dispatchEvent(new Event("pageshow"));
  });

  /** Fails every command from the `failFrom`-th one on, as the page leaves. */
  function leavingWorkspace(failFrom: number) {
    const { run: inner } = fakeWorkspace();
    let count = 0;
    const run: RunInWorkspace = async (command) => {
      count += 1;
      if (count >= failFrom) {
        window.dispatchEvent(new Event("beforeunload"));
        throw new TypeError("Failed to fetch");
      }
      return inner(command);
    };
    return run;
  }

  async function plannedProject() {
    const projectId = seedProject();
    await dispatch("record_stack", STACK);
    await dispatch("set_plan", PLAN);
    return projectId;
  }

  async function call(
    command: string,
    payload: Record<string, unknown>,
    actionId: string,
    runInWorkspace: RunInWorkspace,
  ) {
    const postResult = vi.fn();
    await handleTestControlAction(action(command, payload), {
      postResult,
      conversationId: CONVERSATION,
      actionId,
      runInWorkspace,
      poll: POLL,
    });
    return postResult;
  }

  it("does not report install_failed for a run; the next page runs it", async () => {
    const projectId = await plannedProject();

    const posted = await call("run", {}, "run-1", leavingWorkspace(1));

    expect(posted).not.toHaveBeenCalled();
    const project = useTestStudioStore.getState().projects[projectId];
    expect(project.runs).toEqual([]);
    expect(project.status).not.toBe("running");

    window.dispatchEvent(new Event("pageshow"));
    const nextPage = vi.fn();
    const { run: workspace } = fakeWorkspace({ junit: GREEN });
    await replayMissedTestCommands(
      [
        {
          kind: "ActionEvent",
          id: "run-1",
          timestamp: new Date().toISOString(),
          source: "agent",
          tool_name: "test_control",
          tool_call_id: "tc-run-1",
          action: action("run", {}),
        },
      ] as never[],
      {
        postResult: nextPage,
        conversationId: CONVERSATION,
        runInWorkspace: workspace,
        poll: POLL,
      },
    );
    await vi.waitFor(() => expect(nextPage).toHaveBeenCalledTimes(1));
    expect(parseReceipt(nextPage.mock.calls[0][0] as string)).toMatchObject({
      status: "ok",
      action_id: "run-1",
    });
  });

  it("answers a missed run that is minutes old with studio_was_away", async () => {
    await plannedProject();
    const postResult = vi.fn();
    await replayMissedTestCommands(
      [
        {
          kind: "ActionEvent",
          id: "old-run",
          timestamp: new Date(Date.now() - 5 * 60_000).toISOString(),
          source: "agent",
          tool_name: "test_control",
          tool_call_id: "tc-old-run",
          action: action("run", {}),
        },
      ] as never[],
      { postResult, conversationId: CONVERSATION },
    );
    expect(parseReceipt(postResult.mock.calls[0][0] as string)).toMatchObject({
      reason: "studio_was_away",
    });
  });

  it("keeps a run whose start request was sent, for the next page to follow", async () => {
    const projectId = await plannedProject();
    // install (1 mkdir + harness write chunks) and plan succeed; the start
    // request is the one cut off.
    const { run: inner, commands } = fakeWorkspace();
    const run: RunInWorkspace = async (command) => {
      if (command.includes("nohup node .neotest/run.mjs")) {
        window.dispatchEvent(new Event("beforeunload"));
        throw new TypeError("Failed to fetch");
      }
      return inner(command);
    };

    const posted = await call("run", {}, "run-2", run);

    expect(posted).not.toHaveBeenCalled();
    expect(commands.length).toBeGreaterThan(0);
    const [kept] = useTestStudioStore.getState().projects[projectId].runs;
    expect(kept).toMatchObject({ status: "running", actionId: "run-2" });
  });

  it("does not report install_failed for a proof; the call goes back to the next page", async () => {
    const projectId = await plannedProject();

    const posted = await call(
      "prove",
      { file: "src/a.ts", suite_id: "unit" },
      "prove-1",
      leavingWorkspace(1),
    );

    expect(posted).not.toHaveBeenCalled();
    const project = useTestStudioStore.getState().projects[projectId];
    expect(project.proof).toBeNull();
    expect(project.handledActionIds).not.toContain("prove-1");
  });

  it("still reports a real install failure while the page stays", async () => {
    await plannedProject();
    const run: RunInWorkspace = async () => ({ exit_code: 1, stdout: "" });

    const posted = await call("run", {}, "run-3", run);

    expect(parseReceipt(posted.mock.calls[0][0] as string)).toMatchObject({
      reason: "install_failed",
    });
  });
});
