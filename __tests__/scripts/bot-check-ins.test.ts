// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  CHECK_IN_MESSAGE,
  CHECK_IN_PREFIX,
  MAX_UNANSWERED,
  createBotCheckIns,
  decideCheckIn,
} from "../../scripts/bot-check-ins.mjs";
import { BOT_CHECK_IN_PREFIX } from "#/constants/bot-control";

interface CheckInBody {
  run?: boolean;
  content: Array<{ text: string }>;
  misc_settings_diff: {
    bot_check_in_notes: Record<string, { outcome: string }>;
  };
}

const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-15T09:00:00Z");
const due = {
  policy: { every_minutes: 60, budget_usd: null as number | null },
  memory: { since: T0, lastAt: null as number | null, unanswered: 0 },
  status: "finished",
  costUsd: 0.4 as number | null,
  lastUserAt: T0 - HOUR,
  updatedAt: T0 - HOUR,
  now: T0 + HOUR,
};

// @spec NB-015 — Check-ins
describe("decideCheckIn", () => {
  it.each([
    ["sends when the interval has passed", {}, "send"],
    ["waits inside the interval", { now: T0 + HOUR - 1 }, "wait"],
    ["waits while the bot is working", { status: "running" }, "wait"],
    [
      "waits while a runtime approval is open",
      { status: "waiting_for_confirmation" },
      "wait",
    ],
    [
      "waits right after somebody used the chat",
      { updatedAt: T0 + HOUR - 60_000 },
      "wait",
    ],
    [
      "stops at the budget",
      { policy: { every_minutes: 60, budget_usd: 0.4 } },
      "over_budget",
    ],
    [
      "stops after a week of silence",
      {
        memory: { since: T0, lastAt: T0, unanswered: MAX_UNANSWERED },
      },
      "paused_no_reply",
    ],
    [
      "starts again once the user writes",
      {
        memory: { since: T0, lastAt: T0, unanswered: MAX_UNANSWERED },
        lastUserAt: T0 + 60_000,
      },
      "send",
    ],
  ])("%s", (_name, change, expected) => {
    expect(decideCheckIn({ ...due, ...change })).toBe(expected);
  });
});

describe("createBotCheckIns", () => {
  it("stops a bot it woke once the budget is spent, with no tab open to do it", async () => {
    let clock = T0;
    let conversation: Record<string, unknown> = {};
    const spent = (status: string, cost: number) => {
      conversation = {
        execution_status: status,
        updated_at: "2026-12-15T08:00:00",
        stats: { usage_to_metrics: { a: { accumulated_cost: cost } } },
      };
    };
    const interrupts: string[] = [];
    const fetchImpl = async (url: string, init: RequestInit = {}) => {
      const path = url.replace("http://agent", "");
      if (path.endsWith("/interrupt")) interrupts.push(path);
      let body: unknown = {};
      if (path === "/api/settings" && !init.method)
        body = {
          misc_settings: {
            bot_check_ins: {
              b1: { conversation_id: "c1", every_minutes: 60, budget_usd: 1 },
            },
          },
        };
      else if (path === "/api/conversations/c1") body = conversation;
      else if (path.includes("/events/search")) body = { items: [] };
      return new Response(JSON.stringify(body));
    };
    const checkIns = createBotCheckIns({
      agentUrl: "http://agent",
      key: "k",
      state: {},
      save: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log: { log: () => {}, error: () => {} },
      now: () => clock,
    });
    spent("finished", 0.2);
    await checkIns.tick();
    clock += 61 * 60_000;
    await checkIns.tick(); // wakes it

    spent("running", 0.9);
    await checkIns.tick();
    expect(interrupts).toEqual([]);
    spent("running", 1.1);
    await checkIns.tick();
    await checkIns.tick();
    expect(interrupts).toEqual(["/api/conversations/c1/interrupt"]);
  });

  it("wakes a bot once per interval and reports it", async () => {
    let clock = T0;
    let policies: Record<string, unknown> = {
      b1: { conversation_id: "c1", every_minutes: 60, budget_usd: null },
    };
    const calls: Array<{ path: string; method: string; body?: CheckInBody }> =
      [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = url.replace("http://agent", "");
      const method = init.method ?? "GET";
      calls.push({
        path,
        method,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      let body: unknown = {};
      if (path === "/api/settings" && method === "GET")
        body = { misc_settings: { bot_check_ins: policies } };
      else if (path === "/api/conversations/c1")
        body = {
          execution_status: "finished",
          updated_at: "2026-12-15T08:00:00",
          stats: { usage_to_metrics: { a: { accumulated_cost: 0.2 } } },
        };
      else if (path.includes("/events/search")) body = { items: [] };
      return new Response(JSON.stringify(body));
    });
    const state: Record<string, unknown> = {};
    const checkIns = createBotCheckIns({
      agentUrl: "http://agent",
      key: "k",
      state,
      save: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log: { log: () => {}, error: () => {} },
      now: () => clock,
    });
    const sent = () =>
      calls.filter((c) => c.method === "POST" && c.path.endsWith("/events"));

    await checkIns.tick(); // first sight starts the clock
    expect(sent()).toHaveLength(0);
    clock += HOUR;
    await checkIns.tick();
    await checkIns.tick(); // same moment: not twice
    expect(sent()).toHaveLength(1);
    expect(sent()[0].body?.content[0].text).toBe(CHECK_IN_MESSAGE);
    expect(sent()[0].body?.run).toBe(true);
    const note = calls.find((c) => c.method === "PATCH");
    expect(note?.body?.misc_settings_diff.bot_check_in_notes.b1.outcome).toBe(
      "sent",
    );

    policies = {}; // switched off
    clock += HOUR;
    await checkIns.tick();
    expect(sent()).toHaveLength(1);
    expect(state.botCheckIns).toEqual({});
  });

  it("uses the prefix the app hides and the brief explains", () => {
    expect(CHECK_IN_PREFIX).toBe(BOT_CHECK_IN_PREFIX);
  });
});
