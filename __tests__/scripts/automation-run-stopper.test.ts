// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createRunStopper } from "../../scripts/automation-run-stopper.mjs";

interface World {
  /** Working conversations: id -> the run they work for. */
  working: Record<string, { automation: string; run: string }>;
  /** Runs per automation; one that is missing was deleted. */
  runs: Record<string, { id: string; status: string; error_detail?: string }[]>;
  /** User messages per conversation (default: the automation's own prompt). */
  userMessages?: Record<string, number>;
  state?: Record<string, unknown>;
}

async function stoppedBy(world: World) {
  const stopped: string[] = [];
  const errors: string[] = [];
  const fetchImpl = async (url: string, init: { method?: string } = {}) => {
    const reply = (data: unknown, status = 200) => ({
      ok: status < 400,
      status,
      text: async () => JSON.stringify(data),
    });
    const { pathname, searchParams } = new URL(url);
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
  await createRunStopper({
    automationUrl: "http://auto",
    agentUrl: "http://agent",
    key: "k",
    state: world.state ?? {},
    fetchImpl: fetchImpl as unknown as typeof fetch,
    log: { log: () => {}, error: (m: string) => errors.push(m) },
  }).tick();
  expect(errors).toEqual([]);
  return stopped;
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
});
