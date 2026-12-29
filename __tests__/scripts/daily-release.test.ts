// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { needsDeploy } from "../../scripts/release/plan-release.mjs";

const root = path.join(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf-8");

describe("needsDeploy", () => {
  it.each([
    ["src/routes/home.tsx", { site: true, server: false, deepwiki: false }],
    ["netlify.toml", { site: true, server: false, deepwiki: false }],
    ["package-lock.json", { site: true, server: true, deepwiki: false }],
    ["docker/entrypoint.sh", { site: false, server: true, deepwiki: false }],
    [
      "vendor/deepwiki-open/api/main.py",
      { site: false, server: false, deepwiki: true },
    ],
    ["AGENTS.md", { site: false, server: false, deepwiki: false }],
    ["__tests__/a.test.ts", { site: false, server: false, deepwiki: false }],
    [
      "scripts/release/plan-release.mjs",
      { site: false, server: false, deepwiki: false },
    ],
    // Unknown paths release the site rather than hide a change.
    ["something-new/file.ts", { site: true, server: false, deepwiki: false }],
  ])("%s", (file, expected) => {
    expect({
      site: needsDeploy("site", [file]),
      server: needsDeploy("agent-server", [file]),
      deepwiki: needsDeploy("deepwiki", [file]),
    }).toEqual(expected);
  });

  it("has nothing to do when nothing changed", () => {
    expect(needsDeploy("site", [])).toBe(false);
  });
});

describe.skipIf(process.platform === "win32")(
  "netlify.toml ignore command",
  () => {
    const ignore = read("netlify.toml").match(/^ {2}ignore = "(.*)"$/m)?.[1];
    let repo: string;
    beforeEach(() => {
      repo = mkdtempSync(path.join(tmpdir(), "neo-release-"));
      execFileSync("git", ["init", "-q"], { cwd: repo });
    });
    afterEach(() => rmSync(repo, { recursive: true, force: true }));

    const SKIPPED = 0;
    const BUILT = 1;
    it.each([
      ["chore(site-release): 2026-12-16", BUILT],
      ["fix(chat): keep the reason for a failed run", SKIPPED],
      ["docs: explain chore(site-release): markers", SKIPPED],
    ])("%s", (subject, expected) => {
      execFileSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          "commit",
          "-q",
          "--allow-empty",
          "-m",
          subject,
        ],
        { cwd: repo },
      );

      const result = spawnSync("sh", ["-c", ignore ?? ""], { cwd: repo });

      expect(result.status).toBe(expected);
    });
  },
);

describe("release workflows", () => {
  it("deploys the servers only with a release or by hand, never on a push", () => {
    const fly = parse(read(".github/workflows/fly-deploy.yml"));

    expect(Object.keys(fly.on).sort()).toEqual([
      "workflow_call",
      "workflow_dispatch",
    ]);
  });

  it("publishes to Vercel only through the daily release", () => {
    const vercel = JSON.parse(read("vercel.json"));
    const { jobs } = parse(read(".github/workflows/daily-release.yml"));
    const publish = jobs.site.steps.find(
      (step: { name?: string }) => step.name === "Publish to Vercel",
    );

    expect(vercel.git.deploymentEnabled).toBe(false);
    expect(publish.run).toContain("deploy --prod");
    expect(vercel.buildCommand).toContain("release.txt");
  });

  it("ships the site and the agent server even when DeepWiki fails", () => {
    const { jobs } = parse(read(".github/workflows/daily-release.yml"));

    expect(jobs.site.needs).not.toContain("deepwiki");
    expect(jobs.servers.with.deepwiki).toBeUndefined();
    expect(jobs.deepwiki.with).toMatchObject({ deepwiki: true });
    expect(jobs.deepwiki.with.agent_server).toBeUndefined();
  });

  it("installs adalflow from a pinned commit, not from quarantined PyPI", () => {
    const lock = read("vendor/deepwiki-open/api/poetry.lock");
    const entry = lock.slice(
      lock.indexOf('name = "adalflow"'),
      lock.indexOf("[[package]]", lock.indexOf('name = "adalflow"')),
    );

    expect(entry).toContain('type = "git"');
    expect(entry).toMatch(/resolved_reference = "[0-9a-f]{40}"/);
    expect(entry).toContain('version = "1.1.3"');
  });

  it("keeps the security headers of the previous host", () => {
    const vercel = JSON.parse(read("vercel.json"));
    const csp = vercel.headers[0].headers.find(
      (header: { key: string }) => header.key === "Content-Security-Policy",
    );

    expect(read("netlify.toml")).toContain(csp.value);
  });
});
