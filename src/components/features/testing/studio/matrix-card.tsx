import React from "react";
import { useTranslation } from "react-i18next";
import { Grid3x3 } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { isRunnableSuite, runnerOf } from "#/lib/testing/command";
import { isMeasuredKind, kindVerdict, suiteVerdict } from "#/lib/testing/gates";
import { tallyOf, type SuiteTally } from "#/lib/testing/report";
import type { TestProject } from "#/stores/test-studio-store";
import {
  KIND_LABELS,
  TEST_KINDS,
  hasResult,
  type TestKind,
  type TestReport,
} from "#/lib/testing/model";
import { useTallyLabel } from "./tally";

type CellState =
  | "missing"
  | "not_applicable"
  | "planned"
  | "passed"
  | "warned"
  | "failed"
  | "running";

interface Cell {
  state: CellState;
  tool?: string;
  tally?: SuiteTally;
}

const CELL_CLASS: Record<CellState, string> = {
  missing: "bg-[var(--border-color)] text-[var(--text-tertiary)]",
  not_applicable:
    "bg-[var(--background-secondary)] text-[var(--text-tertiary)]",
  planned: "bg-[var(--primary-bg-subtle)] text-[var(--primary-600)]",
  passed:
    "bg-[var(--success-50,rgba(21,128,61,0.12))] text-[var(--success-600,#15803d)]",
  warned:
    "bg-[var(--warning-50,rgba(180,83,9,0.12))] text-[var(--warning-600,#b45309)]",
  failed:
    "bg-[var(--danger-50,rgba(220,38,38,0.12))] text-[var(--danger-500,#dc2626)]",
  running:
    "bg-[var(--primary-bg-subtle)] text-[var(--primary-600)] animate-pulse",
};

const CELL_KEY: Record<CellState, I18nKey> = {
  missing: I18nKey.TESTING$MATRIX_MISSING,
  not_applicable: I18nKey.TESTING$NOT_APPLICABLE,
  planned: I18nKey.TESTING$MATRIX_PLANNED,
  passed: I18nKey.TESTING$MATRIX_PASSED,
  warned: I18nKey.TESTING$VERDICT_WARNED,
  failed: I18nKey.TESTING$MATRIX_FAILED,
  running: I18nKey.TESTING$RUNNING,
};

/** Without a mutation gate, what still counts as proven. */
const DEFAULT_MUTATION_SCORE = 60;

/**
 * Mutation is proven by the studio's own `prove` command, so it has a state
 * whether or not the plan lists a suite for it.
 */
function mutationState(
  project: TestProject,
  report: TestReport | undefined,
): Cell | null {
  const mutation = report?.mutation;
  if (report && mutation) {
    const gated = report.gates.results.some(
      (r) => r.rule.metric === "mutation_score",
    );
    return {
      state: gated
        ? kindVerdict(report, "mutation")
        : (mutation.score ?? 0) >= DEFAULT_MUTATION_SCORE
          ? "passed"
          : "failed",
      tool: mutation.source === "neotest_mutation" ? "prove" : mutation.source,
      tally: {
        unit: "mutants",
        passed: mutation.killed,
        total: mutation.total,
      },
    };
  }
  const hasCodeSuites = project.plan.some(
    (s) =>
      (s.kind === "unit" || s.kind === "integration") && isRunnableSuite(s),
  );
  return hasCodeSuites ? { state: "planned", tool: "prove" } : null;
}

/** One cell per kind: the plan, the latest result and the tool that ran. */
export function kindState(
  project: TestProject,
  kind: TestKind,
  report: TestReport | undefined,
): Cell {
  // A saved suite that calls a studio command never runs; it is proven
  // through prove, like a mutation kind without a suite.
  const suites = project.plan.filter(
    (s) => s.kind === kind && (s.notApplicable || isRunnableSuite(s)),
  );
  const applicable = suites.filter((s) => !s.notApplicable);
  if (applicable.length === 0) {
    const proven = kind === "mutation" ? mutationState(project, report) : null;
    return (
      proven ?? { state: suites.length === 0 ? "missing" : "not_applicable" }
    );
  }
  const progress =
    project.runs.find((r) => r.status === "running")?.progress ?? {};
  const live = applicable.flatMap((s) => progress[s.id] ?? []);
  if (live.includes("running")) return { state: "running" };
  const results = (report?.suites ?? []).filter((s) => s.kind === kind);
  const done = live.filter(hasResult);
  if (done.length) {
    // The report follows when the whole run ends; suites of this kind that
    // are not in it keep their last verdict.
    const others = report
      ? results
          .filter((s) => !(s.id in progress))
          .map((s) => suiteVerdict(report, s))
      : [];
    const failed =
      done.some((s) => s !== "passed") || others.includes("failed");
    return {
      state: failed
        ? "failed"
        : done.length < live.length || isMeasuredKind(kind)
          ? "running"
          : others.includes("warned")
            ? "warned"
            : "passed",
      tool: runnerOf(applicable[0].command),
    };
  }
  if (!report || results.length === 0)
    return { state: "planned", tool: runnerOf(applicable[0].command) };
  const verdicts = [
    kindVerdict(report, kind),
    ...results.map((s) => suiteVerdict(report, s)),
  ];
  return {
    state: verdicts.includes("failed")
      ? "failed"
      : verdicts.includes("warned")
        ? "warned"
        : "passed",
    tool: runnerOf(results[0].command),
    tally: tallyOf(results) ?? undefined,
  };
}

export function MatrixCard({
  project,
  report,
}: {
  project: TestProject;
  report?: TestReport;
}) {
  const { t } = useTranslation("openhands");
  const tallyLabel = useTallyLabel();
  const cells = TEST_KINDS.map((kind) => ({
    kind,
    ...kindState(project, kind, report),
  }));
  const covered = cells.filter((c) =>
    ["passed", "warned", "failed"].includes(c.state),
  ).length;
  const applicable = cells.filter((c) => c.state !== "not_applicable").length;
  return (
    <section
      data-testid="testing-matrix"
      className="ame-card flex flex-col gap-3 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="ame-eyebrow flex items-center gap-1">
          <Grid3x3 size={12} aria-hidden /> {t(I18nKey.TESTING$MATRIX_TITLE)}
        </span>
        <span className="text-xs text-[var(--text-tertiary)]">
          {t(I18nKey.TESTING$MATRIX_SUMMARY, { covered, total: applicable })}
        </span>
      </div>
      <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        {cells.map((cell) => (
          <li
            key={cell.kind}
            data-testid={`testing-matrix-${cell.kind}`}
            data-state={cell.state}
            className={cn(
              "flex flex-col gap-0.5 rounded-[var(--radius-sm)] px-2 py-1.5 text-[11px]",
              CELL_CLASS[cell.state],
            )}
          >
            <span className="font-semibold text-[var(--text-primary)]">
              {KIND_LABELS[cell.kind]}
            </span>
            <span>{t(CELL_KEY[cell.state])}</span>
            {cell.tool ? (
              <span className="truncate font-mono opacity-80">
                {cell.tool}
                {cell.tally ? ` · ${tallyLabel(cell.tally)}` : ""}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
