/**
 * Builds the normalized TestReport from the plan, the harness status and the
 * parsed artifacts; computes the trend against the previous report; renders
 * the Markdown the project keeps on disk.
 *
 * @spec NT-004 — Parsing is the studio's job
 * @spec NT-006 — Report, always present
 */
import type {
  CoverageSummary,
  GateRule,
  HarnessStatus,
  MutationProof,
  MutationSummary,
  ParsedArtifact,
  SuitePlan,
  SuiteResult,
  TestCase,
  TestKind,
  TestReport,
  TrendDelta,
} from "./model";
import {
  EMPTY_COUNTS,
  KIND_LABELS,
  TEST_KINDS,
  addCounts,
  countCases,
  hasResult,
  metric,
  passRate,
  round,
  worstPerf,
} from "./model";
import { isRunnableSuite } from "./command";
import { evaluateGates, suiteVerdict } from "./gates";

export const REPORT_VERSION = 1;
const MAX_CASES_PER_SUITE = 400;
const MAX_TAIL = 2000;

function mergeCoverage(parts: CoverageSummary[]): CoverageSummary | undefined {
  if (parts.length === 0) return undefined;
  if (parts.length === 1) return parts[0];
  const sum = (
    pick: (
      c: CoverageSummary,
    ) => { covered: number; total: number } | undefined,
  ) => {
    const present = parts
      .map(pick)
      .filter((m): m is { covered: number; total: number } => !!m);
    if (present.length === 0) return undefined;
    return metric(
      present.reduce((a, m) => a + m.covered, 0),
      present.reduce((a, m) => a + m.total, 0),
    );
  };
  return {
    lines: sum((c) => c.lines) ?? metric(0, 0),
    branches: sum((c) => c.branches),
    functions: sum((c) => c.functions),
    statements: sum((c) => c.statements),
    hotspots: parts
      .flatMap((c) => c.hotspots)
      .sort((a, b) => b.uncoveredLines - a.uncoveredLines)
      .slice(0, 10),
    source: parts[0].source,
  };
}

/** The code a run saw: its working tree when hashed, else its commit. */
const codeOf = (run: { treeHash?: string; commit?: string } | null) =>
  run?.treeHash ?? run?.commit;

/** Flaky across runs: a case that passed and failed on the same commit. */
export function flakyAcrossRuns(
  current: TestReport,
  previous: TestReport | undefined,
): TestCase[] {
  const flaky = current.suites.flatMap((s) =>
    s.cases.filter((c) => c.status === "flaky"),
  );
  // An uncommitted fix must not read as flakiness, so only results of this
  // very code count, including those the previous report carried itself.
  const code = codeOf(current);
  if (!previous || !code) return flaky;
  // Two suites may both have a "health ok"; only the same suite's compares.
  const keyOf = (s: SuiteResult, c: TestCase) => `${s.id} ${c.id}`;
  const prevByKey = new Map(
    previous.suites
      .filter(
        (s) => (s.carriedFrom ? s.carriedCode : codeOf(previous)) === code,
      )
      .flatMap((s) => s.cases.map((c) => [keyOf(s, c), c.status] as const)),
  );
  const flipsSeen = new Set<string>();
  for (const suite of current.suites.filter((s) => !s.carriedFrom)) {
    for (const c of suite.cases) {
      const before = prevByKey.get(keyOf(suite, c));
      if (!before || c.status === "flaky" || c.status === "skipped") continue;
      const flipped =
        (before === "passed" &&
          (c.status === "failed" || c.status === "error")) ||
        ((before === "failed" || before === "error") && c.status === "passed");
      if (flipped && !flipsSeen.has(keyOf(suite, c))) {
        flipsSeen.add(keyOf(suite, c));
        flaky.push({
          ...c,
          retries: c.retries,
          message:
            c.message ?? `was ${before} in the previous run on the same commit`,
        });
      }
    }
  }
  return flaky;
}

/** With every case; buildReport trims them once all is counted. */
export function buildSuiteResult(
  plan: SuitePlan,
  status: HarnessStatus["suites"][number] | undefined,
  artifacts: ParsedArtifact[],
): SuiteResult {
  const cases = artifacts.flatMap((a) => a.cases ?? []);
  const coverage = mergeCoverage(
    artifacts.map((a) => a.coverage).filter((c): c is CoverageSummary => !!c),
  );
  const perf = artifacts.flatMap((a) => a.perf ?? []);
  const checks = artifacts.flatMap((a) => a.checks ?? []);
  const security = artifacts.flatMap((a) => a.security ?? []);
  const accessibility = artifacts.flatMap((a) => a.accessibility ?? []);
  const mutation = artifacts.map((a) => a.mutation).find(Boolean);
  const parsedSomething =
    cases.length > 0 ||
    !!coverage ||
    perf.length > 0 ||
    // A scan that found nothing has an empty list; an unread one has none.
    artifacts.some((a) => a.checks ?? a.security ?? a.accessibility) ||
    !!mutation;
  const warnings = [
    ...artifacts.flatMap((a) => a.warnings),
    ...(status?.artifacts
      .filter((a) => a.missing)
      .map((a) => `${a.path}: not produced`) ?? []),
  ];
  let runStatus = status?.status ?? "pending";
  // A green exit code with failed cases in the artifact is still a failure.
  if (
    runStatus === "passed" &&
    cases.some((c) => c.status === "failed" || c.status === "error")
  ) {
    runStatus = "failed";
  }
  return {
    id: plan.id,
    kind: plan.kind,
    name: plan.name,
    command: plan.command,
    status: runStatus,
    exitCode: status?.exitCode,
    durationMs: status?.durationMs,
    counts: countCases(cases),
    cases,
    exitCodeOnly: !parsedSomething && !!status && status.status !== "pending",
    coverage,
    perf: perf.length ? perf : undefined,
    checks: checks.length ? checks : undefined,
    security: artifacts.some((a) => a.security) ? security : undefined,
    accessibility: artifacts.some((a) => a.accessibility)
      ? accessibility
      : undefined,
    mutation,
    stdoutTail: status?.stdoutTail?.slice(-MAX_TAIL),
    stderrTail: status?.stderrTail?.slice(-MAX_TAIL),
    warnings,
    origin: plan.origin,
  };
}

/** Bounds what is stored of a suite: failed cases first, then flaky ones. */
function trimCases(suite: SuiteResult, flaky: TestCase[]): SuiteResult {
  if (suite.cases.length <= MAX_CASES_PER_SUITE) return suite;
  const flakyIds = new Set(flaky.map((c) => c.id));
  const rank = (c: TestCase) => {
    if (c.status === "failed" || c.status === "error") return 0;
    return c.status === "flaky" || flakyIds.has(c.id) ? 1 : 2;
  };
  return {
    ...suite,
    cases: [...suite.cases]
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, MAX_CASES_PER_SUITE),
  };
}

/** What suites of one kind counted, in the unit their tool counts in. */
export type SuiteTally =
  | { unit: "tests" | "checks" | "mutants"; passed: number; total: number }
  | { unit: "findings" | "scenarios"; total: number };

/** Null when nothing was counted: "0" would read as a result. */
export function tallyOf(suites: readonly SuiteResult[]): SuiteTally | null {
  const measured = suites.filter((s) => !s.exitCodeOnly);
  if (measured.length === 0) return null;
  const counts = measured.reduce((acc, s) => addCounts(acc, s.counts), {
    ...EMPTY_COUNTS,
  });
  if (counts.total > 0) {
    return {
      unit: "tests",
      passed: counts.passed,
      total: counts.total - counts.skipped,
    };
  }
  const findings = measured.flatMap((s) => [
    ...(s.security ?? []),
    ...(s.accessibility ?? []),
  ]);
  if (findings.length) return { unit: "findings", total: findings.length };
  const checks = measured.flatMap((s) => s.checks ?? []);
  if (checks.length) {
    return {
      unit: "checks",
      passed: checks.filter((c) => c.status === "pass").length,
      total: checks.length,
    };
  }
  const perf = measured.flatMap((s) => s.perf ?? []);
  if (perf.length) return { unit: "scenarios", total: perf.length };
  const mutation = measured.map((s) => s.mutation).find(Boolean);
  if (mutation)
    return { unit: "mutants", passed: mutation.killed, total: mutation.total };
  return measured.some((s) => s.security ?? s.accessibility)
    ? { unit: "findings", total: 0 }
    : null;
}

/** One proof per file and suite; a later one replaces the earlier. */
export function mergeProofs(proofs: MutationProof[]): MutationProof[] {
  return [
    ...new Map(proofs.map((p) => [`${p.suiteId} ${p.file}`, p])).values(),
  ];
}

function sumProofs(proofs: MutationProof[]): MutationSummary | undefined {
  if (proofs.length === 0) return undefined;
  const sum = proofs
    .map((p) => p.summary)
    .reduce((a, b) => ({
      total: a.total + b.total,
      killed: a.killed + b.killed,
      survived: a.survived + b.survived,
      timeout: a.timeout + b.timeout,
      noCoverage: a.noCoverage + b.noCoverage,
      survivors: [...a.survivors, ...b.survivors].slice(0, 50),
      source: b.source,
    }));
  const detectable = sum.killed + sum.survived + sum.timeout;
  return {
    ...sum,
    score:
      detectable > 0
        ? ((sum.killed + sum.timeout) / detectable) * 100
        : undefined,
  };
}

/**
 * The report's mutation result: a mutation suite that ran on this code, else
 * the proofs, else what a mutation suite said about earlier code.
 */
export function mutationOf(
  report: Pick<TestReport, "suites" | "proofs" | "treeHash" | "commit">,
): MutationSummary | undefined {
  const measured = report.suites.filter((s) => s.mutation);
  const current = measured.find(
    (s) => !s.carriedFrom || s.carriedCode === codeOf(report),
  );
  return (
    current?.mutation ?? sumProofs(report.proofs ?? []) ?? measured[0]?.mutation
  );
}

/**
 * The report without the results it carried: what this run itself measured.
 * Unchanged when nothing was carried.
 */
export function ownResults(report: TestReport): TestReport {
  const suites = report.suites.filter((s) => !s.carriedFrom);
  if (suites.length === report.suites.length) return report;
  const own: TestReport = {
    ...report,
    suites,
    proofs: report.proofs?.filter((p) =>
      suites.some((s) => s.id === p.suiteId),
    ),
    flaky: report.flaky.filter((f) =>
      suites.some(
        (s) =>
          f.id === retriedCaseId(s.id) || s.cases.some((c) => c.id === f.id),
      ),
    ),
    ...combineSuites(suites),
  };
  own.counts.flaky = own.flaky.length;
  own.mutation = mutationOf(own);
  return own;
}

/** Stands for a whole suite in the flaky list: the retry reruns all of it. */
const retriedCaseId = (suiteId: string) => `retried:${suiteId}`;

/** Suites that failed and then passed without any change to the code. */
function flakyFromRetries(
  plan: SuitePlan[],
  suites: SuiteResult[],
  status: HarnessStatus | null,
): TestCase[] {
  return suites.flatMap((suite) => {
    const retries = status?.suites.find((s) => s.id === suite.id)?.retries ?? 0;
    if (suite.carriedFrom || retries === 0 || suite.status !== "passed")
      return [];
    return [
      {
        id: retriedCaseId(suite.id),
        name: plan.find((p) => p.id === suite.id)?.name ?? suite.id,
        status: "flaky" as const,
        retries,
        message: `failed, then passed on attempt ${retries + 1} with no change to the code`,
      },
    ];
  });
}

/** What the suites of a report add up to. */
function combineSuites(suites: SuiteResult[]) {
  return {
    counts: suites.reduce((acc, s) => addCounts(acc, s.counts), {
      ...EMPTY_COUNTS,
    }),
    coverage: mergeCoverage(
      suites.map((s) => s.coverage).filter((c): c is CoverageSummary => !!c),
    ),
    perf: suites.flatMap((s) => s.perf ?? []),
    checks: suites.flatMap((s) => s.checks ?? []),
    security: suites.flatMap((s) => s.security ?? []),
    accessibility: suites.flatMap((s) => s.accessibility ?? []),
  };
}

/** The last finished result of a suite, marked with the run that made it. */
function carry(
  plan: SuitePlan,
  earlier: TestReport[],
): { suite: SuiteResult; flaky: TestCase[] } | undefined {
  for (const report of [...earlier].reverse()) {
    const found = report.suites.find(
      (s) => s.id === plan.id && s.kind === plan.kind && hasResult(s.status),
    );
    if (found) {
      return {
        suite: {
          ...found,
          name: plan.name,
          carriedFrom: found.carriedFrom ?? report.runId,
          carriedCode: found.carriedFrom ? found.carriedCode : codeOf(report),
          // Kept once, on the run that produced them.
          stdoutTail: undefined,
          stderrTail: undefined,
        },
        flaky: report.flaky.filter(
          (f) =>
            f.id === retriedCaseId(found.id) ||
            found.cases.some((c) => c.id === f.id),
        ),
      };
    }
  }
  return undefined;
}

export function computeTrend(
  current: TestReport,
  previous: TestReport | undefined,
): TrendDelta | undefined {
  if (!previous) return undefined;
  const d = (a: number | undefined, b: number | undefined) =>
    a !== undefined && b !== undefined ? round(a - b, 2) : undefined;
  const p95 = (r: TestReport) => worstPerf(r.perf, "p95Ms");
  return {
    passRate: d(passRate(current.counts), passRate(previous.counts)),
    lineCoverage: d(current.coverage?.lines.pct, previous.coverage?.lines.pct),
    p95Ms: d(p95(current), p95(previous)),
    failed:
      current.counts.failed +
      current.counts.error -
      (previous.counts.failed + previous.counts.error),
    flaky: current.counts.flaky - previous.counts.flaky,
    findings:
      current.security.length +
      current.accessibility.length -
      (previous.security.length + previous.accessibility.length),
  };
}

export interface BuildReportInput {
  runId: string;
  projectId: string;
  plan: SuitePlan[];
  /** Suites this run was asked to execute (ids). */
  executed: string[];
  status: HarnessStatus | null;
  artifactsBySuite: Record<string, ParsedArtifact[]>;
  gates: GateRule[];
  previous?: TestReport;
  /**
   * Every earlier report, oldest first (default: `previous`). Suites this run
   * did not finish keep their last result from here.
   */
  earlier?: TestReport[];
  trigger: TestReport["trigger"];
  startedAt: string;
  finishedAt: string;
}

export function buildReport(input: BuildReportInput): TestReport {
  const earlier = input.earlier ?? (input.previous ? [input.previous] : []);
  const carriedFlaky: TestCase[] = [];
  const unfinished: string[] = [];
  const suites: SuiteResult[] = [];
  for (const p of input.plan.filter(isRunnableSuite)) {
    const asked = input.executed.includes(p.id);
    const harness = input.status?.suites.find((s) => s.id === p.id);
    const finished = asked && hasResult(harness?.status);
    const carried = finished ? undefined : carry(p, earlier);
    if (carried) {
      suites.push(carried.suite);
      carriedFlaky.push(...carried.flaky);
      if (asked) {
        unfinished.push(
          `${p.name}: did not finish in this run; its last results are kept`,
        );
      }
    } else if (asked) {
      suites.push(
        buildSuiteResult(p, harness, input.artifactsBySuite[p.id] ?? []),
      );
    }
  }
  const code = codeOf(input.status);
  const outdated = suites.filter(
    (s) => s.carriedFrom && code && s.carriedCode !== code,
  );
  const sameCode = earlier.filter((r) => code && codeOf(r) === code);
  const ranKinds = new Set(
    suites.filter((s) => hasResult(s.status)).map((s) => s.kind),
  );
  const kindsNotRun = input.plan
    .filter((p) => !p.notApplicable && !ranKinds.has(p.kind))
    .map((p) => p.kind)
    .filter((k, i, arr) => arr.indexOf(k) === i);
  const report: TestReport = {
    version: REPORT_VERSION,
    runId: input.runId,
    projectId: input.projectId,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    commit: input.status?.commit,
    branch: input.status?.branch,
    treeHash: input.status?.treeHash,
    trigger: input.trigger,
    suites,
    ...combineSuites(suites),
    // A proof stays valid until the code changes.
    proofs: mergeProofs(sameCode.flatMap((r) => r.proofs ?? [])),
    flaky: [],
    gates: { verdict: "not_measured", results: [] },
    previousRunId: input.previous?.runId,
    kindsNotRun,
    warnings: [
      ...unfinished,
      ...(outdated.length
        ? [
            `Not re-run since the code changed, so these results are from earlier code: ${outdated.map((s) => s.name).join(", ")}`,
          ]
        : []),
      ...suites.flatMap((s) => s.warnings.map((w) => `${s.name}: ${w}`)),
    ],
  };
  // Reports stored before proofs were kept only have their sum, and the
  // newest one already includes the others.
  report.mutation =
    mutationOf(report) ?? sameCode.flatMap((r) => r.mutation ?? []).at(-1);
  report.flaky = [
    ...flakyAcrossRuns(report, input.previous),
    ...flakyFromRetries(input.plan, suites, input.status),
  ];
  report.flaky.push(
    ...carriedFlaky.filter((c) => !report.flaky.some((f) => f.id === c.id)),
  );
  report.counts = { ...report.counts, flaky: report.flaky.length };
  report.suites = suites.map((s) => trimCases(s, report.flaky));
  report.trend = computeTrend(report, input.previous);
  report.gates = evaluateGates(report, input.gates);
  return report;
}

/* ── Markdown ──────────────────────────────────────────────────────────── */

const pct = (v: number | undefined) =>
  v === undefined ? "—" : `${round(v, 1)}%`;
const ms = (v: number | undefined) =>
  v === undefined ? "—" : `${Math.round(v)} ms`;
const verdictWord: Record<TestReport["gates"]["verdict"], string> = {
  passed: "PASSED",
  failed: "FAILED",
  warned: "PASSED WITH WARNINGS",
  not_measured: "NOT MEASURED",
};

export function reportMarkdown(
  report: TestReport,
  projectName: string,
): string {
  const lines: string[] = [];
  lines.push(`# Test report — ${projectName}`);
  lines.push("");
  lines.push(
    `Run \`${report.runId}\` · ${report.finishedAt}${report.commit ? ` · commit ${report.commit.slice(0, 10)}` : ""}${report.branch ? ` (${report.branch})` : ""}`,
  );
  lines.push("");
  lines.push(`## Quality gate: ${verdictWord[report.gates.verdict]}`);
  lines.push("");
  for (const r of report.gates.results) {
    const mark =
      r.verdict === "passed"
        ? "✅"
        : r.verdict === "failed"
          ? "❌"
          : r.verdict === "warned"
            ? "⚠️"
            : "➖";
    lines.push(
      `- ${mark} ${r.rule.id}: ${r.rule.metric} ${r.rule.op} ${r.rule.threshold}${r.actual !== undefined ? ` (actual ${r.actual})` : r.verdict === "not_measured" ? " (not measured)" : ""}`,
    );
  }
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(`| Tests | Passed | Failed | Skipped | Flaky | Pass rate |`);
  lines.push(`|---|---|---|---|---|---|`);
  lines.push(
    `| ${report.counts.total} | ${report.counts.passed} | ${report.counts.failed + report.counts.error} | ${report.counts.skipped} | ${report.counts.flaky} | ${pct(passRate(report.counts))} |`,
  );
  lines.push("");
  if (report.coverage) {
    lines.push(
      `Coverage: lines ${pct(report.coverage.lines.pct)}${report.coverage.branches ? `, branches ${pct(report.coverage.branches.pct)}` : ""}${report.trend?.lineCoverage !== undefined ? ` (${report.trend.lineCoverage >= 0 ? "+" : ""}${report.trend.lineCoverage} pts vs previous)` : ""}`,
    );
    lines.push("");
  }
  lines.push("## Suites");
  lines.push("");
  lines.push("| Kind | Suite | Status | Tests | Failed | Duration |");
  lines.push("|---|---|---|---|---|---|");
  for (const s of report.suites) {
    const verdict = suiteVerdict(report, s);
    const gateNote =
      s.status === "passed" && verdict !== "passed" ? ` (gate ${verdict})` : "";
    lines.push(
      `| ${KIND_LABELS[s.kind]} | ${s.name} | ${s.status}${gateNote}${s.exitCodeOnly ? " (exit code only)" : ""}${s.carriedFrom ? ` (from ${s.carriedFrom})` : ""} | ${s.counts.total} | ${s.counts.failed + s.counts.error} | ${s.durationMs !== undefined ? `${Math.round(s.durationMs / 1000)} s` : "—"} |`,
    );
  }
  if (report.kindsNotRun.length) {
    lines.push("");
    lines.push(
      `Not run in this report: ${report.kindsNotRun.map((k: TestKind) => KIND_LABELS[k]).join(", ")}.`,
    );
  }
  const failures = report.suites.flatMap((s) =>
    s.cases
      .filter((c) => c.status === "failed" || c.status === "error")
      .map((c) => ({ s, c })),
  );
  if (failures.length) {
    lines.push("");
    lines.push("## Failures");
    lines.push("");
    for (const { s, c } of failures.slice(0, 50)) {
      lines.push(
        `- **${c.name}** (${s.name}${c.file ? `, ${c.file}${c.line ? `:${c.line}` : ""}` : ""})${c.message ? `: ${c.message.split("\n")[0]}` : ""}`,
      );
    }
  }
  if (report.flaky.length) {
    lines.push("");
    lines.push("## Flaky tests");
    lines.push("");
    for (const c of report.flaky.slice(0, 30))
      lines.push(`- ${c.name}${c.file ? ` (${c.file})` : ""}`);
  }
  if (report.perf.length) {
    lines.push("");
    lines.push("## Performance");
    lines.push("");
    lines.push("| Scenario | Requests | RPS | p50 | p95 | p99 | Errors |");
    lines.push("|---|---|---|---|---|---|---|");
    for (const p of report.perf) {
      lines.push(
        `| ${p.name} | ${p.requests} | ${p.rps !== undefined ? round(p.rps, 1) : "—"} | ${ms(p.p50Ms)} | ${ms(p.p95Ms)} | ${ms(p.p99Ms)} | ${pct(p.errorRate)} |`,
      );
    }
  }
  if (report.checks.length) {
    lines.push("");
    lines.push("## Data checks");
    lines.push("");
    const failed = report.checks.filter((c) => c.status !== "pass");
    lines.push(
      `${report.checks.length - failed.length} of ${report.checks.length} passed.`,
    );
    for (const c of failed.slice(0, 40)) {
      lines.push(
        `- ${c.status.toUpperCase()} [${c.severity}] ${c.dataset ? `${c.dataset}${c.column ? `.${c.column}` : ""}: ` : ""}${c.name}${c.unexpectedCount !== undefined ? ` (${c.unexpectedCount} unexpected)` : ""}`,
      );
    }
  }
  if (report.security.length) {
    lines.push("");
    lines.push("## Security");
    lines.push("");
    for (const f of report.security.slice(0, 40)) {
      lines.push(
        `- [${f.severity}] ${f.title}${f.package ? ` — ${f.package}${f.version ? `@${f.version}` : ""}` : ""}${f.fixedIn ? ` (fixed in ${f.fixedIn})` : ""}`,
      );
    }
  }
  if (report.accessibility.length) {
    lines.push("");
    lines.push("## Accessibility");
    lines.push("");
    for (const v of report.accessibility.slice(0, 40)) {
      lines.push(
        `- [${v.impact}] ${v.rule}: ${v.description} (${v.nodes} elements${v.page ? `, ${v.page}` : ""})`,
      );
    }
  }
  if (report.mutation) {
    lines.push("");
    lines.push("## Mutation");
    lines.push("");
    lines.push(
      `${report.mutation.killed} of ${report.mutation.total} mutants killed (score ${pct(report.mutation.score)}).`,
    );
    for (const s of report.mutation.survivors.slice(0, 20)) {
      lines.push(
        `- survived: ${s.file}${s.line ? `:${s.line}` : ""}${s.mutator ? ` (${s.mutator})` : ""}`,
      );
    }
  }
  if (report.coverage?.hotspots.length) {
    lines.push("");
    lines.push("## Least covered files");
    lines.push("");
    for (const h of report.coverage.hotspots)
      lines.push(
        `- ${h.file}: ${h.uncoveredLines} uncovered lines (${pct(h.pct)})`,
      );
  }
  if (report.warnings.length) {
    lines.push("");
    lines.push("## Warnings");
    lines.push("");
    for (const w of report.warnings.slice(0, 30)) lines.push(`- ${w}`);
  }
  lines.push("");
  lines.push(
    "_Generated by Neo Test. Numbers come from the runner artifacts, not from the agent._",
  );
  return `${lines.join("\n")}\n`;
}

/** One-line verdict for lists and receipts. */
export function reportHeadline(report: TestReport): string {
  const kinds = TEST_KINDS.filter((k) =>
    report.suites.some((s) => s.kind === k && hasResult(s.status)),
  ).map((k) => KIND_LABELS[k]);
  return `${verdictWord[report.gates.verdict]} · ${report.counts.passed}/${report.counts.total - report.counts.skipped} tests passed${report.coverage?.lines.pct !== undefined ? ` · ${pct(report.coverage.lines.pct)} lines` : ""}${kinds.length ? ` · ${kinds.join(", ")}` : ""}`;
}
