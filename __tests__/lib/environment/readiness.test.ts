import { describe, expect, it } from "vitest";
import {
  computeReadiness,
  EMPTY_EVIDENCE,
  probesFromChecks,
  type ReadinessEvidence,
} from "#/lib/environment/requirements/readiness";
import { FEATURE_REQUIREMENTS } from "#/lib/environment/requirements/feature-requirements";
import { createEmptyProfile } from "#/lib/environment/types/profile";
import type { ProbeResult } from "#/lib/environment/types/probe";

const NOW = "2026-08-30T00:00:00.000Z";

function probe(ok: boolean): ProbeResult {
  return { ok, vantage: "edge", latencyMs: 1, checks: [], probedAt: NOW };
}

describe("readiness", () => {
  it("reports everything as unknown when nothing has been probed", () => {
    const report = computeReadiness(EMPTY_EVIDENCE, null, NOW);
    expect(report.blocking).toEqual([]);
    expect(report.degrading).toEqual([]);
    expect(report.unknown.length).toBeGreaterThan(0);
  });

  it("never presents an unchecked requirement as a failure", () => {
    // The distinction the whole screen rests on: "we did not look" and "it is
    // broken" must not render the same, or people learn to ignore red.
    const report = computeReadiness(EMPTY_EVIDENCE, null, NOW);
    const ids = new Set(report.blocking.map((item) => item.id));
    for (const item of report.unknown) expect(ids.has(item.id)).toBe(false);
  });

  it("scores a fully satisfied environment at 100", () => {
    const base = computeReadiness(EMPTY_EVIDENCE, null, NOW);
    const evidence: ReadinessEvidence = {
      probes: Object.fromEntries(
        base.unknown
          .filter((item) => item.node.kind !== "capability")
          .map((item) => [
            item.id.slice(item.id.indexOf(":") + 1),
            probe(true),
          ]),
      ),
      capabilities: {
        "source-control": "ok",
        "issue-tracker": "ok",
        llm: "ok",
        "vector-store": "ok",
        "object-storage": "ok",
        "relational-db": "ok",
      },
    };
    const report = computeReadiness(evidence, null, NOW);
    expect(report.blocking).toEqual([]);
    expect(report.score).toBe(100);
  });

  it("does not lower the score for what the app has no way to check", () => {
    // Deployment variables, host binaries and the like are only visible on
    // the machine itself; counting them made a healthy install score 28.
    const report = computeReadiness(
      {
        probes: Object.fromEntries(
          [
            "pg-extension:vector",
            "pg-extension:pg_cron",
            "pg-extension:pg_net",
            "deployment-defect:signup-domain-hardcoded",
          ].map((id) => [id, probe(true)]),
        ),
        capabilities: {
          "source-control": "ok",
          "issue-tracker": "ok",
          llm: "ok",
          "vector-store": "ok",
        },
      },
      null,
      NOW,
    );

    expect(report.score).toBe(100);
    expect(report.unknown.map((item) => item.node.kind)).toContain("env");
  });

  it("uses the newest recorded check, and never a platform egress check as proof about the agent host", () => {
    const row = (
      kind: string,
      id: string,
      ok: boolean,
      vantage: "edge" | "runtime" = "edge",
      detail?: string,
    ) => ({
      id: `${kind}-${id}`,
      kind,
      target: id,
      vantage,
      ok,
      latencyMs: 1,
      checks: [{ id, ok, labelKey: "x", detail }],
      remediation: null,
      createdAt: NOW,
    });

    const probes = probesFromChecks([
      row("pg-extensions", "vector", true),
      row("pg-extensions", "vector", false, "edge", "missing"),
      row("pg-extensions", "pg_net", false, "edge", "permission denied"),
      row("deployment-defects", "signup-domain-hardcoded", true),
      row("egress", "pypi.org", true),
      row("egress", "registry.npmjs.org", true, "runtime"),
    ]);

    expect(
      Object.fromEntries(Object.entries(probes).map(([k, v]) => [k, v.ok])),
    ).toEqual({
      "pg-extension:vector": true,
      "deployment-defect:signup-domain-hardcoded": true,
      "egress:registry.npmjs.org:443": true,
    });
  });

  it("weighs a blocking failure more heavily than a degrading one", () => {
    const capabilities = {
      "source-control": "missing",
      "issue-tracker": "ok",
      llm: "ok",
      "vector-store": "ok",
      "object-storage": "ok",
      "relational-db": "ok",
    } as const;

    const blockingReport = computeReadiness(
      { probes: {}, capabilities },
      null,
      NOW,
    );
    const cleanReport = computeReadiness(
      { probes: {}, capabilities: { ...capabilities, "source-control": "ok" } },
      null,
      NOW,
    );
    expect(blockingReport.score).toBeLessThan(cleanReport.score);
    expect(blockingReport.blocking.length).toBeGreaterThan(0);
  });

  it("treats a mirrored host as satisfied rather than missing", () => {
    // An air-gapped install that has mirrored npm has not failed the npm
    // requirement; reporting it as a blocker would bury the real problems
    // under a dozen false ones.
    const profile = createEmptyProfile("org", NOW);
    profile.network.mirrors = { "registry.npmjs.org": "nexus.corp/npm" };

    const withMirror = computeReadiness(EMPTY_EVIDENCE, profile, NOW);
    const mirrored = withMirror.unknown.find(
      (item) =>
        item.node.kind === "egress" && item.node.host === "registry.npmjs.org",
    );
    expect(mirrored).toBeUndefined();
  });

  it("does not put Fly container variables on a SaaS tenant's checklist", () => {
    const profile = createEmptyProfile("org", NOW);
    profile.mode = "saas";
    const report = computeReadiness(EMPTY_EVIDENCE, profile, NOW);
    const flyItems = [
      ...report.blocking,
      ...report.degrading,
      ...report.unknown,
    ].filter((item) => item.node.kind === "env" && item.node.scope === "fly");
    expect(flyItems).toEqual([]);
  });

  it("reports every evaluated requirement, not just the failing ones", () => {
    // The three buckets between them omit satisfied, not-applicable and
    // unsatisfied-but-optional requirements, so a per-requirement screen that
    // reads only those cannot tell "passing" from "never mentioned".
    const report = computeReadiness(EMPTY_EVIDENCE, null, NOW);
    const expected = FEATURE_REQUIREMENTS.reduce(
      (total, feature) => total + feature.requires.length,
      0,
    );
    expect(report.items).toHaveLength(expected);
    expect(new Set(report.items.map((item) => item.id)).size).toBe(expected);
    for (const bucket of [report.blocking, report.degrading, report.unknown]) {
      for (const item of bucket) expect(report.items).toContain(item);
    }
  });

  it("keeps a not-applicable requirement in items so a row can say so", () => {
    const profile = createEmptyProfile("org", NOW);
    profile.mode = "saas";
    const report = computeReadiness(EMPTY_EVIDENCE, profile, NOW);
    const fly = report.items.filter(
      (item) => item.node.kind === "env" && item.node.scope === "fly",
    );
    expect(fly.length).toBeGreaterThan(0);
    for (const item of fly) expect(item.status).toBe("not-applicable");
  });

  it("drops the inbound requirement once polling is in use", () => {
    const profile = createEmptyProfile("org", NOW);
    profile.network.inbound.pollingFallback = true;
    const report = computeReadiness(EMPTY_EVIDENCE, profile, NOW);
    const inbound = [
      ...report.blocking,
      ...report.degrading,
      ...report.unknown,
    ].filter((item) => item.node.kind === "inbound");
    expect(inbound).toEqual([]);
  });
});
