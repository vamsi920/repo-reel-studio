import { beforeEach, describe, expect, it, vi } from "vitest";
import { runBots, syncCheckIns, tendBot } from "#/services/bot-background";
import { BOT_CONTROL_ACTION_KIND } from "#/constants/bot-control";
import { continueTeammate } from "#/services/bot-control";
import { useBotsStore } from "#/stores/bots-store";
import { presenceOf, useBotsLiveStore } from "#/stores/bots-live-store";

const conversationApi = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  getRuntimeConversation: vi.fn(),
}));
const eventApi = vi.hoisted(() => ({ searchEvents: vi.fn() }));
const pauseConversation = vi.hoisted(() => vi.fn());
vi.mock("#/hooks/mutation/conversation-mutation-utils", () => ({
  pauseConversation,
}));
const checkInApi = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: conversationApi }),
);
vi.mock("#/api/event-service/event-service.api", () => ({
  default: eventApi,
}));
vi.mock("#/api/bot-check-in-service", () => ({ default: checkInApi }));

const NOW = Date.parse("2026-12-15T12:00:00Z");
let version = 0;

function command(name: string, payload: object, secondsAgo: number) {
  version += 1;
  return {
    id: `e${version}`,
    kind: "ActionEvent",
    source: "agent",
    timestamp: new Date(NOW - secondsAgo * 1000).toISOString(),
    tool_name: "bot_control",
    tool_call_id: `t${version}`,
    action: { kind: BOT_CONTROL_ACTION_KIND, command: name, payload },
  };
}

function startedBot(draft = {}) {
  const bot = useBotsStore.getState().createBot({ name: "Forge", ...draft })!;
  useBotsStore.getState().setConversationId(bot.id, `c-${bot.id}`);
  return bot.id;
}

function runtime(status: string, cost = 0.1) {
  version += 1;
  conversationApi.getRuntimeConversation.mockResolvedValue({
    status,
    updated_at: `v${version}`,
    metrics: null,
    stats: {
      usage_to_metrics: {
        a: { accumulated_cost: cost },
        b: { accumulated_cost: 0.05 },
      },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useBotsStore.getState().reset();
  useBotsLiveStore.setState({ byBot: {} });
  conversationApi.sendMessage.mockResolvedValue({});
});

describe("presenceOf", () => {
  it("does not call a bot ready before the server has said how it is", () => {
    const id = startedBot();
    const bot = useBotsStore.getState().bots[id];

    expect(presenceOf(bot, undefined)).toBe("checking");
    expect(presenceOf(bot, { status: "idle", costUsd: null })).toBe("ready");
    expect(presenceOf(bot, { status: "error", costUsd: null })).toBe("failed");
  });
});

// @spec NB-016 — Background work
describe("tendBot", () => {
  it("answers a command that arrives while the user is on another page", async () => {
    const id = startedBot();
    runtime("running");
    const event = command(
      "mission",
      { title: "Fix CI", steps: [{ id: "s1", title: "Read the log" }] },
      3,
    );
    eventApi.searchEvents.mockResolvedValue({ items: [event] });

    await tendBot(id, NOW);
    await tendBot(id, NOW);

    const bot = useBotsStore.getState().bots[id];
    expect(bot.missions.map((m) => m.title)).toEqual(["Fix CI"]);
    expect(conversationApi.sendMessage).toHaveBeenCalledTimes(1);
    const live = useBotsLiveStore.getState().byBot[id];
    expect(live.costUsd).toBeCloseTo(0.15);
    expect(presenceOf(bot, live)).toBe("working");
  });

  it("wakes the bot with the report when a teammate stops", async () => {
    const id = startedBot();
    const at = new Date(NOW).toISOString();
    useBotsStore.getState().saveTeammate(id, {
      id: "m1",
      botId: id,
      role: "Dev",
      title: "Fix it",
      task: "x",
      conversationId: "c-mate",
      status: "working",
      lastMessage: "",
      startedAt: at,
      updatedAt: at,
    });
    runtime("finished");
    eventApi.searchEvents.mockResolvedValue({ items: [] });

    await tendBot(id, NOW);
    await tendBot(id, NOW);

    const told = conversationApi.sendMessage.mock.calls.filter((call) =>
      call[1].content[0].text.includes("teammates_stopped"),
    );
    expect(told).toHaveLength(1);
    expect(told[0][0]).toBe(`c-${id}`);
  });

  it("tells the bot a teammate cut off by a crash did not finish, and hears it again after Continue", async () => {
    const id = startedBot();
    const at = new Date(NOW).toISOString();
    useBotsStore.getState().saveTeammate(id, {
      id: "m1",
      botId: id,
      role: "Dev",
      title: "Run the check",
      task: "x",
      conversationId: "c-mate",
      status: "working",
      lastMessage: "",
      startedAt: at,
      updatedAt: at,
    });
    eventApi.searchEvents.mockResolvedValue({ items: [] });
    const toldBot = () =>
      conversationApi.sendMessage.mock.calls.filter(
        (call) =>
          call[0] === `c-${id}` &&
          call[1].content[0].text.includes("teammates_stopped"),
      );

    // The server restarted mid-command: the SDK marks the run ERROR.
    runtime("error");
    await tendBot(id, NOW);

    expect(toldBot()).toHaveLength(1);
    expect(toldBot()[0][1].content[0].text).toContain("did NOT finish");

    // The user presses Continue on the teammate; it then finishes.
    await expect(continueTeammate(id, "m1")).resolves.toBe(true);
    expect(conversationApi.sendMessage).toHaveBeenCalledWith(
      "c-mate",
      expect.objectContaining({ role: "user" }),
    );
    runtime("finished");
    await tendBot(id, NOW + 60_000);

    expect(toldBot()).toHaveLength(2);
    expect(toldBot()[1][1].content[0].text).not.toContain("did NOT finish");
  });

  it("still hears a crashed teammate that was started again from its own chat", async () => {
    const id = startedBot();
    const at = new Date(NOW).toISOString();
    useBotsStore.getState().saveTeammate(id, {
      id: "m1",
      botId: id,
      role: "Dev",
      title: "Run the check",
      task: "x",
      conversationId: "c-mate",
      status: "error",
      lastMessage: "",
      startedAt: at,
      updatedAt: at,
    });
    eventApi.searchEvents.mockResolvedValue({ items: [] });
    runtime("finished");

    await tendBot(id, NOW + 60_000);

    expect(useBotsStore.getState().bots[id].teammates[0].status).toBe(
      "finished",
    );
    const told = conversationApi.sendMessage.mock.calls.filter((call) =>
      call[1].content[0].text.includes("teammates_stopped"),
    );
    expect(told).toHaveLength(1);
  });

  it("does not run an old change late", async () => {
    const id = startedBot({ autonomy: "autonomous" });
    runtime("finished");
    eventApi.searchEvents.mockResolvedValue({
      items: [command("delegate", { role: "Dev", task: "x" }, 600)],
    });
    await tendBot(id, NOW);
    expect(useBotsStore.getState().bots[id].teammates).toEqual([]);
    expect(
      conversationApi.sendMessage.mock.calls[0][1].content[0].text,
    ).toContain("studio_was_away");
  });

  it("keeps the budget when nobody is watching", async () => {
    const id = startedBot({ autonomy: "autonomous", budgetUsd: 0.1 });
    runtime("running", 0.2);
    eventApi.searchEvents.mockResolvedValue({
      items: [command("delegate", { role: "Dev", task: "x" }, 2)],
    });
    await tendBot(id, NOW);
    expect(
      conversationApi.sendMessage.mock.calls[0][1].content[0].text,
    ).toContain("budget_exhausted");
  });

  // Its terminal never asks the studio, so refusing actions stops nothing.
  it("stops a working bot whose budget is spent, once, and lets it answer afterwards", async () => {
    pauseConversation.mockResolvedValue({ success: true });
    eventApi.searchEvents.mockResolvedValue({ items: [] });
    const id = startedBot({ autonomy: "autonomous", budgetUsd: 1 });
    runtime("running", 0.5);
    await tendBot(id, NOW);
    expect(pauseConversation).not.toHaveBeenCalled();

    runtime("running", 1);
    await tendBot(id, NOW);
    await tendBot(id, NOW);
    expect(pauseConversation).toHaveBeenCalledTimes(1);
    expect(pauseConversation).toHaveBeenCalledWith(`c-${id}`);
    expect(
      useBotsStore.getState().bots[id].activity.map((entry) => entry.text),
    ).toEqual(["Budget of $1 is spent; stopped working"]);

    // Woken by a message: an answer passes, going on with the job does not.
    runtime("running", 1.05);
    await tendBot(id, NOW);
    expect(pauseConversation).toHaveBeenCalledTimes(1);
    runtime("running", 1.3);
    await tendBot(id, NOW);
    expect(pauseConversation).toHaveBeenCalledTimes(2);
  });
});

// @spec NB-015 — Check-ins
describe("syncCheckIns", () => {
  it("sends only what changed and removes a deleted bot's check-ins", async () => {
    checkInApi.save.mockResolvedValue(undefined);
    const id = startedBot({ checkIn: "daily", budgetUsd: 5 });
    startedBot({ checkIn: "off" });
    await syncCheckIns("local");
    await syncCheckIns("local");
    expect(checkInApi.save).toHaveBeenCalledTimes(1);
    expect(checkInApi.save).toHaveBeenLastCalledWith({
      [id]: {
        conversation_id: `c-${id}`,
        every_minutes: 1440,
        budget_usd: 5,
      },
    });
    useBotsStore.getState().removeBot(id);
    await syncCheckIns("local");
    expect(checkInApi.save).toHaveBeenLastCalledWith({ [id]: null });
  });
});

it("shows the status of a bot that is open in another tab, without answering for it", async () => {
  const botId = startedBot();
  runtime("error");
  vi.stubGlobal("navigator", {
    locks: {
      request: (
        _name: string,
        _options: object,
        run: (lock: null) => unknown,
      ) => Promise.resolve(run(null)),
    },
  });

  await runBots(null);
  vi.unstubAllGlobals();

  const bot = useBotsStore.getState().bots[botId];
  expect(presenceOf(bot, useBotsLiveStore.getState().byBot[botId])).toBe(
    "failed",
  );
  expect(eventApi.searchEvents).not.toHaveBeenCalled();
});
