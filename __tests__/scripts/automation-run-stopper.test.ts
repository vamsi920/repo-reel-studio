// @vitest-environment node
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createRunStopper } from "../../scripts/automation-run-stopper.mjs";

interface World {
  /** Working conversations: id -> the run they work for. */
  working: Record<string, { automation: string; run: string }>;
  /** Runs per automation; one that is missing was deleted. */
  runs: Record<
    string,
    {
      id: string;
      status: string;
      error_detail?: string;
      bash_command_id?: string;
      completed_at?: string;
    }[]
  >;
  /** User messages per conversation (default: the automation's own prompt). */
  userMessages?: Record<string, number>;
  state?: Record<string, unknown>;
}

const NOW = Date.parse("2026-12-29T04:14:00Z");

// The agent-server image's /bin/sh is dash, which is stricter than bash
// (its kill builtin refuses `kill -TERM -- -<pgid>`). Run the commands in it
// whenever it is installed (Linux CI, macOS), so a bash-only form fails here.
const SHELL = existsSync("/bin/dash") ? "/bin/dash" : "sh";

async function stopsOf(world: World, stopper?: { tick: () => Promise<void> }) {
  const stopped: string[] = [];
  const commands: string[] = [];
  const errors: string[] = [];
  const fetchImpl = async (
    url: string,
    init: { method?: string; body?: unknown } = {},
  ) => {
    const reply = (data: unknown, status = 200) => ({
      ok: status < 400,
      status,
      text: async () => JSON.stringify(data),
    });
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/api/automation/v1")
      return reply({
        automations: Object.keys(world.runs).map((id) => ({ id })),
      });
    if (
      init.method === "POST" &&
      pathname === "/api/bash/execute_bash_command"
    ) {
      // The agent-server runs it in a shell: so does this test, for real.
      const { command } = JSON.parse(String(init.body));
      const ran = spawnSync(SHELL, ["-c", command], { encoding: "utf8" });
      commands.push(ran.stdout);
      return reply({ exit_code: ran.status, stdout: ran.stdout });
    }
    if (init.method === "POST") {
      stopped.push(/conversations\/([^/]+)\/interrupt$/.exec(pathname)![1]);
      return reply({ success: true });
    }
    if (pathname === "/api/conversations/search") {
      expect(searchParams.get("status")).toBe("running");
      const all = Object.entries(world.working).map(([id, of]) => ({
        id,
        tags: { automationid: of.automation, automationrunid: of.run },
      }));
      // One per page: the reader has to follow the pages.
      const at = Number(searchParams.get("page_id") ?? 0);
      return reply({
        items: [{ id: "a-chat", tags: {} }, all[at]].filter(Boolean),
        next_page_id: at + 1 < all.length ? String(at + 1) : null,
      });
    }
    const events = /conversations\/([^/]+)\/events\/search$/.exec(pathname);
    if (events)
      return reply({
        items: Array.from(
          { length: world.userMessages?.[events[1]] ?? 1 },
          () => ({ kind: "MessageEvent", source: "user" }),
        ),
      });
    const automation = /v1\/([^/]+)\/runs$/.exec(pathname)![1];
    return world.runs[automation]
      ? reply({ runs: world.runs[automation] })
      : reply({ detail: "Automation not found" }, 404);
  };
  const made = createRunStopper({
    automationUrl: "http://auto",
    agentUrl: "http://agent",
    key: "k",
    state: world.state ?? {},
    fetchImpl: fetchImpl as unknown as typeof fetch,
    log: { log: () => {}, error: (m: string) => errors.push(m) },
    now: () => NOW,
  });
  await (stopper ?? made).tick();
  expect(errors).toEqual([]);
  return { stopped, commands, stopper: stopper ?? made };
}

async function stoppedBy(world: World) {
  return (await stopsOf(world)).stopped;
}

describe("createRunStopper", () => {
  it("stops the agent of a cancelled and of a timed-out run, and leaves live ones working", async () => {
    expect(
      await stoppedBy({
        working: {
          c1: { automation: "a", run: "cancelled" },
          c2: { automation: "a", run: "late" },
          c3: { automation: "a", run: "live" },
        },
        runs: {
          a: [
            { id: "live", status: "RUNNING" },
            { id: "cancelled", status: "CANCELLED" },
            {
              id: "late",
              status: "FAILED",
              error_detail: "Timed out: command timed out or was killed",
            },
          ],
        },
      }),
    ).toEqual(["c1", "c2"]);
  });

  it("stops the agent of a deleted automation", async () => {
    expect(
      await stoppedBy({
        working: { c1: { automation: "gone", run: "r" } },
        runs: {},
      }),
    ).toEqual(["c1"]);
  });

  it("leaves a chat alone in which somebody carried on, and a run that is being recovered", async () => {
    expect(
      await stoppedBy({
        working: {
          mine: { automation: "a", run: "cancelled" },
          resumed: { automation: "a", run: "late" },
          failed: { automation: "a", run: "failed" },
        },
        runs: {
          a: [
            { id: "cancelled", status: "CANCELLED" },
            { id: "late", status: "FAILED", error_detail: "Timed out: x" },
            { id: "failed", status: "FAILED", error_detail: "exit_code=1" },
          ],
        },
        userMessages: { mine: 2 },
        state: { resumedRuns: { late: { resumedAt: "now" } } },
      }),
    ).toEqual([]);
  });

  // Seen live 2026-12-28: a run cancelled by its hourly limit kept setting up,
  // started its agent four seconds after the cancel and did the whole job.
  it("stops the setup commands of cancelled runs in one command, and leaves other runs' commands alone", async () => {
    const cancelled = "0d1093e9-8cc3-4a71-a236-75330426387d";
    const alsoCancelled = "55555555-6666-4777-8888-999999999999";
    const live = "11111111-2222-4333-8444-555555555555";
    // Like the agent-server: each command in its own process group.
    const setup = (runId: string) =>
      spawn("sh", ["-c", `sleep 120; : /tmp/automation-${runId}.tar.gz`], {
        detached: true,
        stdio: "ignore",
      });
    // "still running" after a few seconds, so a miss fails as an assertion
    // instead of as a test timeout.
    const exited = (child: ReturnType<typeof spawn>) =>
      new Promise<string | null>((done) => {
        if (child.exitCode !== null || child.signalCode) done(child.signalCode);
        child.on("exit", (_code, signal) => done(signal));
        setTimeout(() => done("still running"), 5000);
      });
    const doomed = setup(cancelled);
    const alsoDoomed = setup(alsoCancelled);
    const spared = setup(live);
    const world: World = {
      working: {},
      runs: {
        a: [
          { id: live, status: "RUNNING" },
          {
            id: cancelled,
            status: "CANCELLED",
            completed_at: "2026-12-29T04:13:41Z",
          },
          {
            id: alsoCancelled,
            status: "CANCELLED",
            completed_at: "2026-12-29T04:13:50Z",
          },
        ],
      },
    };
    try {
      const first = await stopsOf(world);
      expect(first.commands).toHaveLength(1);
      expect(await exited(doomed)).toBe("SIGTERM");
      expect(await exited(alsoDoomed)).toBe("SIGTERM");
      expect(spared.exitCode).toBeNull();
      // Stopped once: the next tick does not look for it again.
      await first.stopper.tick();
      expect(first.commands).toHaveLength(1);
    } finally {
      spared.kill("SIGKILL");
      doomed.kill("SIGKILL");
      alsoDoomed.kill("SIGKILL");
    }
  });

  it("keeps looking for a setup command that has not started yet, but not for long", async () => {
    const runs = (completedAt: string) => ({
      a: [
        {
          id: "22222222-3333-4444-8555-666666666666",
          status: "CANCELLED",
          completed_at: completedAt,
        },
      ],
    });
    const recent = await stopsOf({
      working: {},
      runs: runs("2026-12-29T04:13:30Z"),
    });
    await recent.stopper.tick();
    expect(recent.commands).toHaveLength(2);
    const old = await stopsOf({
      working: {},
      runs: runs("2026-12-29T04:00:00Z"),
    });
    await old.stopper.tick();
    expect(old.commands).toHaveLength(1);
  });

  it("never puts a run id that is not a plain UUID into the shell, nor a finished or old run's", async () => {
    const { commands } = await stopsOf({
      working: {},
      runs: {
        a: [
          {
            id: "x; rm -rf ~",
            status: "CANCELLED",
            completed_at: "2026-12-29T04:13:41Z",
          },
          {
            id: "33333333-4444-4555-8666-777777777777",
            status: "FAILED",
            error_detail: "exit_code=1",
            completed_at: "2026-12-29T04:13:41Z",
          },
          {
            id: "44444444-5555-4666-8777-888888888888",
            status: "CANCELLED",
            completed_at: "2026-12-28T20:00:00Z",
          },
        ],
      },
    });
    expect(commands).toEqual([]);
  });
});
