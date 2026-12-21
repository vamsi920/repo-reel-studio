import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  APP_PLACES,
  BOT_MODULE_SPECS,
  createBotAutomation,
  describeModule,
  findAction,
  isAppPath,
  isCronExpression,
  type ModuleContext,
} from "#/services/bot-modules";
import { BOT_MODULES, type BotModule } from "#/lib/bots/model";
import { useBotsStore, type BotRecord } from "#/stores/bots-store";
import AgentOpsService from "#/api/agentops-service/agentops-service.api";
import type { RealUsageEvent } from "#/lib/real-usage/types";
import { useRealUsageStore } from "#/stores/real-usage-store";
import { useTestStudioStore } from "#/stores/test-studio-store";

const conversationApi = vi.hoisted(() => ({ sendMessage: vi.fn() }));
const automationApi = vi.hoisted(() => ({
  toggleAutomation: vi.fn(),
  createAutomationDraft: vi.fn(),
  getAutomations: vi.fn(),
  getAutomationRuns: vi.fn(),
}));

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: conversationApi }),
);
vi.mock("#/api/automation-service/automation-service.api", () => ({
  default: automationApi,
}));

function seedBot(name: string, conversationId: string | null = null) {
  const store = useBotsStore.getState();
  const bot = store.createBot({ name })!;
  if (conversationId) store.setConversationId(bot.id, conversationId);
  return useBotsStore.getState().bots[bot.id];
}

function contextFor(bot: BotRecord): ModuleContext {
  return { bot, conversationId: bot.conversationId };
}

function run(
  module: BotModule,
  action: string,
  args: Record<string, unknown>,
  bot: BotRecord,
) {
  return findAction(module, action)!.run(args, contextFor(bot));
}

describe("bot module registry", () => {
  it.each([...BOT_MODULES])(
    "%s has a spec whose actions are named, described and classified",
    (module) => {
      const spec = BOT_MODULE_SPECS[module];
      const actions = Object.entries(spec.actions);

      expect(spec.title.trim()).not.toBe("");
      expect(isAppPath(spec.path)).toBe(true);
      expect(actions.length).toBeGreaterThan(0);
      for (const [name, action] of actions) {
        expect(name).toMatch(/^[a-z][a-z_]*$/);
        expect(action.description.trim()).not.toBe("");
        expect(action.args.trim()).not.toBe("");
        expect(["read", "change", "risky"]).toContain(action.effect);
      }
    },
  );

  it("has no spec for anything that is not a bot module", () => {
    expect(Object.keys(BOT_MODULE_SPECS).sort()).toEqual(
      [...BOT_MODULES].sort(),
    );
  });

  it("findAction resolves a real action and rejects everything else", () => {
    expect(findAction("app", "places")?.effect).toBe("read");
    expect(findAction("automations", "set_enabled")?.effect).toBe("risky");
    expect(findAction("app", "fly")).toBeNull();
    expect(findAction("app", "constructor")).toBeNull();
    expect(findAction("nope" as BotModule, "places")).toBeNull();
  });

  it("describeModule lists every action with its argument shape and effect", () => {
    const help = describeModule("automations");

    expect(help).toMatchObject({ module: "automations", title: "Automations" });
    expect(help.actions.map((a) => a.action)).toEqual(
      Object.keys(BOT_MODULE_SPECS.automations.actions),
    );
    expect(help.actions).toContainEqual({
      action: "set_enabled",
      description: BOT_MODULE_SPECS.automations.actions.set_enabled.description,
      args: "{ automation_id: string, enabled: boolean }",
      effect: "risky",
    });
  });

  it.each([
    ["/testing", true],
    ["/bots/abc", true],
    ["/testing/p1?tab=runs#top", true],
    ["https://evil.example", false],
    ["//x", false],
    ["/nowhere", false],
    ["/testingx", false],
    ["testing", false],
    ["/testing/a b", false],
    ["/testing/<script>", false],
    ["/settings?next=https://evil.example", false],
    ["", false],
  ])("isAppPath(%j) is %s", (path, expected) => {
    expect(isAppPath(path)).toBe(expected);
  });

  it("every listed place is itself an app path", () => {
    expect(APP_PLACES.filter((place) => !isAppPath(place.path))).toEqual([]);
  });

  it.each([
    ["0 9 * * 1-5", true],
    ["*/5 * * * *", true],
    ["  0 0 1 JAN MON  ", true],
    ["0,30 8-18 * * *", true],
    ["0 9 * *", false],
    ["0 9 * * * *", false],
    ["0 9 * * $", false],
    ["tomorrow", false],
    ["run it every single day", false],
    ["*/15 9-17 * * MON-FRI", true],
    ["", false],
  ])("isCronExpression(%j) is %s", (value, expected) => {
    expect(isCronExpression(value)).toBe(expected);
  });
});

describe("createBotAutomation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    automationApi.createAutomationDraft.mockResolvedValue({ id: "auto-1" });
  });

  it.each([
    [{ name: " ", prompt: "p", cron: "0 9 * * *" }, "missing_name_or_prompt"],
    [{ name: "n", prompt: "", cron: "0 9 * * *" }, "missing_name_or_prompt"],
    [{ name: "n", prompt: "p" }, "missing_trigger"],
    [{ name: "n", prompt: "p", cron: "nine" }, "missing_trigger"],
    [
      {
        name: "n",
        prompt: "p",
        github: { event: "star", repository: "acme/shop" },
      },
      "unknown_github_event",
    ],
  ])(
    "refuses %o as %s without calling the service",
    async (request, reason) => {
      const result = await createBotAutomation(request);

      expect(result).toMatchObject({ ok: false, reason });
      expect(automationApi.createAutomationDraft).not.toHaveBeenCalled();
    },
  );

  it("creates an enabled cron automation on the bot's repository", async () => {
    const result = await createBotAutomation({
      name: "Forge: Morning check",
      prompt: "Run the suite",
      cron: " 0 9 * * 1-5 ",
      repository: "acme/shop",
    });

    expect(result).toMatchObject({ ok: true, automationId: "auto-1" });
    expect(result.ok && result.trigger).toContain("0 9 * * 1-5 (");
    expect(automationApi.createAutomationDraft).toHaveBeenCalledWith({
      name: "Forge: Morning check",
      prompt: "Run the suite",
      trigger: {
        type: "cron",
        schedule: "0 9 * * 1-5",
        timezone: expect.any(String),
      },
      enabled: true,
      repos: [{ url: "acme/shop", provider: "github" }],
    });
  });

  it("creates a GitHub-event automation scoped to its repository", async () => {
    const result = await createBotAutomation({
      name: "Triage",
      prompt: "Label the issue",
      github: { event: "issue_opened", repository: "acme/shop" },
    });

    expect(result).toEqual({
      ok: true,
      automationId: "auto-1",
      trigger: "issue_opened on acme/shop",
    });
    const sent = automationApi.createAutomationDraft.mock.calls[0][0];
    expect(JSON.stringify(sent.trigger)).toContain("acme/shop");
    expect(sent.repos).toEqual([{ url: "acme/shop", provider: "github" }]);
  });
});

describe("bot module actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBotsStore.getState().reset();
    useTestStudioStore.getState().reset();
    conversationApi.sendMessage.mockResolvedValue(undefined);
  });

  it("testing list and status read the Test studio's own store", async () => {
    const bot = seedBot("Forge");
    const project = useTestStudioStore.getState().createProject({
      name: "shop",
      source: { kind: "repository", name: "acme/shop", branch: "main" },
    });

    const listed = await run("testing", "list", {}, bot);
    const status = await run(
      "testing",
      "status",
      { project_id: project.id },
      bot,
    );
    const missing = await run("testing", "status", { project_id: "nope" }, bot);

    expect(listed).toMatchObject({
      ok: true,
      data: {
        projects: [
          {
            project_id: project.id,
            name: "shop",
            source: "acme/shop",
            runs: 0,
            latest_run: null,
          },
        ],
      },
      link: { path: "/testing" },
    });
    expect(status).toMatchObject({
      ok: true,
      link: { path: `/testing/${project.id}` },
    });
    expect(missing).toEqual({ ok: false, reason: "no_such_project" });
  });

  it("app bots lists the user's bots and marks the caller", async () => {
    const me = seedBot("Forge", "conv-me");
    const other = seedBot("Sentinel");

    const result = await run("app", "bots", {}, me);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const bots = result.data.bots as Array<Record<string, unknown>>;
    expect(bots).toHaveLength(2);
    expect(bots).toContainEqual(
      expect.objectContaining({
        bot_id: me.id,
        name: "Forge",
        you: true,
        has_conversation: true,
        level: 1,
      }),
    );
    expect(bots).toContainEqual(
      expect.objectContaining({
        bot_id: other.id,
        you: false,
        has_conversation: false,
        current_job: null,
        open_decisions: 0,
      }),
    );
  });

  it("app message_bot fails cleanly for itself, a missing bot and a bot that was never started", async () => {
    const me = seedBot("Forge", "conv-me");
    const idle = seedBot("Sentinel");

    const self = await run(
      "app",
      "message_bot",
      { bot_id: me.id, message: "hi" },
      me,
    );
    const nobody = await run(
      "app",
      "message_bot",
      { bot_id: "bot-missing", message: "hi" },
      me,
    );
    const notStarted = await run(
      "app",
      "message_bot",
      { bot_id: idle.id, message: "Check the suite" },
      me,
    );

    expect(self).toEqual({ ok: false, reason: "that_is_you" });
    expect(nobody).toEqual({ ok: false, reason: "missing_bot_or_message" });
    expect(notStarted).toMatchObject({ ok: false, reason: "bot_not_started" });
    expect(conversationApi.sendMessage).not.toHaveBeenCalled();
  });

  it("app message_bot hands the request to a started bot's conversation, naming the sender", async () => {
    const me = seedBot("Forge", "conv-me");
    const target = seedBot("Sentinel", "conv-target");

    const result = await run(
      "app",
      "message_bot",
      { bot_id: target.id, message: "Check the suite" },
      me,
    );

    expect(result).toMatchObject({
      ok: true,
      data: { bot_id: target.id, sent: true },
      link: { path: `/bots/${target.id}` },
    });
    expect(conversationApi.sendMessage).toHaveBeenCalledTimes(1);
    const [conversationId, message] = conversationApi.sendMessage.mock.calls[0];
    expect(conversationId).toBe("conv-target");
    expect(message.content[0].text).toMatch(/Forge.*Check the suite/);
  });

  it("automations list reports the newest run, which only schedules record on the automation", async () => {
    const bot = seedBot("Forge");
    const automation = (id: string) => ({
      id,
      name: id,
      enabled: true,
      trigger: { type: "event", source: "hook", on: "*" },
      last_triggered_at: null,
    });
    automationApi.getAutomations.mockResolvedValue({
      automations: [automation("ran"), automation("idle"), automation("down")],
      total: 3,
    });
    automationApi.getAutomationRuns.mockImplementation(async (id: string) => {
      if (id === "down") throw new Error("502");
      return {
        runs:
          id === "ran"
            ? [{ status: "COMPLETED", started_at: "2026-12-21T15:16:00Z" }]
            : [],
      };
    });

    const result = await run("automations", "list", {}, bot);

    const { automations } = (
      result as unknown as { data: { automations: { last_run: unknown }[] } }
    ).data;
    expect(automations.map((a) => a.last_run)).toEqual([
      { at: "2026-12-21T15:16:00Z", status: "COMPLETED" },
      "never",
      "unknown",
    ]);
  });

  it("automations set_enabled needs an id and a boolean before it calls the service", async () => {
    const bot = seedBot("Forge");
    automationApi.toggleAutomation.mockResolvedValue({
      name: "Nightly",
      enabled: true,
    });

    const bad = await run(
      "automations",
      "set_enabled",
      { automation_id: "auto-1", enabled: "yes" },
      bot,
    );
    const good = await run(
      "automations",
      "set_enabled",
      { automation_id: "auto-1", enabled: true },
      bot,
    );

    expect(bad).toEqual({
      ok: false,
      reason: "missing_automation_id_or_enabled",
    });
    expect(good).toMatchObject({
      ok: true,
      summary: 'Enabled automation "Nightly"',
      data: { automation_id: "auto-1", enabled: true },
    });
    expect(automationApi.toggleAutomation).toHaveBeenCalledTimes(1);
  });

  it("usage counts this month in the user's own time zone, each token once", async () => {
    // Still 31 May where the user is, whichever side of UTC that is.
    vi.useFakeTimers({ now: new Date(2026, 4, 31, 23, 30) });
    try {
      const at = (day: number, hour: number) =>
        new Date(2026, 4, day, hour).toISOString();
      const event = (id: string, when: string) =>
        ({
          id,
          at: when,
          model: "m",
          costUsd: 1,
          usage: {
            promptTokens: 10,
            completionTokens: 1,
            // Part of the prompt tokens, not on top of them.
            cacheReadTokens: 7,
            cacheWriteTokens: 2,
          },
        }) as RealUsageEvent;
      useRealUsageStore.setState({
        eventsByWorkspace: {
          w: [event("first", at(1, 0)), event("last", at(31, 23))],
        },
      });

      const outcome = await run("usage", "summary", {}, seedBot("Forge"));

      expect(outcome).toMatchObject({
        data: { this_month: { model_calls: 2, tokens: 22 } },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("agentops reads a summed cost out as money, not as a float", async () => {
    vi.spyOn(AgentOpsService, "getSummary").mockResolvedValue({
      costTodayUsd: 8.529416900000001,
      collector: { status: "ok" },
    } as unknown as Awaited<ReturnType<typeof AgentOpsService.getSummary>>);

    const outcome = await run("agentops", "summary", {}, seedBot("Forge"));

    expect(outcome).toMatchObject({ data: { cost_today_usd: 8.5294 } });
  });
});
