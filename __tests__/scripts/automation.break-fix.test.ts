// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recoveryDelaySeconds } from "../../scripts/automation-run-recovery.mjs";
import { scopeTriggerToRepo } from "../../scripts/automation-event-trigger.mjs";
import { pruneAutomationRuns } from "../../scripts/prune-automation-runs.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("break-fix: automation run recovery delay", () => {
  it.each([
    ["Retry-After: 120", 120],
    ["RateLimitError: Rate limit reached. Please try again in 90s.", 90],
    ["429 Too Many Requests, retry after 75 seconds", 75],
  ])("waits at least the provider-advised delay for %j", (detail, advised) => {
    // Act
    const delay = recoveryDelaySeconds(detail, 0);

    // Assert -- resuming earlier burns one of only MAX_ATTEMPTS (2) retries
    expect(delay).toBeGreaterThanOrEqual(advised);
  });
});

describe("break-fix: trigger scoping", () => {
  it("still scopes a trigger whose filter merely mentions repository.full_name", () => {
    // Arrange -- an org-wide exclusion, not a repository scope
    const automation = {
      trigger: {
        type: "event",
        source: "github",
        on: "push",
        filter: "repository.full_name != 'acme/legacy'",
      },
      preset_metadata: { repos: [{ url: "https://github.com/acme/api" }] },
    };

    // Act
    const scoped = scopeTriggerToRepo(automation);

    // Assert -- otherwise it fires for every other repo the bridge watches
    expect(scoped?.filter).toContain("repository.full_name == 'acme/api'");
  });
});

describe("break-fix: prune automation runs", () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("keeps a run folder whose nested files were modified in the last 24 h", () => {
    // Arrange
    const now = Date.now();
    root = mkdtempSync(join(tmpdir(), "prune-bf-"));
    const run = join(root, "run-1");
    mkdirSync(join(run, "repo", "src"), { recursive: true });
    writeFileSync(join(run, "repo", "src", "app.ts"), "edited an hour ago");
    const old = new Date(now - 5 * DAY_MS);
    utimesSync(run, old, old);

    // Act
    const result = pruneAutomationRuns({ dir: root, retentionDays: 3, now });

    // Assert
    expect(result.removed).toBe(0);
    expect(existsSync(join(run, "repo", "src", "app.ts"))).toBe(true);
  });
});
