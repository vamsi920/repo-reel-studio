/**
 * Runs the real analyzer command (`buildAnalyzerCommand`) with the real
 * analyzer bundle from `public/codegraph-analyzer/` against throwaway
 * repositories, the way the agent-server sandbox runs it.
 */
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildAnalyzerCommand } from "#/lib/codegraph/analyzer-runner";

const ANALYZER_DIR = resolve(__dirname, "../../../public/codegraph-analyzer");

let root: string;

function write(repo: string, path: string, content: string) {
  const full = join(repo, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
}

function git(repo: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-C",
      repo,
      "-c",
      "user.email=t@example.com",
      "-c",
      "user.name=t",
      ...args,
    ],
    { encoding: "utf8" },
  ).trim();
}

function analyze(repo: string, commitSha: string) {
  const out = join(root, "out");
  const hints = join(root, "hints.json");
  writeFileSync(hints, "[]");
  execFileSync(
    "bash",
    [
      "-c",
      buildAnalyzerCommand({
        analyzerEntry: join(ANALYZER_DIR, "analyze.mjs"),
        repo,
        out,
        commitSha,
        workspaceId: "ws",
        repositoryId: "owner/sample@main",
        hints,
        grammars: join(ANALYZER_DIR, "grammars"),
      }),
    ],
    { cwd: repo, stdio: "pipe" },
  );
  const files = (
    JSON.parse(readFileSync(join(out, "search.json"), "utf8")) as string[][]
  )
    .filter((row) => row[2] === "file")
    .map((row) => row[3])
    .sort();
  const edges = readdirSync(join(out, "levels")).flatMap(
    (shard) =>
      (
        JSON.parse(readFileSync(join(out, "levels", shard), "utf8")) as {
          edges: { source: string; target: string }[];
        }
      ).edges,
  );
  return { files, edges };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "codegraph-snapshot-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("analyzer command", () => {
  it("graphs the commit it is labelled with, not files other jobs left in the folder", () => {
    const repo = join(root, "sample");
    mkdirSync(repo);
    git(repo, "init", "-q");
    write(
      repo,
      "lib/util.js",
      "function helper() { return 1 }\nmodule.exports = { helper }\n",
    );
    write(repo, "server.js", "function start() { return 2 }\n");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "init");
    const commitSha = git(repo, "rev-parse", "HEAD");
    // Left behind by another conversation in the shared repository folder.
    write(
      repo,
      "new-app/src/app.ts",
      "export function rewritten() { return 3 }\n",
    );
    rmSync(join(repo, "server.js"));

    const { files } = analyze(repo, commitSha);

    expect(files).toEqual(["lib/util.js", "server.js"]);
  });

  it("keeps a plain Node.js entry file and links its require() to the module", () => {
    const repo = join(root, "node-sample");
    mkdirSync(repo);
    git(repo, "init", "-q");
    write(
      repo,
      "index.js",
      [
        "var express = require('express')",
        "var routes = require('./routes')",
        "require('./setup')",
        "var app = express()",
        "app.get('/', function (request, response) { response.send(routes.hello()) })",
        "app.listen(5000, function () { console.log('running') })",
        "",
      ].join("\n"),
    );
    write(
      repo,
      "routes.js",
      "function hello() { return 'Hello' }\nmodule.exports = { hello }\n",
    );
    write(repo, "setup.js", "process.env.READY = '1'\n");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "init");

    const { files, edges } = analyze(repo, git(repo, "rev-parse", "HEAD"));

    expect(files).toEqual(["index.js", "routes.js", "setup.js"]);
    expect(edges).toContainEqual(
      expect.objectContaining({
        source: "file:index.js",
        target: "file:routes.js",
      }),
    );
    expect(edges).toContainEqual(
      expect.objectContaining({
        source: "file:index.js",
        target: "file:setup.js",
      }),
    );
  });

  it("still analyzes a folder that is not a git checkout", () => {
    const repo = join(root, "plain folder");
    write(repo, "main.py", "def run():\n    return 1\n");

    const { files } = analyze(repo, "not-a-commit");

    expect(files).toEqual(["main.py"]);
  });
});
