import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ACTIVE_RUN_STATUSES,
  ACTIVE_RUN_STATUSES_QUERY,
  formatElapsed,
  formatRunElapsed,
  parseTimestamp,
} from "#/components/features/agentops/agentops-formatting";

describe("parseTimestamp", () => {
  const originalTz = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = "America/Chicago";
  });
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  // BF-239: old rows hold the agent-server's offset-less event time, which is
  // its local time. Read as UTC they were hours off next to zoned rows.
  it("reads an offset-less ISO timestamp in the local runtime's zone", () => {
    expect(parseTimestamp("2026-09-13T20:53:30.400286")).toBe(
      Date.UTC(2026, 8, 14, 1, 53, 30, 400),
    );
  });

  it("leaves zoned timestamps unchanged", () => {
    expect(parseTimestamp("2026-09-14T01:53:49.794Z")).toBe(
      Date.UTC(2026, 8, 14, 1, 53, 49, 794),
    );
    expect(parseTimestamp("2026-09-13T21:53:49-04:00")).toBe(
      Date.UTC(2026, 8, 14, 1, 53, 49),
    );
  });

  it("keeps elapsed time right across a naive start and a zoned end", () => {
    expect(
      formatElapsed("2026-09-13T20:52:55.122847", "2026-09-14T01:53:49.794Z"),
    ).toBe("55s");
  });
});

describe("ACTIVE_RUN_STATUSES", () => {
  it("excludes 'idle' and 'stuck', matching the collector's own isActiveStatus()", () => {
    // scripts/agentops/map-events.mjs's isActiveStatus() — the source of
    // summary.activeRuns on the Overview stat tile — is exactly these three
    // statuses. "idle" (session open, agent not working) is deliberately not
    // counted as active anywhere else, and "stuck" is a run the runtime has
    // halted for good, so this list shouldn't count either.
    expect(ACTIVE_RUN_STATUSES).toEqual([
      "running",
      "paused",
      "waiting_for_confirmation",
    ]);
    expect(ACTIVE_RUN_STATUSES).not.toContain("idle");
    expect(ACTIVE_RUN_STATUSES).not.toContain("stuck");
  });

  it("joins into the comma-separated query string both routes send", () => {
    expect(ACTIVE_RUN_STATUSES_QUERY).toBe(
      "running,paused,waiting_for_confirmation",
    );
  });
});

/**
 * Regression guard for the bug this constant fixed: agentops-overview.tsx and
 * agentops-live-runs.tsx each used to hardcode their own status list, and the
 * two silently drifted apart (Live Runs additionally included "idle"), so a
 * user saw a different run count on the Overview tile than clicking "View
 * all" into the full Live Runs page. Reading the source directly rather than
 * rendering both routes keeps this test cheap while still catching either
 * file going back to a local, independently-editable list.
 */
describe("agentops-overview and agentops-live-runs share one active-status list", () => {
  const overviewSource = readFileSync(
    resolve(__dirname, "../../../../src/routes/agentops-overview.tsx"),
    "utf-8",
  );
  const liveRunsSource = readFileSync(
    resolve(__dirname, "../../../../src/routes/agentops-live-runs.tsx"),
    "utf-8",
  );

  it("both import the shared ACTIVE_RUN_STATUSES_QUERY constant", () => {
    expect(overviewSource).toContain("ACTIVE_RUN_STATUSES_QUERY");
    expect(liveRunsSource).toContain("ACTIVE_RUN_STATUSES_QUERY");
  });

  it("neither route redefines its own local status list", () => {
    expect(overviewSource).not.toMatch(/const ACTIVE_STATUSES\s*=/);
    expect(liveRunsSource).not.toMatch(/const ACTIVE_STATUSES\s*=/);
  });
});

describe("formatRunElapsed", () => {
  const now = Date.UTC(2026, 11, 14, 12, 0, 0);
  const base = {
    startedAt: "2026-10-21T10:00:00.000Z",
    endedAt: null,
    updatedAt: "2026-10-21T10:05:30.000Z",
  };

  // Regression: a run paused 54 days ago showed "1296h 56m" and kept ticking.
  it("stops the clock of a paused run at its last recorded change", () => {
    expect(formatRunElapsed({ ...base, status: "paused" }, now)).toBe("5m 30s");
  });

  it("keeps a running run's clock going until now", () => {
    expect(formatRunElapsed({ ...base, status: "running" }, now)).toBe(
      formatElapsed(base.startedAt, null, now),
    );
    expect(formatRunElapsed({ ...base, status: "running" }, now)).not.toBe(
      "5m 30s",
    );
  });

  it("uses endedAt when the run has ended", () => {
    expect(
      formatRunElapsed(
        { ...base, status: "finished", endedAt: "2026-10-21T10:00:42Z" },
        now,
      ),
    ).toBe("42s");
  });

  // Regression: a chat that worked about a minute in two bursts was listed
  // as "52m 12s", because the wait between its messages was counted.
  it("shows the time the agent worked, not the time since the run was created", () => {
    expect(
      formatRunElapsed(
        {
          ...base,
          status: "finished",
          endedAt: "2026-10-21T10:52:12.000Z",
          activity: { ms: 62_000, since: null },
        },
        now,
      ),
    ).toBe("1m 2s");
  });

  it("adds the current stretch to the earlier ones while the agent works", () => {
    const run = {
      ...base,
      status: "running" as const,
      activity: { ms: 40_000, since: new Date(now - 5_000).toISOString() },
    };
    expect(formatRunElapsed(run, now)).toBe("45s");
    expect(formatRunElapsed(run, now + 1_000)).toBe("46s");
  });

  it("shows no time for an old ended run with no recorded work", () => {
    expect(
      formatRunElapsed(
        {
          ...base,
          status: "error",
          endedAt: "2026-10-22T05:33:00.000Z",
          llmCallCount: 0,
          toolCallCount: 0,
        },
        now,
      ),
    ).toBe("—");
  });
});
