// @vitest-environment node
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const entrypoint = readFileSync(
  path.join(__dirname, "../../docker/entrypoint.sh"),
  "utf-8",
);

// From the cadence settings up to the server start, exactly as the image runs it.
const bootSetup = entrypoint.slice(
  entrypoint.indexOf("export AUTOMATION_SCHEDULER_INTERVAL_SECONDS="),
  entrypoint.indexOf("# The automation server uses uvicorn."),
);

const MODULES: Record<string, string> = {
  "openhands/__init__.py": "",
  "openhands/automation/__init__.py": "",
  "openhands/automation/scheduler.py": "POLL_INTERVAL_SECONDS = 60\n",
  "openhands/automation/models.py": [
    "class AutomationRunStatus:",
    "    RUNNING = 'RUNNING'",
    "class AutomationRun:",
    "    status = 'RUNNING'",
  ].join("\n"),
  "openhands/automation/dispatcher.py": [
    "async def _poll_pending_runs(session, batch_size):",
    "    return ['run'] * min(batch_size, session.pending)",
    "async def dispatch(session):",
    "    return await _poll_pending_runs(session, 10)",
  ].join("\n"),
  "sqlalchemy.py": [
    "class _Query:",
    "    def select_from(self, _): return self",
    "    def where(self, _): return self",
    "class func:",
    "    count = staticmethod(lambda: None)",
    "def select(_): return _Query()",
  ].join("\n"),
  // Stands in for the server: polls once and prints how many runs started.
  "uvicorn.py": [
    "import asyncio, os",
    "from openhands.automation import dispatcher",
    "class Result:",
    "    def scalar_one(self): return int(os.environ['RUNNING'])",
    "class Session:",
    "    pending = int(os.environ['PENDING'])",
    "    async def execute(self, _): return Result()",
    "def main(args):",
    "    print(len(asyncio.run(dispatcher.dispatch(Session()))))",
  ].join("\n"),
};

const hasPython = spawnSync("python3", ["--version"]).status === 0;

describe.skipIf(process.platform === "win32" || !hasPython)(
  "docker entrypoint automation run limit",
  () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(path.join(tmpdir(), "oh-automation-boot-"));
      for (const [file, source] of Object.entries(MODULES)) {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), source);
      }
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    const startedRuns = (
      memoryKb: number,
      running: number,
      env: Record<string, string> = {},
    ) => {
      const meminfo = path.join(dir, "meminfo");
      writeFileSync(meminfo, `MemTotal:       ${memoryKb} kB\n`);
      const result = spawnSync(
        "bash",
        [
          "-c",
          `set -euo pipefail\n${bootSetup}\npython3 -c "$AUTOMATION_SERVER_BOOT"`,
        ],
        {
          env: {
            NODE_ENV: "test",
            PATH: process.env.PATH ?? "",
            PYTHONPATH: dir,
            MEMINFO_FILE: meminfo,
            PENDING: "3",
            RUNNING: String(running),
            ...env,
          },
          encoding: "utf-8",
        },
      );
      expect(result.stderr).toBe("");
      return Number(result.stdout);
    };

    it.each([
      { host: "2 GB host, idle", memoryKb: 2_014_000, running: 0, started: 1 },
      { host: "2 GB host, busy", memoryKb: 2_014_000, running: 1, started: 0 },
      { host: "1 GB host, idle", memoryKb: 1_000_000, running: 0, started: 1 },
      { host: "8 GB host, busy", memoryKb: 8_140_000, running: 2, started: 2 },
    ])(
      "$host starts $started of 3 pending runs",
      ({ memoryKb, running, started }) => {
        expect(startedRuns(memoryKb, running)).toBe(started);
      },
    );

    it("shows people the public address for their webhooks", () => {
      writeFileSync(
        path.join(dir, "openhands/automation/webhook_router.py"),
        "def _build_webhook_url(org_id, source): return 'http://127.0.0.1'\n",
      );
      writeFileSync(
        path.join(dir, "uvicorn.py"),
        [
          "from openhands.automation import webhook_router",
          "def main(args): print(webhook_router._build_webhook_url('org', 'jira'), end='')",
        ].join("\n"),
      );
      const result = spawnSync(
        "bash",
        [
          "-c",
          `set -euo pipefail\n${bootSetup}\npython3 -c "$AUTOMATION_SERVER_BOOT"`,
        ],
        {
          env: {
            NODE_ENV: "test",
            PATH: process.env.PATH ?? "",
            PYTHONPATH: dir,
            NEO_PUBLIC_WEBHOOK_URL: "https://agents.example.com/t/abc",
          },
          encoding: "utf-8",
        },
      );
      expect(result.stderr).toBe("");
      expect(result.stdout).toBe(
        "https://agents.example.com/t/abc/api/automation/v1/events/org/jira",
      );
    });

    it("has no limit when the operator sets 0", () => {
      expect(
        startedRuns(2_014_000, 5, { NEODEVEX_MAX_CONCURRENT_RUNS: "0" }),
      ).toBe(3);
    });
  },
);
