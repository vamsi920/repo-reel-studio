// @vitest-environment node
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const entrypoint = readFileSync(
  path.join(__dirname, "../../docker/entrypoint.sh"),
  "utf-8",
);
/** The helper exactly as the image runs it. */
const helper = /^keep_running\(\) \{[\s\S]*?^\}$/m.exec(entrypoint)?.[0] ?? "";

describe.skipIf(process.platform === "win32")(
  "docker entrypoint keep_running",
  () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(path.join(tmpdir(), "oh-keep-running-"));
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    const boot = (service: string) => {
      const file = path.join(dir, "service.sh");
      writeFileSync(file, service);
      return spawn(
        "bash",
        [
          "-c",
          `set -euo pipefail
log_error() { echo "$*" >&2; }
${helper}
PIDS=()
cleanup() { for p in "\${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; wait 2>/dev/null || true; exit 0; }
trap cleanup EXIT SIGTERM
keep_running "Service" bash "${file}" "${dir}/starts" &
PIDS+=($!)
while true; do sleep 10 & wait $!; done`,
        ],
        { stdio: "ignore", detached: true },
      );
    };
    const pids = () => {
      try {
        return readFileSync(path.join(dir, "starts"), "utf-8")
          .trim()
          .split("\n")
          .map(Number);
      } catch {
        return [];
      }
    };
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 150 && !check(); i += 1)
        await new Promise((resolve) => setTimeout(resolve, 100));
      expect(check()).toBe(true);
    };
    const alive = (pid: number) =>
      spawnSync("kill", ["-0", String(pid)]).status === 0;

    it("starts a killed backend again, and stops it with the container", async () => {
      const shell = boot('echo $$ >> "$1"; exec sleep 300');
      try {
        await until(() => pids().length === 1);
        process.kill(pids()[0], "SIGKILL"); // what the kernel does
        await until(() => pids().length === 2);
        expect(alive(pids()[1])).toBe(true);

        shell.kill("SIGTERM");
        await until(() => !alive(pids()[1]));
        expect(pids()).toHaveLength(2);
      } finally {
        try {
          process.kill(-shell.pid!, "SIGKILL");
        } catch {
          // already gone
        }
      }
    }, 40_000);

    it("wraps every backend the image starts", () => {
      const started = entrypoint
        .split("\n")
        .filter((line) =>
          /openhands-agent-server "|openhands\.agent_server "|openhands\.automation\.app:app \\|AUTOMATION_SERVER_BOOT" \\|(agentops-server|github-event-bridge)\.mjs &/.test(
            line,
          ),
        );
      expect(started).toHaveLength(7);
      for (const line of started) expect(line).toContain("keep_running");
    });
  },
);
