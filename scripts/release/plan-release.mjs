#!/usr/bin/env node
/**
 * Decides what the daily release has to deploy: which of the hosted parts
 * changed since the commit each one last went live with. Those commits are the
 * moving tags `deployed/<target>`; a tag moves only after its deploy was confirmed, so a failed one is retried
 * by the next release. Used by .github/workflows/daily-release.yml.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEPLOY_TARGETS = [
  "site",
  "case-studies",
  "agent-server",
  "deepwiki",
];

/** Everything docker/Dockerfile copies into the agent-server image. */
const AGENT_SERVER_PATHS =
  /^(docker\/|scripts\/|config\/|tools\/|vendor\/agentops\/|fly\.agent-server\.toml$|package\.json$|package-lock\.json$)/;
const AGENT_SERVER_IGNORED = /^scripts\/release\//;
const CASE_STUDIES_PATHS = /^case-studies\/site\//;
const DEEPWIKI_PATHS = /^vendor\/deepwiki-open\//;

/**
 * Paths that cannot change the hosted site. Anything not listed counts as a
 * site change: an unneeded release costs little, a missed one hides a fix.
 */
const NOT_SITE_PATHS =
  /^(\.agents\/|\.github\/|\.openhands\/|__tests__\/|tests\/|case-studies\/|docker\/|docs\/|electron\/|examples\/|marketing\/|specs\/|supabase\/|tools\/|vendor\/deepwiki-open\/|scripts\/(release|agentops)\/|fly\.[^/]*toml$|[^/]*\.md$)/;

/** Whether a target needs a deploy for these changed files. */
export function needsDeploy(target, files) {
  switch (target) {
    case "site":
      return files.some((file) => !NOT_SITE_PATHS.test(file));
    case "case-studies":
      return files.some((file) => CASE_STUDIES_PATHS.test(file));
    case "agent-server":
      return files.some(
        (file) =>
          AGENT_SERVER_PATHS.test(file) && !AGENT_SERVER_IGNORED.test(file),
      );
    case "deepwiki":
      return files.some((file) => DEEPWIKI_PATHS.test(file));
    default:
      throw new Error(`Unknown deploy target: ${target}`);
  }
}

function changedSince(target, head) {
  try {
    return execFileSync(
      "git",
      ["diff", "--name-only", `refs/tags/deployed/${target}`, head],
      { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
    )
      .split("\n")
      .filter(Boolean);
  } catch {
    // No record of a deploy yet.
    return null;
  }
}

function main() {
  const head = process.argv[2] ?? "HEAD";
  for (const target of DEPLOY_TARGETS) {
    const files = changedSince(target, head);
    const deploy = files === null || needsDeploy(target, files);
    const line = `${target.replace("-", "_")}=${deploy}`;
    console.log(`${line} (${files?.length ?? "unknown"} files changed)`);
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
