// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createRunRecovery } from "../../scripts/automation-run-recovery.mjs";
import {
  alertPayload,
  createAutomationGuard,
  decide,
  windowSpend,
} from "../../scripts/automation-guard.mjs";

const NOW = Date.parse("2026-10-12T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

describe("decide", () => {
  it("cancels live runs and pauses once the rolling daily budget is spent, counting live cost", () => {
    const runs = [
      {
        id: "old",
        status: "COMPLETED",
        cost: 1.5,
        created_at: minutesAgo(600),
      },
      { id: "live", status: "RUNNING", cost: null, created_at: minutesAgo(5) },
    ];

    const { cancel, pause } = decide(
      { daily_budget_usd: 2 },
      runs,
      { live: 0.6 },
      NOW,
    );

    expect(cancel).toEqual([{ runId: "live", reason: "budget" }]);
    // Spend drops under the cap when the 1.50 run leaves the 24 h window.
    expect(pause).toEqual({
      reason: "budget",
      spent: 2.1,
      until: Date.parse(minutesAgo(600)) + 24 * 60 * 60 * 1000,
    });
  });

  it("never counts a run without reported cost as spend", () => {
    expect(
      windowSpend(
        [
          {
            id: "a",
            status: "COMPLETED",
            cost: null,
            created_at: minutesAgo(1),
          },
        ],
        {},
        NOW,
      ).spent,
    ).toBe(0);
  });

  it("cancels runs beyond the hourly limit and overlapping runs, ignoring cancelled ones", () => {
    const runs = [
      { id: "r1", status: "COMPLETED", created_at: minutesAgo(50) },
      { id: "r2", status: "CANCELLED", created_at: minutesAgo(40) },
      { id: "r3", status: "RUNNING", created_at: minutesAgo(30) },
      { id: "r4", status: "PENDING", created_at: minutesAgo(1) },
    ];

    expect(decide({ max_runs_per_hour: 2 }, runs, {}, NOW).cancel).toEqual([
      { runId: "r4", reason: "rate_limit" },
    ]);
    expect(
      decide({ skip_overlapping_runs: true }, runs, {}, NOW).cancel,
    ).toEqual([{ runId: "r4", reason: "overlap" }]);
  });

  it("does nothing without a policy", () => {
    expect(
      decide(undefined, [{ id: "r", status: "RUNNING" }], {}, NOW),
    ).toEqual({ cancel: [], pause: null });
  });
});

describe("alertPayload", () => {
  it.each([
    ["https://hooks.slack.com/services/x", { text: "hi" }],
    ["https://discord.com/api/webhooks/1/x", { content: "hi" }],
    ["https://example.com/hook", { text: "hi", run: { id: "r" } }],
  ])("shapes the body for %s", (url, expected) => {
    expect(alertPayload(url, "hi", { run: { id: "r" } })).toEqual(expected);
  });
});

describe("createAutomationGuard", () => {
  function setup({
    runs,
    misc = {},
    report = "Done.\nRESULT: FAILED tests still fail",
    enabled = true,
    recovery = {},
    conversationStatus = "finished",
    working = [],
    liveCost = 0,
  }: {
    runs: Record<string, unknown>[];
    misc?: Record<string, unknown>;
    report?: string;
    enabled?: boolean;
    recovery?: Record<string, unknown>;
    conversationStatus?: string;
    /** Conversations that are working right now, and what each has spent. */
    working?: Record<string, unknown>[];
    liveCost?: number;
  }) {
    const automation = {
      id: "auto-1",
      name: "Nightly fix",
      enabled,
      last_triggered_at: minutesAgo(5),
    };
    const calls: { method: string; url: string; body?: unknown }[] = [];
    const desktop: string[] = [];
    const reply = (data: unknown, status = 200) => ({
      ok: status < 400,
      status,
      text: async () => JSON.stringify(data),
    });
    const fetchImpl = async (
      url: string,
      init: { method?: string; body?: string } = {},
    ) => {
      const method = init.method ?? "GET";
      calls.push({
        method,
        url,
        body: init.body ? JSON.parse(init.body) : undefined,
      });
      if (url === "http://agent/api/settings" && method === "GET")
        return reply({ misc_settings: misc });
      if (url.includes("/api/automation/v1?"))
        return reply({
          automations: [automation],
        });
      if (url.includes("/auto-1/runs?")) return reply({ runs });
      if (url.includes("/events/search"))
        return reply({
          items: [
            {
              kind: "MessageEvent",
              source: "agent",
              llm_message: { content: [{ type: "text", text: report }] },
            },
          ],
        });
      if (url.includes("/api/conversations/search?"))
        return reply({ items: working });
      if (url === "http://agent/api/conversations/c-live")
        return reply({
          stats: {
            usage_to_metrics: { default: { accumulated_cost: liveCost } },
          },
        });
      if (url === "http://agent/api/conversations/c1")
        return reply({ execution_status: conversationStatus });
      return reply({});
    };
    const guard = createAutomationGuard({
      automationUrl: "http://auto",
      agentUrl: "http://agent",
      key: "k",
      appUrl: "http://app",
      state: { guard: { since: minutesAgo(60), alerted: [] }, recovery },
      save: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log: { log: () => {}, error: () => {} },
      now: () => NOW,
      desktop: (title: string, body: string) => {
        desktop.push(`${title} | ${body}`);
      },
      alertWebhookEnv: "",
    });
    return { guard, calls, desktop, automation };
  }

  it("alerts once for a run that completed but reported RESULT: FAILED", async () => {
    const { guard, desktop } = setup({
      runs: [
        {
          id: "run-1",
          status: "COMPLETED",
          conversation_id: "c1",
          completed_at: minutesAgo(1),
          cost: 0.12,
        },
      ],
    });

    await guard.tick();
    await guard.tick();

    expect(desktop).toEqual([
      "Automation failed: Nightly fix | tests still fail\nhttp://app/automations/auto-1 · $0.12",
    ]);
  });

  const failedRun = {
    id: "run-1",
    status: "FAILED",
    conversation_id: "c1",
    error_detail: "Remote conversation ended with error",
    completed_at: minutesAgo(10),
  };

  it("does not call a run failed that recovered and delivered", async () => {
    const { guard, desktop } = setup({
      runs: [failedRun],
      report: "RESULT: https://github.com/a/b/pull/1",
      recovery: { "run-1": { attempts: 1, done: true } },
    });

    await guard.tick();

    expect(desktop).toEqual([]);
  });

  it("waits for the last retry to end before alerting", async () => {
    const recovery = {
      "run-1": { attempts: 2, resumedAt: minutesAgo(5) },
    };
    const during = setup({
      runs: [failedRun],
      report: "Still working on it.",
      recovery,
      conversationStatus: "running",
    });
    await during.guard.tick();
    expect(during.desktop).toEqual([]);

    const after = setup({
      runs: [failedRun],
      report: "Gave up.",
      recovery,
      conversationStatus: "error",
    });
    await after.guard.tick();
    expect(after.desktop).toHaveLength(1);
  });

  it("posts the alert to a configured Slack webhook", async () => {
    const { guard, calls } = setup({
      misc: {
        automation_policies: {
          alerts: {
            desktop: false,
            webhook_url: "https://hooks.slack.com/services/T/B/x",
          },
        },
      },
      runs: [
        {
          id: "run-1",
          status: "FAILED",
          error_detail: "Sandbox crashed\ntraceback",
          completed_at: minutesAgo(1),
        },
      ],
    });

    await guard.tick();

    expect(calls.find((c) => c.url.includes("hooks.slack.com"))?.body).toEqual({
      text: "*Automation failed: Nightly fix*\nSandbox crashed\nhttp://app/automations/auto-1",
    });
  });

  it("does not alert for delivered runs or runs that ended before it started", async () => {
    const { guard, desktop } = setup({
      report: "RESULT: https://github.com/a/b/pull/1",
      runs: [
        {
          id: "ok",
          status: "COMPLETED",
          conversation_id: "c",
          completed_at: minutesAgo(1),
        },
        { id: "old", status: "FAILED", completed_at: minutesAgo(120) },
      ],
    });

    await guard.tick();

    expect(desktop).toEqual([]);
  });

  it("pauses an automation over budget, cancels its live run and records why", async () => {
    const { guard, calls } = setup({
      misc: {
        automation_policies: {
          alerts: { desktop: false },
          automations: { "auto-1": { daily_budget_usd: 1 } },
        },
      },
      runs: [
        {
          id: "spent",
          status: "COMPLETED",
          cost: 1.2,
          created_at: minutesAgo(30),
          completed_at: minutesAgo(20),
        },
        { id: "live", status: "RUNNING", created_at: minutesAgo(2) },
      ],
      report: "RESULT: https://github.com/a/b/pull/1",
    });

    await guard.tick();

    const writes = calls.filter((c) => c.method !== "GET");
    expect(writes.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST http://auto/api/automation/v1/runs/live/cancel",
      "PATCH http://auto/api/automation/v1/auto-1",
      "PATCH http://agent/api/settings",
    ]);
    expect(writes[1].body).toEqual({ enabled: false });
    expect(writes[2].body).toMatchObject({
      misc_settings_diff: {
        automation_guard: {
          paused: { "auto-1": { reason: "budget", budget_usd: 1 } },
          cancelled: { live: { reason: "budget", automation_id: "auto-1" } },
        },
      },
    });
  });

  it("counts a live run, which does not know its conversation yet, against the budget", async () => {
    const { guard, calls } = setup({
      runs: [
        {
          id: "run-1",
          status: "RUNNING",
          conversation_id: null,
          cost: null,
          created_at: minutesAgo(5),
        },
      ],
      misc: {
        automation_policies: {
          alerts: { on: "off" },
          automations: { "auto-1": { daily_budget_usd: 1 } },
        },
      },
      working: [{ id: "c-live", tags: { automationrunid: "run-1" } }],
      liveCost: 1.2,
    });
    await guard.tick();
    expect(
      calls
        .filter((c) => c.method !== "GET")
        .map((c) => `${c.method} ${c.url}`),
    ).toEqual(
      expect.arrayContaining([
        "POST http://auto/api/automation/v1/runs/run-1/cancel",
        "PATCH http://auto/api/automation/v1/auto-1",
      ]),
    );
  });

  it("still counts that run after cancelling it: the pause is not lifted on the next tick", async () => {
    const run: Record<string, unknown> = {
      id: "run-1",
      status: "RUNNING",
      conversation_id: null,
      cost: null,
      created_at: minutesAgo(5),
    };
    const working = [{ id: "c-live", tags: { automationrunid: "run-1" } }];
    const misc: Record<string, unknown> = {
      automation_policies: {
        alerts: { on: "off" },
        automations: { "auto-1": { daily_budget_usd: 1 } },
      },
    };
    const { guard, calls, automation } = setup({
      runs: [run],
      misc,
      working,
      liveCost: 1.2,
    });
    await guard.tick();
    // What the service and the settings hold after that tick.
    run.status = "CANCELLED";
    working.length = 0;
    automation.enabled = false;
    misc.automation_guard = { paused: { "auto-1": { reason: "budget" } } };
    calls.length = 0;
    await guard.tick();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("turns a guard-paused automation back on once it is under budget", async () => {
    const { guard, calls } = setup({
      enabled: false,
      misc: {
        automation_policies: {
          alerts: { on: "off" },
          automations: { "auto-1": { daily_budget_usd: 5 } },
        },
        automation_guard: { paused: { "auto-1": { reason: "budget" } } },
      },
      runs: [
        { id: "r", status: "COMPLETED", cost: 1, created_at: minutesAgo(30) },
      ],
    });

    await guard.tick();

    const writes = calls.filter((c) => c.method !== "GET");
    expect(writes[0]).toMatchObject({
      url: "http://auto/api/automation/v1/auto-1",
      body: { enabled: true },
    });
    expect(writes[1].body).toMatchObject({
      misc_settings_diff: { automation_guard: { paused: { "auto-1": null } } },
    });
  });

  /** A service that pages its runs, newest first, like the real one. */
  function pagedSetup(
    policy: Record<string, unknown>,
    runsByAutomation: Record<string, { id: string; [key: string]: unknown }[]>,
  ) {
    const writes: string[] = [];
    const desktop: string[] = [];
    const errors: string[] = [];
    const pages: string[] = [];
    const fetchImpl = async (url: string, init: { method?: string } = {}) => {
      const reply = (data: unknown) => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(data),
      });
      const { pathname, searchParams } = new URL(url);
      const limit = Number(searchParams.get("limit") ?? 50);
      const offset = Number(searchParams.get("offset") ?? 0);
      const page = <T>(items: T[]) => items.slice(offset, offset + limit);
      const ids = Object.keys(runsByAutomation);
      if (init.method) {
        writes.push(`${init.method} ${pathname}`);
        return reply({});
      }
      if (pathname === "/api/settings")
        return reply({
          misc_settings: {
            automation_policies: {
              automations: Object.fromEntries(ids.map((id) => [id, policy])),
            },
          },
        });
      if (pathname === "/api/automation/v1")
        return reply({
          automations: page(ids.map((id) => ({ id, name: id, enabled: true }))),
        });
      const runs = /\/v1\/([^/]+)\/runs$/.exec(pathname);
      if (!runs) return reply({ items: [] });
      pages.push(url);
      return reply({ runs: page(runsByAutomation[runs[1]]) });
    };
    const guard = createAutomationGuard({
      automationUrl: "http://auto",
      agentUrl: "http://agent",
      key: "k",
      state: { guard: { since: minutesAgo(60 * 48), alerted: [] } },
      save: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log: { log: () => {}, error: (m: string) => errors.push(m) },
      now: () => NOW,
      desktop: (title: string) => {
        desktop.push(title);
      },
      alertWebhookEnv: "",
    });
    return { guard, writes, desktop, errors, pages };
  }
  const completedRuns = (count: number, everyMinutes: number, cost = 0.1) =>
    Array.from({ length: count }, (_, i) => ({
      id: `run-${i}`,
      status: "COMPLETED",
      cost,
      created_at: minutesAgo((i + 1) * everyMinutes),
    }));

  it("counts every run of the last 24 h against the daily budget, not only the newest page", async () => {
    // 120 runs of $0.10 in 20 h: $12 spent, of which the newest 50 are $5.
    const { guard, writes } = pagedSetup(
      { daily_budget_usd: 10 },
      { "auto-1": completedRuns(120, 10) },
    );

    await guard.tick();

    expect(writes).toContain("PATCH /api/automation/v1/auto-1");
  });

  it("stops reading runs once they are older than the budget window", async () => {
    const { guard, writes, pages } = pagedSetup(
      { daily_budget_usd: 100 },
      { "auto-1": completedRuns(1000, 20) },
    );

    await guard.tick();

    // 72 runs fit in 24 h.
    expect(pages).toHaveLength(2);
    expect(writes).toEqual([]);
  });

  it("says so when an automation has more runs in the window than it reads", async () => {
    const { guard, errors } = pagedSetup(
      { daily_budget_usd: 10_000 },
      { "auto-1": completedRuns(5000, 0.1) },
    );

    await guard.tick();

    expect(errors.join("\n")).toMatch(/auto-1.*more than \d+ runs/);
  });

  it("enforces an hourly limit above one page of runs", async () => {
    const live = {
      id: "live",
      status: "RUNNING",
      created_at: minutesAgo(0.1),
    };
    const { guard, writes } = pagedSetup(
      { max_runs_per_hour: 60 },
      { "auto-1": [live, ...completedRuns(60, 0.9)] },
    );

    await guard.tick();

    expect(writes).toContain("POST /api/automation/v1/runs/live/cancel");
  });

  it("guards automations beyond the first page of the list", async () => {
    const { guard, writes } = pagedSetup(
      { daily_budget_usd: 1 },
      Object.fromEntries(
        Array.from({ length: 101 }, (_, i) => [
          `auto-${i}`,
          i === 100 ? completedRuns(20, 1) : [],
        ]),
      ),
    );

    await guard.tick();

    expect(writes).toContain("PATCH /api/automation/v1/auto-100");
  });

  it("alerts once per failed run however many automations are failing", async () => {
    const { guard, desktop } = pagedSetup(
      { max_runs_per_hour: 100 },
      Object.fromEntries(
        Array.from({ length: 12 }, (_, a) => [
          `auto-${a}`,
          completedRuns(50, 5).map((run) => ({
            ...run,
            id: `auto-${a}-${run.id}`,
            status: "FAILED",
            completed_at: run.created_at,
          })),
        ]),
      ),
    );

    await guard.tick();
    await guard.tick();

    expect(desktop).toHaveLength(600);
  });

  it("counts what a run spent after run recovery resumed it, long after that", async () => {
    // Failed at $0.30; the resumed conversation went on to $2.40.
    const run = {
      id: "run-1",
      status: "FAILED",
      cost: 0.3,
      conversation_id: "c1",
      created_at: minutesAgo(3),
      completed_at: minutesAgo(2),
    };
    let clock = NOW;
    let conversation: Record<string, unknown> | null = {
      execution_status: "error",
    };
    const writes: string[] = [];
    const fetchImpl = async (url: string, init: { method?: string } = {}) => {
      const { pathname } = new URL(url);
      const reply = (data: unknown) => ({
        ok: data !== null,
        status: data === null ? 404 : 200,
        text: async () => JSON.stringify(data),
      });
      if (init.method) {
        writes.push(`${init.method} ${pathname}`);
        return reply({});
      }
      if (pathname === "/api/settings")
        return reply({
          misc_settings: {
            automation_policies: {
              alerts: { on: "off" },
              automations: { "auto-1": { daily_budget_usd: 2 } },
            },
          },
        });
      if (pathname === "/api/automation/v1")
        return reply({
          automations: [{ id: "auto-1", name: "Nightly fix", enabled: true }],
        });
      if (pathname.endsWith("/runs")) return reply({ runs: [run] });
      if (pathname.endsWith("/events/search"))
        return reply({
          items: [{ kind: "ConversationErrorEvent", detail: "429" }],
        });
      return reply(conversation);
    };
    const options = {
      automationUrl: "http://auto",
      agentUrl: "http://agent",
      key: "k",
      state: {},
      save: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log: { log: () => {}, error: () => {} },
      now: () => clock,
    };
    const recovery = createRunRecovery(options);
    const guard = createAutomationGuard({ ...options, desktop: () => {} });
    const tick = async () => {
      writes.length = 0;
      await recovery.tick();
      await guard.tick();
    };
    const pause = "PATCH /api/automation/v1/auto-1";

    await tick();
    expect(writes).toEqual(["POST /api/conversations/c1/run"]);

    conversation = {
      execution_status: "finished",
      stats: { usage_to_metrics: { agent: { accumulated_cost: 2.4 } } },
    };
    clock += 10 * 60_000;
    await tick();
    expect(writes).toContain(pause);

    // Run recovery has forgotten the run, and its chat has been deleted.
    conversation = null;
    clock += 5 * 60 * 60_000;
    await tick();
    expect(writes).toContain(pause);
  });
});
