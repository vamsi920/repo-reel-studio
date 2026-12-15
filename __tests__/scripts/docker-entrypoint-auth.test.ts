// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const entrypoint = readFileSync(
  path.join(__dirname, "../../docker/entrypoint.sh"),
  "utf-8",
);

// The key setup, exactly as the image runs it.
const keySetup = entrypoint.slice(
  entrypoint.indexOf("# API key — generate one"),
  entrypoint.indexOf('if [ -z "${AUTOMATION_POSTHOG_API_KEY:-}" ]'),
);

describe.skipIf(process.platform === "win32")(
  "docker entrypoint session key",
  () => {
    let stateDir: string;
    beforeEach(() => {
      stateDir = mkdtempSync(path.join(tmpdir(), "oh-entrypoint-"));
    });
    afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

    /** What a child process (the agent-server) would see. */
    const agentServerKey = (env: Record<string, string>) => {
      const result = spawnSync(
        "bash",
        [
          "-c",
          `set -uo pipefail\nlog() { :; }\n${keySetup}\nbash -c 'printf "%s" "\${OH_SESSION_API_KEYS_0:-}"'`,
        ],
        {
          env: {
            NODE_ENV: "test",
            PATH: process.env.PATH ?? "",
            STATE_DIR: stateDir,
            ...env,
          },
          encoding: "utf-8",
        },
      );
      expect(result.stderr).toBe("");
      return result.stdout;
    };

    it("turns agent-server auth on when the host sets LOCAL_BACKEND_API_KEY", () => {
      // Without OH_SESSION_API_KEYS_0 the agent-server accepts every caller.
      expect(agentServerKey({ LOCAL_BACKEND_API_KEY: "host-key" })).toBe(
        "host-key",
      );
    });

    it("turns it on with a generated key when the host sets none", () => {
      expect(agentServerKey({})).toMatch(/^[0-9a-f]{64}$/);
    });

    it("keeps an explicit agent-server key", () => {
      expect(
        agentServerKey({
          LOCAL_BACKEND_API_KEY: "host-key",
          OH_SESSION_API_KEYS_0: "explicit",
        }),
      ).toBe("explicit");
    });
  },
);

describe("Dockerfile automation install", () => {
  const dockerfile = readFileSync(
    path.join(__dirname, "../../docker/Dockerfile"),
    "utf-8",
  );

  it("installs openhands-automation with the shared pins and proves it imports", () => {
    const install = dockerfile
      .split(/\n(?=[A-Z]+ )/)
      .find((step) => step.includes('"openhands-automation=='));

    // Unpinned, a rebuild picked up acp 1.x and the service never started.
    for (const name of ["ACP", "FASTAPI", "FASTMCP", "CRYPTOGRAPHY"]) {
      expect(install).toContain(`$CONFIG_${name}_CONSTRAINT`);
      expect(dockerfile).toContain(`'CONFIG_${name}_CONSTRAINT="'`);
    }
    expect(install).toContain("from openhands.automation.app import app");
  });
});
