import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { TestWorkbench } from "#/components/features/testing/studio/test-workbench";
import { useTestStudioStore } from "#/stores/test-studio-store";
import { buildReport } from "#/lib/testing/report";
import { DEFAULT_GATES } from "#/lib/testing/gates";
import type { SuitePlan } from "#/lib/testing/model";

// The live box reads conversation metrics through the websocket/query stack.
vi.mock("#/hooks/use-live-conversation-metrics", () => ({
  useLiveConversationMetrics: () => ({
    cost: null,
    usage: null,
    max_budget_per_task: null,
  }),
}));
vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: { sendMessage: vi.fn().mockResolvedValue(undefined) } }),
);
vi.mock("#/services/test-control", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#/services/test-control")>();
  return {
    ...actual,
    syncProjectKt: vi.fn().mockResolvedValue(null),
    startKtGeneration: vi.fn().mockResolvedValue(null),
  };
});
vi.mock("#/api/automation-service/automation-service.api", () => ({
  default: {
    createAutomationDraft: vi.fn().mockResolvedValue({ id: "auto-7" }),
  },
}));

const PLAN: SuitePlan[] = [
  {
    id: "unit",
    kind: "unit",
    name: "Vitest",
    command: "npx vitest run",
    results: [{ path: "j.xml", format: "junit" }],
    origin: "existing",
  },
  {
    id: "perf",
    kind: "performance",
    name: "k6 checkout",
    command: "k6 run",
    results: [{ path: "k6.json", format: "k6" }],
    origin: "agent",
  },
  {
    id: "a11y",
    kind: "accessibility",
    name: "axe",
    command: "",
    results: [],
    origin: "agent",
    notApplicable: "CLI tool",
  },
];

function reportFor(
  projectId: string,
  unit: ("passed" | "failed")[],
  p95 = 120,
) {
  return buildReport({
    runId: `run-${unit.join("")}`,
    projectId,
    plan: PLAN,
    executed: ["unit", "perf"],
    status: {
      version: 1,
      runId: "r",
      startedAt: "a",
      finishedAt: "b",
      commit: "abc1234",
      suites: [
        {
          id: "unit",
          status: "passed",
          exitCode: 0,
          durationMs: 1000,
          artifacts: [],
        },
        {
          id: "perf",
          status: "passed",
          exitCode: 0,
          durationMs: 5000,
          artifacts: [],
        },
      ],
    },
    artifactsBySuite: {
      unit: [
        {
          path: "j.xml",
          format: "junit",
          warnings: [],
          cases: unit.map((s, i) => ({
            id: `t${i}`,
            name: `case ${i}`,
            status: s,
            message: s === "failed" ? "expected 1" : undefined,
          })),
          coverage: {
            lines: { covered: 75, total: 100, pct: 75 },
            hotspots: [{ file: "src/cart.ts", uncoveredLines: 25, pct: 50 }],
            source: "lcov",
          },
        },
      ],
      perf: [
        {
          path: "k6.json",
          format: "k6",
          warnings: [],
          perf: [
            {
              name: "checkout",
              requests: 100,
              p95Ms: p95,
              errorRate: 0,
              thresholds: [],
              source: "k6",
            },
          ],
        },
      ],
    },
    gates: DEFAULT_GATES,
    trigger: "agent",
    startedAt: "2026-10-30T10:00:00Z",
    finishedAt: "2026-10-30T10:05:00Z",
  });
}

describe("TestWorkbench", () => {
  let projectId: string;
  beforeEach(() => {
    const store = useTestStudioStore.getState();
    store.reset();
    projectId = store.createProject({
      name: "shop",
      source: { kind: "folder", name: "/work/shop" },
    }).id;
  });

  function render(onRun = vi.fn(), canRun = true) {
    return renderWithProviders(
      <TestWorkbench
        projectId={projectId}
        postResult={vi.fn()}
        onRun={onRun}
        busy={false}
        canRun={canRun}
      />,
    );
  }

  it("shows the empty stack and plan with no run controls or results", () => {
    render();
    expect(screen.getByTestId("testing-stack")).toBeInTheDocument();
    expect(screen.getByTestId("testing-plan")).toBeInTheDocument();
    expect(screen.queryByTestId("testing-run-all")).not.toBeInTheDocument();
    expect(screen.queryByTestId("testing-results")).not.toBeInTheDocument();
    expect(screen.getByTestId("testing-status")).toHaveAttribute(
      "data-status",
      "intake",
    );
    expect(screen.getByTestId("testing-gates")).toBeInTheDocument();
  });

  it("lists suites by kind, marks not-applicable ones, and runs one or all through the callback", () => {
    useTestStudioStore.getState().upsertSuites(projectId, PLAN);
    const onRun = vi.fn();
    render(onRun);
    expect(screen.getByTestId("testing-suite-a11y")).toBeInTheDocument();
    expect(screen.queryByTestId("testing-run-a11y")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("testing-run-unit"));
    expect(onRun).toHaveBeenCalledWith(["unit"]);
    fireEvent.click(screen.getByTestId("testing-run-all"));
    expect(onRun).toHaveBeenLastCalledWith();
    expect(screen.getByTestId("testing-plan-missing")).toHaveTextContent(
      "Integration",
    );
    // Schedule controls appear once a plan exists.
    expect(screen.getByTestId("testing-schedule-create")).toBeInTheDocument();
  });

  it("hides run buttons without a runtime instead of disabling them", () => {
    useTestStudioStore.getState().upsertSuites(projectId, PLAN);
    render(vi.fn(), false);
    expect(screen.queryByTestId("testing-run-all")).not.toBeInTheDocument();
    expect(screen.queryByTestId("testing-run-unit")).not.toBeInTheDocument();
  });

  it("renders the latest report: verdict, failures, coverage, perf, gate readings, trend and hotspots", () => {
    const store = useTestStudioStore.getState();
    store.upsertSuites(projectId, PLAN);
    store.addRun(projectId, {
      id: "r1",
      startedAt: "a",
      status: "done",
      suiteIds: ["unit", "perf"],
      triggeredBy: "agent",
      progress: {},
      report: reportFor(projectId, ["passed", "passed"]),
    });
    store.addRun(projectId, {
      id: "r2",
      startedAt: "a",
      status: "done",
      suiteIds: ["unit", "perf"],
      triggeredBy: "user",
      progress: {},
      report: reportFor(projectId, ["passed", "failed"], 900),
    });
    render();
    const results = screen.getByTestId("testing-results");
    expect(screen.getByTestId("testing-verdict")).toHaveAttribute(
      "data-verdict",
      "failed",
    );
    expect(within(results).getByTestId("testing-result-unit")).toHaveAttribute(
      "data-status",
      "failed",
    );
    expect(within(results).getByText("case 1")).toBeInTheDocument();
    expect(screen.getByTestId("testing-coverage")).toHaveTextContent("75%");
    expect(screen.getByTestId("testing-perf")).toHaveTextContent("checkout");
    expect(screen.getByTestId("testing-hotspots")).toHaveTextContent(
      "src/cart.ts",
    );
    expect(screen.getByTestId("testing-gate-p95-budget")).toHaveAttribute(
      "data-verdict",
      "failed",
    );
    expect(screen.getByTestId("testing-gate-line-coverage")).toHaveAttribute(
      "data-verdict",
      "passed",
    );
    expect(screen.getByTestId("testing-trend")).toBeInTheDocument();
    expect(screen.getByTestId("testing-sparkline-pass")).toBeInTheDocument();
    expect(screen.getByTestId("testing-run-history").children).toHaveLength(2);
  });

  it("lets the user edit a gate threshold and add a gate", () => {
    render();
    const gate = screen.getByTestId("testing-gate-p95-budget");
    const threshold = within(gate).getByRole("spinbutton") as HTMLInputElement;
    fireEvent.change(threshold, { target: { value: "250" } });
    expect(
      useTestStudioStore
        .getState()
        .projects[projectId].gates.find((g) => g.id === "p95-budget")
        ?.threshold,
    ).toBe(250);
    fireEvent.change(screen.getByTestId("testing-gate-add"), {
      target: { value: "security_total" },
    });
    expect(
      useTestStudioStore
        .getState()
        .projects[projectId].gates.some((g) => g.metric === "security_total"),
    ).toBe(true);
  });

  it("answers a choice card and posts the receipt", () => {
    const postResult = vi.fn();
    useTestStudioStore.getState().askQuestion(projectId, {
      id: "flows",
      title: "Which flows?",
      kind: "single",
      options: [
        { id: "checkout", label: "Checkout", recommended: true },
        { id: "login", label: "Login" },
      ],
      allowOther: false,
      status: "open",
      selected: [],
      at: "t",
    });
    renderWithProviders(
      <TestWorkbench
        projectId={projectId}
        postResult={postResult}
        onRun={vi.fn()}
        busy={false}
        canRun
      />,
    );
    fireEvent.click(screen.getByTestId("testing-option-flows-checkout"));
    fireEvent.click(screen.getByTestId("testing-confirm-flows"));
    expect(
      useTestStudioStore.getState().projects[projectId].questions[0].status,
    ).toBe("answered");
    expect(postResult).toHaveBeenCalledWith(
      expect.stringContaining('"question_id":"flows"'),
    );
    expect(screen.getByTestId("testing-question-flows")).toHaveAttribute(
      "data-status",
      "answered",
    );
  });

  it("is ready to type once Something else is picked, and dims that tile when another answer won", () => {
    useTestStudioStore.getState().askQuestion(projectId, {
      id: "flows",
      title: "Which flows?",
      kind: "single",
      options: [{ id: "checkout", label: "Checkout" }],
      allowOther: true,
      status: "open",
      selected: [],
      at: "t",
    });
    renderWithProviders(
      <TestWorkbench
        projectId={projectId}
        postResult={vi.fn()}
        onRun={vi.fn()}
        busy={false}
        canRun
      />,
    );

    fireEvent.click(screen.getByTestId("testing-option-flows-other"));
    expect(screen.getByTestId("testing-other-flows")).toHaveFocus();

    fireEvent.click(screen.getByTestId("testing-option-flows-checkout"));
    fireEvent.click(screen.getByTestId("testing-confirm-flows"));
    expect(
      screen.getByTestId("testing-option-flows-other").parentElement,
    ).toHaveClass("opacity-50");
  });

  it("shows findings and lets the user mark one fixed", () => {
    useTestStudioStore.getState().upsertFindings(projectId, [
      {
        id: "f1",
        title: "Negative discount",
        severity: "high",
        kind: "unit",
        description: "d",
        evidence: ["t"],
        status: "open",
        at: "t",
      },
    ]);
    render();
    expect(screen.getByTestId("testing-finding-f1")).toHaveAttribute(
      "data-status",
      "open",
    );
    fireEvent.click(screen.getByTestId("testing-finding-fixed-f1"));
    expect(screen.getByTestId("testing-finding-f1")).toHaveAttribute(
      "data-status",
      "fixed",
    );
  });

  it("shows the coverage matrix per kind and the KT card state", () => {
    const store = useTestStudioStore.getState();
    store.upsertSuites(projectId, PLAN);
    store.addRun(projectId, {
      id: "r1",
      startedAt: "a",
      status: "done",
      suiteIds: ["unit", "perf"],
      triggeredBy: "agent",
      progress: {},
      report: reportFor(projectId, ["passed", "failed"]),
    });
    store.setKt(projectId, {
      status: "available",
      from: "store",
      commitSha: "abcdef123",
      pages: [
        {
          id: "p",
          title: "Pricing",
          path: ".neodevex/kt/pages/p.md",
          importance: "high",
        },
      ],
      exportedCommit: "abcdef123",
    });
    render();
    expect(screen.getByTestId("testing-matrix-unit")).toHaveAttribute(
      "data-state",
      "failed",
    );
    expect(screen.getByTestId("testing-matrix-unit")).toHaveTextContent(
      "vitest",
    );
    expect(screen.getByTestId("testing-matrix-performance")).toHaveAttribute(
      "data-state",
      "passed",
    );
    expect(screen.getByTestId("testing-matrix-accessibility")).toHaveAttribute(
      "data-state",
      "not_applicable",
    );
    expect(screen.getByTestId("testing-matrix-security")).toHaveAttribute(
      "data-state",
      "missing",
    );
    expect(screen.getByTestId("testing-kt")).toHaveAttribute(
      "data-status",
      "available",
    );
    expect(screen.getByTestId("testing-kt")).toHaveTextContent("Pricing");
    expect(screen.queryByTestId("testing-kt-generate")).not.toBeInTheDocument();
    // Export controls and a fix button on the failed suite.
    expect(screen.getByTestId("testing-export-md")).toBeInTheDocument();
    expect(screen.getByTestId("testing-fix-suite-unit")).toBeInTheDocument();
  });

  it("marks results kept from an earlier run, and shows run times in local time", () => {
    const store = useTestStudioStore.getState();
    store.upsertSuites(projectId, PLAN);
    const report = reportFor(projectId, ["passed"]);
    report.suites[1].carriedFrom = "run-before";
    for (const id of ["r1", "r2"])
      store.addRun(projectId, {
        id,
        startedAt: "a",
        status: "done",
        suiteIds: ["unit"],
        triggeredBy: "agent",
        progress: {},
        report,
      });
    render();

    expect(screen.getByTestId("testing-result-perf")).toHaveTextContent(
      "TESTING$CARRIED_SUITE",
    );
    expect(screen.getByTestId("testing-result-unit")).not.toHaveTextContent(
      "TESTING$CARRIED_SUITE",
    );
    expect(screen.getByTestId("testing-carried")).toHaveTextContent(
      "TESTING$CARRIED_NOTE",
    );
    const local = new Date("2026-10-30T10:05:00Z").toLocaleString("en", {
      dateStyle: "medium",
      timeStyle: "short",
    });
    expect(screen.getByTestId("testing-run-select")).toHaveTextContent(local);
    expect(screen.getByTestId("testing-run-history")).toHaveTextContent(local);
  });

  it("fills the matrix while a run is still going", () => {
    const store = useTestStudioStore.getState();
    const suite = (id: string, kind: SuitePlan["kind"]): SuitePlan => ({
      ...PLAN[0],
      id,
      kind,
      name: id,
    });
    store.upsertSuites(projectId, [
      suite("unit", "unit"),
      suite("api", "api"),
      suite("e2e-a", "e2e"),
      suite("e2e-b", "e2e"),
      suite("data", "data"),
      suite("audit", "security"),
      suite("axe", "accessibility"),
    ]);
    store.addRun(projectId, {
      id: "r1",
      startedAt: "a",
      status: "running",
      suiteIds: ["unit", "api", "e2e-a", "e2e-b", "data", "audit", "axe"],
      triggeredBy: "agent",
      progress: {
        unit: "passed",
        api: "failed",
        "e2e-a": "passed",
        "e2e-b": "pending",
        data: "pending",
        // Exit codes: what they found is judged when the run ends.
        audit: "passed",
        axe: "failed",
      },
    });
    render();

    const states = [
      "unit",
      "api",
      "e2e",
      "data",
      "security",
      "accessibility",
    ].map((kind) =>
      screen.getByTestId(`testing-matrix-${kind}`).getAttribute("data-state"),
    );
    expect(states).toEqual([
      "passed",
      "failed",
      "running",
      "planned",
      "running",
      "failed",
    ]);
  });

  it("names the button that folds the live log", () => {
    render();

    fireEvent.click(
      screen.getByRole("button", {
        name: "BUTTON$COLLAPSE_DETAILS: TESTING$LIVE_TITLE",
      }),
    );

    expect(
      screen.getByRole("button", {
        name: "BUTTON$EXPAND_DETAILS: TESTING$LIVE_TITLE",
      }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("names the button that opens a suite's details", () => {
    useTestStudioStore.getState().upsertSuites(projectId, PLAN);
    render();
    const row = within(screen.getByTestId("testing-suite-unit"));
    const button = row.getByRole("button", {
      name: "BUTTON$EXPAND_DETAILS: Vitest",
    });

    fireEvent.click(button);

    expect(
      row.getByRole("button", { name: "BUTTON$COLLAPSE_DETAILS: Vitest" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  describe("kinds judged by findings instead of tests", () => {
    const AUDIT: SuitePlan = {
      id: "audit",
      kind: "security",
      name: "Dependency audit",
      command: "npm audit --json",
      results: [{ path: "audit.json", format: "npm_audit" }],
      origin: "agent",
    };

    function showAudit(severities: ("critical" | "low")[]) {
      const store = useTestStudioStore.getState();
      store.upsertSuites(projectId, [AUDIT]);
      const report = buildReport({
        runId: "run-audit",
        projectId,
        plan: [AUDIT],
        executed: ["audit"],
        status: {
          version: 1,
          runId: "r",
          startedAt: "a",
          finishedAt: "b",
          suites: [
            { id: "audit", status: "passed", exitCode: 0, artifacts: [] },
          ],
        },
        artifactsBySuite: {
          audit: [
            {
              path: "audit.json",
              format: "npm_audit",
              warnings: [],
              security: severities.map((severity, i) => ({
                id: `v${i}`,
                title: `Vulnerability ${i}`,
                severity,
                tool: "npm audit",
              })),
            },
          ],
        },
        gates: DEFAULT_GATES,
        trigger: "agent",
        startedAt: "2026-10-30T10:00:00Z",
        finishedAt: "2026-10-30T10:05:00Z",
      });
      store.addRun(projectId, {
        id: "run-audit",
        startedAt: "a",
        status: "done",
        suiteIds: ["audit"],
        triggeredBy: "agent",
        progress: {},
        report,
      });
      render();
    }

    it("does not call security passed when its gate failed, and counts findings, not tests", () => {
      showAudit(["critical", "low"]);

      const cell = screen.getByTestId("testing-matrix-security");
      expect(cell).toHaveAttribute("data-state", "failed");
      expect(cell).toHaveTextContent("TESTING$FINDINGS_COUNT");
      const row = screen.getByTestId("testing-result-audit");
      expect(row).toHaveAttribute("data-status", "failed");
      expect(row).toHaveTextContent("TESTING$FINDINGS_COUNT");
      expect(row).not.toHaveTextContent("TESTING$SUITE_COUNTS");
    });

    it("keeps security passed when every finding is below the gate", () => {
      showAudit(["low"]);

      expect(screen.getByTestId("testing-matrix-security")).toHaveAttribute(
        "data-state",
        "passed",
      );
      expect(screen.getByTestId("testing-result-audit")).toHaveAttribute(
        "data-status",
        "passed",
      );
    });
  });

  it("shows mutation as planned through prove, even when the plan says no suite applies", () => {
    const store = useTestStudioStore.getState();
    store.upsertSuites(projectId, [
      PLAN[0],
      {
        id: "mut",
        kind: "mutation",
        name: "Mutation",
        command: "",
        results: [],
        origin: "agent",
        notApplicable: "proven with prove",
      },
    ]);
    render();

    const cell = screen.getByTestId("testing-matrix-mutation");
    expect(cell).toHaveAttribute("data-state", "planned");
    expect(cell).toHaveTextContent("prove");
  });

  it("names the real runner in the matrix, not the setup before it", () => {
    useTestStudioStore.getState().upsertSuites(projectId, [
      {
        ...PLAN[0],
        command:
          "mkdir -p .neotest/results && node --test --test-reporter=junit",
      },
    ]);
    render();
    expect(screen.getByTestId("testing-matrix-unit")).toHaveTextContent(
      "node --test",
    );
    expect(screen.getByTestId("testing-matrix-unit")).not.toHaveTextContent(
      "mkdir",
    );
  });

  it("renders a studio-authored triage card with translated options and posts the answer", () => {
    const postResult = vi.fn();
    useTestStudioStore.getState().askQuestion(projectId, {
      id: "triage-r1",
      askedBy: "studio",
      title: "2 failed",
      titleKey: "TESTING$TRIAGE_TITLE",
      values: { failed: 2, gates: 1, run: "r1", failures: "x" },
      kind: "single",
      options: [
        {
          id: "fix_app",
          label: "Fix the application",
          labelKey: "TESTING$TRIAGE_FIX_APP",
          recommended: true,
        },
        {
          id: "findings_only",
          label: "Findings",
          labelKey: "TESTING$TRIAGE_FINDINGS_ONLY",
        },
      ],
      allowOther: true,
      status: "open",
      selected: [],
      at: "t",
    });
    renderWithProviders(
      <TestWorkbench
        projectId={projectId}
        postResult={postResult}
        onRun={vi.fn()}
        busy={false}
        canRun
      />,
    );
    fireEvent.click(screen.getByTestId("testing-option-triage-r1-fix_app"));
    fireEvent.click(screen.getByTestId("testing-confirm-triage-r1"));
    expect(postResult).toHaveBeenCalledWith(
      expect.stringContaining('"selected":["fix_app"]'),
    );
    expect(postResult).toHaveBeenCalledWith(
      expect.stringContaining('"asked_by":"studio"'),
    );
  });

  it("asks Neo to fix a finding through a receipt", () => {
    const postResult = vi.fn();
    useTestStudioStore.getState().upsertFindings(projectId, [
      {
        id: "f1",
        title: "Bug",
        severity: "high",
        kind: "unit",
        description: "d",
        file: "src/a.js",
        line: 3,
        evidence: ["t"],
        status: "open",
        at: "t",
      },
    ]);
    renderWithProviders(
      <TestWorkbench
        projectId={projectId}
        postResult={postResult}
        onRun={vi.fn()}
        busy={false}
        canRun
      />,
    );
    fireEvent.click(screen.getByTestId("testing-finding-fix-f1"));
    expect(postResult).toHaveBeenCalledWith(
      expect.stringContaining('"status":"fix_requested"'),
    );
    expect(postResult).toHaveBeenCalledWith(
      expect.stringContaining('"finding_id":"f1"'),
    );
  });

  // BF-413 (same blind spot as Neo ME): a model call that never answers left
  // only the rotating "thinking" phrase on screen for up to half an hour.
  it("says what the agent waits on after five quiet minutes of thinking", () => {
    vi.useFakeTimers();
    useConversationStateStore.setState({
      execution_status: ExecutionStatus.RUNNING,
    });
    try {
      render();
      expect(
        screen.queryByTestId("testing-quiet-notice"),
      ).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(5 * 60_000 + 1_000);
      });

      expect(screen.getByTestId("testing-quiet-notice")).toHaveAttribute(
        "data-waiting-on",
        "model",
      );
    } finally {
      useConversationStateStore.setState({ execution_status: null });
      vi.useRealTimers();
    }
  });
});
