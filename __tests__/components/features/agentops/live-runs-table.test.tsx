import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { I18nKey } from "#/i18n/declaration";
import { LiveRunsTable } from "#/components/features/agentops/live-runs-table";
import type { AgentOpsRun } from "#/api/agentops-service/agentops-service.types";

const RUN: AgentOpsRun = {
  runId: "run-1",
  workspaceId: "/workspace/project",
  agentName: "agent",
  task: "Refactor the parser",
  status: "running",
  model: "anthropic/claude",
  phase: "code_edit",
  startedAt: "2026-01-01T00:00:00.000Z",
  endedAt: null,
  updatedAt: "2026-01-01T00:01:00.000Z",
  costUsd: 0.42,
  maxBudgetPerTask: null,
  tokens: {
    prompt: 1,
    completion: 1,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    total: 2,
  },
  toolCallCount: 3,
  llmCallCount: 2,
  errorCount: 0,
  artifacts: [],
};

function renderTable(runs: AgentOpsRun[], origin?: "history") {
  return render(
    <LiveRunsTable runs={runs} emptyMessage="no runs" origin={origin} />,
    {
      wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter>,
    },
  );
}

describe("LiveRunsTable", () => {
  it("gives every run a real link, so rows are reachable without a pointer", () => {
    renderTable([RUN]);

    // The row's onClick is pointer-only; without this link a keyboard user
    // cannot open a run at all.
    const link = screen.getByRole("link", { name: "Refactor the parser" });
    expect(link).toHaveAttribute("href", "/agentops/runs/run-1");
  });

  it("marks runs opened from History so the run page can link back there", () => {
    renderTable([RUN], "history");

    const link = screen.getByRole("link", { name: "Refactor the parser" });
    expect(link).toHaveAttribute("href", "/agentops/runs/run-1?from=history");
  });

  it("renders the empty message instead of a table when there are no runs", () => {
    renderTable([]);

    expect(screen.getByText("no runs")).toBeInTheDocument();
    expect(screen.queryByTestId("agentops-runs-table")).not.toBeInTheDocument();
  });

  // The phase can already be "completed" (the agent's finish call) when a run
  // is cancelled, fails or is picked up again.
  it.each([
    ["cancelled", I18nKey.AGENTOPS$STATUS_CANCELLED],
    ["error", I18nKey.AGENTOPS$STATUS_ERROR],
    ["stuck", I18nKey.AGENTOPS$STATUS_STUCK],
    ["running", I18nKey.AGENTOPS$STATUS_RUNNING],
  ] as const)(
    "does not claim a %s run is completed in the Progress column",
    (status, label) => {
      renderTable([{ ...RUN, status, phase: "completed" }]);

      const progress = screen.getByTestId("agentops-run-progress-run-1");
      expect(
        within(progress).queryByText(I18nKey.AGENTOPS$PHASE_COMPLETED),
      ).not.toBeInTheDocument();
      expect(within(progress).getByText(label)).toBeInTheDocument();
      expect(
        within(progress).getByTestId("agentops-run-progress-bar"),
      ).toHaveStyle({ width: "0%" });
    },
  );

  // BF-243: a run that had used tools and was then paused read "Planning".
  it("says a paused run is paused, with the bar where it stopped", () => {
    renderTable([{ ...RUN, status: "paused", phase: "planning" }]);

    const progress = screen.getByTestId("agentops-run-progress-run-1");
    expect(
      within(progress).getByText(I18nKey.AGENTOPS$STATUS_PAUSED),
    ).toBeInTheDocument();
    expect(
      within(progress).queryByText(I18nKey.AGENTOPS$PHASE_PLANNING),
    ).not.toBeInTheDocument();
    expect(
      within(progress).getByTestId("agentops-run-progress-bar"),
    ).toHaveStyle({ width: "13%" });
  });

  it("shows a finished run as completed", () => {
    renderTable([{ ...RUN, status: "finished", phase: "completed" }]);

    const progress = screen.getByTestId("agentops-run-progress-run-1");
    expect(
      within(progress).getByText(I18nKey.AGENTOPS$PHASE_COMPLETED),
    ).toBeInTheDocument();
    expect(
      within(progress).getByTestId("agentops-run-progress-bar"),
    ).toHaveStyle({ width: "100%" });
  });
});
