import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPROVE_OPTION_ID,
  DENY_OPTION_ID,
  answerBotDecision,
  budgetSpent,
  createBotResultPoster,
  createBotSchedule,
  handleBotControlAction,
  needsApproval,
  removeBotSchedule,
  replayMissedBotCommands,
  unansweredReceiptId,
  type BotDispatchContext,
  refreshTeammates,
} from "#/services/bot-control";
import { RECEIPT_RETRY_DELAYS_MS } from "#/services/client-tool-receipts";
import { botWorkspaceId } from "#/services/bot-modules";
import { listPending } from "#/services/neo-brain";
import {
  BOT_CONTROL_ACTION_KIND,
  BOT_CONTROL_COMMANDS,
  BOT_CONTROL_TOOL_NAME,
  BOT_RESULT_PREFIX,
} from "#/constants/bot-control";
import { isBotReceiptEvent } from "#/utils/bot-receipt";
import { useModelRoutingStore } from "#/stores/model-routing-store";
import {
  BOTS_STORAGE_KEY,
  activeMission,
  openDecisions,
  useBotsStore,
  type BotRecord,
} from "#/stores/bots-store";
import { useNeoBrainStore } from "#/stores/neo-brain-store";
import { readPersistedAppearance } from "#/themes/appearance";
import {
  MAX_TEAMMATES_PER_BOT,
  type BotAutonomy,
  type BotDraft,
} from "#/lib/bots/model";
import type { BotControlAction } from "#/types/agent-server/core";

const conversationApi = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  createConversation: vi.fn(),
  updateConversationTitle: vi.fn(),
  resolveConversationWorkingDir: vi.fn(),
  getRuntimeConversation: vi.fn(),
}));
const automationApi = vi.hoisted(() => ({
  toggleAutomation: vi.fn(),
  createAutomationDraft: vi.fn(),
  deleteAutomation: vi.fn(),
}));

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: conversationApi }),
);
vi.mock("#/api/automation-service/automation-service.api", () => ({
  default: automationApi,
}));
vi.mock("#/api/event-service/event-service.api", () => ({
  default: { searchEvents: vi.fn().mockResolvedValue({ items: [] }) },
}));

const CONVERSATION = "conv-bot";
const NOW = Date.parse("2026-12-01T10:00:00Z");

function action(
  command: string,
  payload?: Record<string, unknown>,
): BotControlAction {
  return {
    kind: BOT_CONTROL_ACTION_KIND,
    command,
    payload: payload ?? null,
  } as unknown as BotControlAction;
}

function parseReceipt(message: string): Record<string, unknown> {
  expect(message.startsWith(BOT_RESULT_PREFIX)).toBe(true);
  return JSON.parse(message.slice(BOT_RESULT_PREFIX.length));
}

function receiptsOf(postResult: ReturnType<typeof vi.fn>) {
  return postResult.mock.calls.map((call) => parseReceipt(call[0] as string));
}

async function dispatch(
  command: string,
  payload?: Record<string, unknown>,
  extra: Partial<BotDispatchContext> = {},
) {
  const postResult = vi.fn();
  await handleBotControlAction(action(command, payload), {
    postResult,
    conversationId: CONVERSATION,
    now: () => NOW,
    ...extra,
  });
  return receiptsOf(postResult);
}

async function answer(botId: string, decisionId: string, optionId: string) {
  const postResult = vi.fn();
  await answerBotDecision(botId, decisionId, optionId, {
    postResult,
    conversationId: CONVERSATION,
    now: () => NOW,
  });
  return receiptsOf(postResult);
}

function seedBot(draft: Partial<BotDraft> = {}): string {
  const store = useBotsStore.getState();
  const bot = store.createBot({ name: "Forge", ...draft })!;
  store.setConversationId(bot.id, CONVERSATION);
  return bot.id;
}

const botOf = (id: string): BotRecord => useBotsStore.getState().bots[id];

const SET_DARK = {
  module: "app",
  action: "appearance",
  args: { mode: "dark" },
};
const PAUSE_AUTOMATION = {
  module: "automations",
  action: "set_enabled",
  args: { automation_id: "auto-1", enabled: false },
};

describe("bot_control dispatcher", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useBotsStore.getState().reset();
    useNeoBrainStore.getState().reset();
    conversationApi.sendMessage.mockResolvedValue(undefined);
    conversationApi.updateConversationTitle.mockResolvedValue(undefined);
    conversationApi.resolveConversationWorkingDir.mockResolvedValue(null);
    conversationApi.createConversation.mockResolvedValue({
      app_conversation_id: "c2",
    });
    automationApi.toggleAutomation.mockResolvedValue({
      name: "Nightly",
      enabled: false,
    });
    automationApi.createAutomationDraft.mockResolvedValue({ id: "auto-9" });
    automationApi.deleteAutomation.mockResolvedValue(undefined);
  });

  it("describe returns the bot's identity, its enabled modules, autonomy and every command shape", async () => {
    seedBot({
      mission: "Keep the build green.",
      modules: ["testing", "app"],
      autonomy: "ask_first",
      budgetUsd: 4,
    });

    const [state] = await dispatch("describe", undefined, {
      costUsd: () => 1,
    });

    expect(state).toMatchObject({
      status: "ok",
      bot: {
        name: "Forge",
        mission: "Keep the build green.",
        autonomy: "ask_first",
        level: 1,
        rank: "rookie",
      },
      resumed: false,
      budget: { limit_usd: 4, spent_usd: 1, exhausted: false },
      current_mission: null,
      open_decisions: [],
    });
    expect(
      (state.modules as Array<{ module: string }>).map((m) => m.module),
    ).toEqual(["testing", "app"]);
    expect(Object.keys(state.commands as object).sort()).toEqual(
      [...BOT_CONTROL_COMMANDS].sort(),
    );
  });

  it("rejects an unknown command and a conversation no bot owns", async () => {
    seedBot();

    const [unknown] = await dispatch("explode");
    const [orphan] = await dispatch("describe", undefined, {
      conversationId: "conv-someone-else",
    });

    expect(unknown).toMatchObject({
      status: "rejected",
      reason: "unknown_command",
    });
    expect(unknown.valid_commands).toContain("describe");
    expect(orphan).toMatchObject({ status: "rejected", reason: "no_bot" });
  });

  it("refuses act and help on a module that is switched off, and logs the refusal", async () => {
    const id = seedBot({ modules: ["app"], autonomy: "autonomous" });

    const [acted] = await dispatch("act", {
      module: "testing",
      action: "list",
    });
    const [helped] = await dispatch("help", { module: "testing" });
    const [bogus] = await dispatch("act", { module: "nope", action: "list" });

    expect(acted).toMatchObject({
      status: "rejected",
      reason: "module_not_allowed",
      module: "testing",
      modules: ["app"],
    });
    expect(helped).toMatchObject({ reason: "module_not_allowed" });
    expect(bogus).toMatchObject({ reason: "unknown_module" });
    expect(botOf(id).activity.map((entry) => entry.kind)).toEqual(["refused"]);
    expect(botOf(id).stats.actions).toBe(0);
  });

  it("help lists an allowed module's actions with their effects; an unknown action is rejected with the valid ones", async () => {
    seedBot({ modules: ["app"] });

    const [help] = await dispatch("help", { module: "app" });
    const [unknown] = await dispatch("act", { module: "app", action: "fly" });

    expect(help).toMatchObject({ status: "ok", module: "app" });
    expect(help.actions).toContainEqual(
      expect.objectContaining({ action: "appearance", effect: "change" }),
    );
    expect(unknown).toMatchObject({
      status: "rejected",
      reason: "unknown_action",
    });
    expect(unknown.actions).toContain("places");
  });

  it.each<BotAutonomy>(["ask_first", "balanced", "autonomous"])(
    "runs a read action at once under %s and counts it",
    async (autonomy) => {
      const id = seedBot({ autonomy });

      const [result] = await dispatch("act", {
        module: "app",
        action: "places",
      });

      expect(result).toMatchObject({
        status: "ok",
        module: "app",
        action: "places",
      });
      expect(botOf(id).stats.actions).toBe(1);
      expect(botOf(id).activity.at(-1)).toMatchObject({
        kind: "module",
        module: "app",
      });
      expect(botOf(id).decisions).toEqual([]);
    },
  );

  it.each([
    ["ask_first", "read", false],
    ["ask_first", "change", true],
    ["ask_first", "risky", true],
    ["balanced", "read", false],
    ["balanced", "change", false],
    ["balanced", "risky", true],
    ["autonomous", "read", false],
    ["autonomous", "change", false],
    ["autonomous", "risky", false],
  ] as const)("needsApproval(%s, %s) is %s", (autonomy, effect, expected) => {
    expect(needsApproval(autonomy, effect)).toBe(expected);
  });

  it("the same held request sent again while its card is open reuses that card", async () => {
    const id = seedBot({ autonomy: "ask_first" });
    const task = { role: "tester", title: "check", task: "Run the check." };

    const [first] = await dispatch("delegate", task);
    const [again] = await dispatch("delegate", { ...task });
    const [other] = await dispatch("delegate", { ...task, title: "other" });

    const open = botOf(id).decisions.filter((d) => d.status === "open");
    expect(open).toHaveLength(2);
    expect(again).toMatchObject({
      status: "pending_user",
      decision_id: first.decision_id,
      already_waiting: true,
    });
    expect(other.decision_id).not.toBe(first.decision_id);
  });

  it("the same question asked again while its card is open reuses that card", async () => {
    const id = seedBot({ autonomy: "ask_first" });
    const question = { title: "Which branch?", options: ["main", "dev"] };

    const [first] = await dispatch("ask", question);
    const [again] = await dispatch("ask", question);

    expect(botOf(id).decisions).toHaveLength(1);
    expect(again).toMatchObject({
      status: "pending_user",
      decision_id: first.decision_id,
      already_waiting: true,
    });
  });

  it("ask_first holds a change behind an approval card and runs nothing", async () => {
    const id = seedBot({ autonomy: "ask_first" });

    const [held] = await dispatch("act", SET_DARK);

    const [decision] = botOf(id).decisions;
    expect(held).toMatchObject({
      status: "pending_user",
      held: "act",
      decision_id: decision.id,
    });
    expect(decision).toMatchObject({
      kind: "approval",
      status: "open",
      pending: { command: "act", payload: SET_DARK },
    });
    expect(decision.options.map((option) => option.id)).toEqual([
      APPROVE_OPTION_ID,
      DENY_OPTION_ID,
    ]);
    expect(readPersistedAppearance()).not.toBe("dark");
    expect(botOf(id)).toMatchObject({ mood: "alert", stats: { actions: 0 } });
  });

  it("balanced runs a change itself but holds a risky action", async () => {
    const id = seedBot({ autonomy: "balanced" });

    const [changed] = await dispatch("act", SET_DARK);
    const [risky] = await dispatch("act", PAUSE_AUTOMATION);

    expect(changed).toMatchObject({ status: "ok", mode: "dark" });
    expect(readPersistedAppearance()).toBe("dark");
    expect(risky).toMatchObject({ status: "pending_user", held: "act" });
    expect(automationApi.toggleAutomation).not.toHaveBeenCalled();
    expect(openDecisions(botOf(id))).toHaveLength(1);
    expect(botOf(id).stats.actions).toBe(1);
  });

  it("autonomous runs a risky action without asking", async () => {
    const id = seedBot({ autonomy: "autonomous" });

    const [result] = await dispatch("act", PAUSE_AUTOMATION);

    expect(result).toMatchObject({
      status: "ok",
      automation_id: "auto-1",
      enabled: false,
      link: "/automations/auto-1",
    });
    expect(automationApi.toggleAutomation).toHaveBeenCalledWith(
      "auto-1",
      false,
    );
    expect(botOf(id).decisions).toEqual([]);
  });

  it("a failing module call is reported as an error, never as a result", async () => {
    const id = seedBot({ autonomy: "autonomous" });
    automationApi.toggleAutomation.mockRejectedValue(new Error("503 from api"));

    const [result] = await dispatch("act", PAUSE_AUTOMATION);

    expect(result).toMatchObject({
      status: "error",
      module: "automations",
      detail: "503 from api",
    });
    expect(botOf(id).stats.actions).toBe(0);
    expect(botOf(id).activity.at(-1)?.kind).toBe("error");
  });

  it("approving a held action makes the studio run it and post the real result", async () => {
    const id = seedBot({ autonomy: "ask_first" });
    const [held] = await dispatch("act", SET_DARK);

    const [result] = await answer(
      id,
      held.decision_id as string,
      APPROVE_OPTION_ID,
    );

    expect(result).toMatchObject({
      status: "ok",
      action: "appearance",
      mode: "dark",
      decision_id: held.decision_id,
      approved_by_user: true,
    });
    expect(readPersistedAppearance()).toBe("dark");
    expect(botOf(id).decisions[0]).toMatchObject({
      status: "answered",
      answer: APPROVE_OPTION_ID,
    });
    expect(botOf(id).stats).toMatchObject({ decisionsAnswered: 1, actions: 1 });
  });

  it("a held action approved in another tab is not run again here", async () => {
    const id = seedBot({ autonomy: "ask_first" });
    const [held] = await dispatch("act", SET_DARK);
    const decisionId = held.decision_id as string;
    // The other tab saved its answer; no sync event has reached this tab.
    const saved = JSON.parse(localStorage.getItem(BOTS_STORAGE_KEY)!);
    saved.state.bots[id].decisions = saved.state.bots[id].decisions.map(
      (d: { id: string }) =>
        d.id === decisionId
          ? { ...d, status: "answered", answer: APPROVE_OPTION_ID }
          : d,
    );
    localStorage.setItem(BOTS_STORAGE_KEY, JSON.stringify(saved));

    expect(await answer(id, decisionId, APPROVE_OPTION_ID)).toEqual([]);
    expect(botOf(id).decisions[0]).toMatchObject({ status: "answered" });
    expect(botOf(id).stats.actions).toBe(0);
  });

  it("denying a held action runs nothing and posts a declined receipt", async () => {
    const id = seedBot({ autonomy: "ask_first" });
    const [held] = await dispatch("act", SET_DARK);
    const decisionId = held.decision_id as string;

    const [result] = await answer(id, decisionId, DENY_OPTION_ID);
    const again = await answer(id, decisionId, APPROVE_OPTION_ID);

    expect(result).toMatchObject({
      status: "denied",
      held: "act",
      decision_id: decisionId,
    });
    // An answered card cannot be answered a second time.
    expect(again).toEqual([]);
    expect(readPersistedAppearance()).not.toBe("dark");
    expect(botOf(id).decisions[0]).toMatchObject({
      status: "answered",
      answer: DENY_OPTION_ID,
    });
    expect(botOf(id).stats).toMatchObject({ decisionsAnswered: 1, actions: 0 });
    expect(botOf(id).activity.at(-1)?.kind).toBe("refused");
  });

  it("a spent budget refuses anything that changes something while reads still run", async () => {
    const id = seedBot({ autonomy: "autonomous", budgetUsd: 2 });
    const spent = { costUsd: () => 2.5 };

    const [change] = await dispatch("act", SET_DARK, spent);
    const [delegate] = await dispatch("delegate", { task: "Fix it" }, spent);
    const [read] = await dispatch(
      "act",
      { module: "app", action: "places" },
      spent,
    );

    expect(change).toMatchObject({
      status: "rejected",
      reason: "budget_exhausted",
      budget_usd: 2,
    });
    expect(delegate).toMatchObject({ reason: "budget_exhausted" });
    expect(read).toMatchObject({ status: "ok", action: "places" });
    expect(readPersistedAppearance()).not.toBe("dark");
    expect(conversationApi.createConversation).not.toHaveBeenCalled();
    expect(botOf(id).stats.actions).toBe(1);
  });

  it.each([
    [{ budgetUsd: 2 }, 2, true],
    [{ budgetUsd: 2 }, 1.99, false],
    [{ budgetUsd: 2 }, null, false],
    [{ budgetUsd: null }, 999, false],
  ])("budgetSpent(%o, %s) is %s", (bot, cost, expected) => {
    expect(budgetSpent(bot, cost)).toBe(expected);
  });

  it("ask needs a title and two to six options; the user's choice comes back as a receipt", async () => {
    const id = seedBot();
    const options = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ label: `Option ${i + 1}` }));

    const [tooFew] = await dispatch("ask", { title: "Q", options: options(1) });
    const [tooMany] = await dispatch("ask", {
      title: "Q",
      options: options(7),
    });
    const [untitled] = await dispatch("ask", { options: options(2) });
    const [asked] = await dispatch("ask", {
      title: "Which database?",
      options: [
        { id: "pg", label: "Postgres" },
        { id: "sqlite", label: "SQLite" },
      ],
    });
    const ignored = await answer(id, asked.decision_id as string, "mysql");
    const [answered] = await answer(id, asked.decision_id as string, "pg");

    for (const rejected of [tooFew, tooMany, untitled]) {
      expect(rejected).toMatchObject({
        status: "rejected",
        reason: "bad_question",
      });
    }
    expect(asked.status).toBe("pending_user");
    expect(ignored).toEqual([]);
    expect(answered).toEqual({
      status: "answered",
      decision_id: asked.decision_id,
      answer: "pg",
      label: "Postgres",
    });
    expect(botOf(id).decisions).toHaveLength(1);
    expect(botOf(id).decisions[0]).toMatchObject({
      kind: "question",
      status: "answered",
      answer: "pg",
    });
    expect(botOf(id).stats.decisionsAnswered).toBe(1);
  });

  // @spec NB-018 — Measured missions
  it("mission: charts a number only when it says where it came from", async () => {
    const id = seedBot();
    await dispatch("mission", {
      title: "Faster builds",
      metric: { name: "Build time", unit: "s", target: 60 },
    });
    const [unsourced] = await dispatch("mission", { reading: { value: 90 } });
    const [saved] = await dispatch("mission", {
      reading: { value: 90, source: "npm run build" },
    });
    await dispatch("mission", {
      reading: { value: 71, source: "npm run build" },
    });

    expect(unsourced).toMatchObject({ reason: "bad_reading" });
    expect(saved).toMatchObject({ status: "ok" });
    expect(botOf(id).missions[0].metric).toMatchObject({
      name: "Build time",
      target: 60,
      readings: [{ value: 90 }, { value: 71, source: "npm run build" }],
    });
  });

  it("reads the appearance without a card or budget, which only setting it needs", async () => {
    const id = seedBot({ autonomy: "ask_first", budgetUsd: 1 });

    const [read] = await dispatch(
      "act",
      { module: "app", action: "appearance" },
      { costUsd: () => 5 },
    );
    const [set] = await dispatch("act", SET_DARK);

    expect(read).toMatchObject({ status: "ok", action: "appearance" });
    expect(set).toMatchObject({ status: "pending_user" });
    expect(openDecisions(botOf(id))).toHaveLength(1);
  });

  it("does not put a teammate back to work once the budget is spent", async () => {
    const id = seedBot({ autonomy: "autonomous", budgetUsd: 1 });
    conversationApi.getRuntimeConversation.mockResolvedValue({
      status: "finished",
    });
    useBotsStore.getState().saveTeammate(id, {
      id: "mate-1",
      botId: id,
      role: "Engineer",
      title: "Engineer",
      task: "Fix it",
      conversationId: "conv-mate",
      model: "",
      status: "finished",
      lastMessage: "",
      startedAt: new Date(NOW).toISOString(),
      updatedAt: new Date(NOW).toISOString(),
    });
    const spent = { costUsd: () => 1 };

    const [sent] = await dispatch(
      "team",
      { to: "mate-1", message: "Now do the rest" },
      spent,
    );
    const [listed] = await dispatch("team", {}, spent);

    expect(sent).toMatchObject({ reason: "budget_exhausted" });
    expect(conversationApi.sendMessage).not.toHaveBeenCalled();
    expect(listed).toMatchObject({ status: "ok" });
  });

  it("mission: steps get ids of their own and keep their progress when the plan is sent again", async () => {
    seedBot();

    const [first] = await dispatch("mission", {
      title: "Ship it",
      steps: [{ id: "s2", title: "Write tests" }, "Fix the bug"],
    });
    const [{ id: tests }, { id: fix }] = (
      first.mission as { steps: { id: string }[] }
    ).steps;
    await dispatch("mission", { update: [{ id: tests, status: "done" }] });
    const [again] = await dispatch("mission", {
      steps: [{ id: "s2", title: "Write tests" }, "Fix the bug", "Deploy"],
    });

    expect(tests).not.toBe(fix);
    expect(again.mission).toMatchObject({
      steps: [
        { title: "Write tests", status: "done" },
        { title: "Fix the bug", status: "pending" },
        { title: "Deploy", status: "pending" },
      ],
    });
  });

  it("ask: tells the bot the option that was clicked when it reused an id", async () => {
    const id = seedBot();
    await dispatch("ask", {
      title: "Where to?",
      options: [
        { id: "a", label: "Staging" },
        { id: "a", label: "Production" },
      ],
    });
    const [decision] = openDecisions(botOf(id));

    const [receipt] = await answer(id, decision.id, decision.options[1].id);

    expect(receipt).toMatchObject({ status: "answered", label: "Production" });
  });

  it("mission: a saved plan is the active job and cannot close with unfinished steps or an open decision", async () => {
    const id = seedBot();

    const [none] = await dispatch("mission", { status: "active" });
    const [started] = await dispatch("mission", {
      title: "Ship login",
      steps: [{ id: "a", title: "Write tests" }, "Fix the bug"],
    });
    const [unfinished] = await dispatch("mission", {
      update: [{ id: "a", status: "done" }],
      status: "done",
    });
    const [unknownStep] = await dispatch("mission", {
      update: [{ id: "zzz", status: "done" }],
    });
    const [asked] = await dispatch("ask", {
      title: "Merge now?",
      options: ["Yes", "No"],
    });
    const [blocked] = await dispatch("mission", {
      update: [
        { id: "a", status: "done" },
        { id: "s2", status: "skipped" },
      ],
      status: "done",
    });
    await answer(id, asked.decision_id as string, "o1");
    const [done] = await dispatch("mission", {
      update: [
        { id: "a", status: "done" },
        { id: "s2", status: "skipped" },
      ],
      status: "done",
      summary: "Login ships.",
    });

    expect(none).toMatchObject({ status: "rejected", reason: "no_mission" });
    expect(started).toMatchObject({
      status: "ok",
      mission: {
        title: "Ship login",
        status: "active",
        steps: [
          { id: "a", title: "Write tests", status: "pending" },
          { id: "s2", title: "Fix the bug", status: "pending" },
        ],
      },
    });
    expect(unfinished).toMatchObject({
      status: "rejected",
      reason: "steps_unfinished",
      unfinished: ["s2"],
    });
    expect(unknownStep).toMatchObject({
      reason: "unknown_steps",
      unknown: ["zzz"],
    });
    expect(blocked).toMatchObject({
      status: "rejected",
      reason: "open_decisions",
    });
    expect(done).toMatchObject({ status: "ok", mission: { status: "done" } });
    expect(botOf(id).stats.missionsCompleted).toBe(1);
    expect(activeMission(botOf(id))).toBeNull();
    expect(botOf(id).missions).toHaveLength(1);
    expect(botOf(id).missions[0]).toMatchObject({
      summary: "Login ships.",
      endedAt: new Date(NOW).toISOString(),
    });
  });

  it("remember refuses a credential and queues a normal note for the user's review", async () => {
    const id = seedBot({ home: { kind: "folder", name: "/work/shop" } });
    const workspaceId = (await botWorkspaceId({
      bot: botOf(id),
      conversationId: CONVERSATION,
    }))!;

    const [secret] = await dispatch("remember", {
      statement: `The deploy key is ghp_${"a1B2".repeat(9)}`,
    });
    const [empty] = await dispatch("remember", { statement: "  " });
    const [noted] = await dispatch("remember", {
      statement: "Prices are stored as integer cents.",
      kind: "convention",
    });

    expect(secret).toMatchObject({
      status: "rejected",
      reason: "secret_detected",
    });
    expect(empty).toMatchObject({ reason: "missing_statement" });
    expect(noted).toMatchObject({
      status: "ok",
      outcome: "waiting_for_review",
    });
    const pending = listPending(workspaceId);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      layer: "convention",
      needsReview: true,
      candidate: {
        statement: "Prices are stored as integer cents.",
        provenance: { source: "agent-claim", conversationId: CONVERSATION },
      },
    });
    expect(botOf(id).stats.memories).toBe(1);
  });

  it("remember without a workspace says so instead of storing anything", async () => {
    const id = seedBot();

    const [result] = await dispatch("remember", {
      statement: "Prices are stored as integer cents.",
    });

    expect(result).toMatchObject({
      status: "rejected",
      reason: "no_workspace",
    });
    expect(botOf(id).stats.memories).toBe(0);
  });

  it("emote sets the mood and the spoken line without a receipt; an invalid mood keeps the current one", async () => {
    const id = seedBot();

    const valid = await dispatch("emote", { mood: "happy", say: "On it!" });
    const afterValid = { mood: botOf(id).mood, saying: botOf(id).saying };
    const invalid = await dispatch("emote", { mood: "furious", say: "Hm." });

    expect(valid).toEqual([]);
    expect(afterValid).toEqual({ mood: "happy", saying: "On it!" });
    expect(invalid).toEqual([]);
    expect(botOf(id).mood).toBe("happy");
  });

  it("log adds a line to the activity feed without a receipt", async () => {
    const id = seedBot();

    const receipts = await dispatch("log", { text: "Reading the suite" });

    expect(receipts).toEqual([]);
    expect(botOf(id).activity).toMatchObject([
      { kind: "note", text: "Reading the suite" },
    ]);
  });

  it("open rejects anything outside the app, offers a link, and navigates only on go", async () => {
    const id = seedBot();
    const navigate = vi.fn();

    const [external] = await dispatch(
      "open",
      { path: "https://evil.example/testing", go: true },
      { navigate },
    );
    const [linked] = await dispatch(
      "open",
      { path: "/testing/p1" },
      { navigate },
    );
    const [went] = await dispatch(
      "open",
      { path: "/testing/p1", go: true },
      { navigate },
    );

    expect(external).toMatchObject({
      status: "rejected",
      reason: "not_an_app_path",
    });
    expect(linked).toMatchObject({ status: "ok", navigated: false });
    expect(went).toMatchObject({
      status: "ok",
      path: "/testing/p1",
      navigated: true,
    });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/testing/p1");
    expect(botOf(id).activity[0]).toMatchObject({
      kind: "open",
      link: { path: "/testing/p1", label: "Neo Test" },
    });
  });

  it("delegate starts a teammate conversation and records it", async () => {
    const id = seedBot({ autonomy: "balanced" });

    const [missing] = await dispatch("delegate", { role: "Tester" });
    const [result] = await dispatch("delegate", {
      role: "Tester",
      task: "Write the login tests",
    });

    expect(missing).toMatchObject({
      status: "rejected",
      reason: "missing_task",
    });
    expect(result).toMatchObject({
      status: "ok",
      isolation: "none",
      teammate: { role: "Tester", status: "starting", conversation_id: "c2" },
    });
    expect(conversationApi.createConversation).toHaveBeenCalledTimes(1);
    expect(conversationApi.createConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        initialUserMsg: "Write the login tests",
        parentConversationId: CONVERSATION,
        extraSystemSuffix: expect.stringContaining("Forge"),
      }),
    );
    expect(botOf(id).teammates).toMatchObject([
      { role: "Tester", conversationId: "c2", task: "Write the login tests" },
    ]);
    expect(botOf(id).stats.delegations).toBe(1);
  });

  it("tells the lead which folder a teammate works in, at the start and in its report", async () => {
    const id = seedBot({
      autonomy: "balanced",
      home: { kind: "folder", name: "/work/shop" },
    });
    conversationApi.resolveConversationWorkingDir.mockImplementation(
      async (conversation: string) =>
        conversation === "c2" ? "/worktrees/c2/shop" : "/work/shop",
    );

    const [result] = await dispatch("delegate", { task: "Write the tests" });

    expect(result).toMatchObject({
      isolation: "worktree",
      teammate: { folder: "/worktrees/c2/shop" },
    });
    // Work left uncommitted in a copy nobody else looks at is lost.
    expect(
      conversationApi.createConversation.mock.calls[0][0].extraSystemSuffix,
    ).toContain("Commit your work there");

    conversationApi.getRuntimeConversation.mockResolvedValue({
      status: "finished",
    });
    const reports: string[] = [];
    await refreshTeammates(id, (message) => reports.push(message));
    expect(reports.join()).toContain('"folder":"/worktrees/c2/shop"');

    // In the lead's own folder the branch is the user's.
    conversationApi.createConversation.mockClear();
    await dispatch("delegate", { task: "Look around", isolation: "shared" });
    expect(
      conversationApi.createConversation.mock.calls[0][0].extraSystemSuffix,
    ).not.toContain("Commit your work");
  });

  it("delegate is refused while the team is full, and reports a failed launch", async () => {
    const id = seedBot({ autonomy: "balanced" });
    conversationApi.createConversation.mockRejectedValueOnce(
      new Error("server down"),
    );

    const [failed] = await dispatch("delegate", { task: "Try once" });
    for (let i = 0; i < MAX_TEAMMATES_PER_BOT; i += 1) {
      useBotsStore.getState().saveTeammate(id, {
        id: `mate-${i}`,
        botId: id,
        role: "Engineer",
        title: `Mate ${i}`,
        task: "Busy",
        conversationId: `c-${i}`,
        status: i % 2 ? "working" : "starting",
        lastMessage: "",
        startedAt: "2026-12-01T09:00:00.000Z",
        updatedAt: "2026-12-01T09:00:00.000Z",
      });
    }
    const [full] = await dispatch("delegate", { task: "One more" });

    expect(failed).toMatchObject({
      status: "error",
      reason: "launch_failed",
      detail: "server down",
    });
    expect(full).toMatchObject({ status: "rejected", reason: "team_full" });
    expect(conversationApi.createConversation).toHaveBeenCalledTimes(1);
    expect(botOf(id).teammates).toHaveLength(MAX_TEAMMATES_PER_BOT);
    expect(botOf(id).stats.delegations).toBe(0);
  });

  it("schedule is held under balanced; a schedule from the deck creates the automation and can be removed", async () => {
    const id = seedBot({
      autonomy: "balanced",
      mission: "Keep it green.",
      home: { kind: "folder", name: "/work/shop" },
    });
    const request = {
      name: "Morning check",
      prompt: "Run the suite",
      cron: "0 9 * * 1-5",
    };

    const [held] = await dispatch("schedule", request);
    const bad = await createBotSchedule(id, { ...request, cron: "tomorrow" });
    const created = await createBotSchedule(id, request);

    expect(held).toMatchObject({ status: "pending_user", held: "schedule" });
    expect(bad).toBe(false);
    expect(created).toBe(true);
    expect(automationApi.createAutomationDraft).toHaveBeenCalledTimes(1);
    expect(automationApi.createAutomationDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Forge: Morning check",
        prompt: expect.stringMatching(/\/work\/shop[\s\S]*Run the suite/),
        trigger: expect.objectContaining({
          type: "cron",
          schedule: "0 9 * * 1-5",
        }),
        enabled: true,
      }),
    );
    const [schedule] = botOf(id).schedules;
    expect(schedule).toMatchObject({
      automationId: "auto-9",
      name: "Morning check",
    });

    const removed = await removeBotSchedule(id, schedule.id);

    expect(removed).toBe(true);
    expect(automationApi.deleteAutomation).toHaveBeenCalledWith("auto-9");
    expect(botOf(id).schedules).toEqual([]);
  });

  it("a schedule runs on the bot's team model, and on the active profile when that model is gone", async () => {
    useModelRoutingStore.setState({
      profiles: [{ name: "haiku", model: "anthropic/claude-haiku-5-5" }],
    } as never);
    const id = seedBot({ autonomy: "autonomous", teamModel: "haiku" });
    const request = { name: "Nightly", prompt: "Run it", cron: "0 2 * * *" };

    await createBotSchedule(id, request);
    useBotsStore.getState().updateBot(id, { teamModel: "deleted-profile" });
    await createBotSchedule(id, request);

    const [first, second] = automationApi.createAutomationDraft.mock.calls;
    expect(first[0]).toMatchObject({ model: "haiku" });
    expect(second[0]).not.toHaveProperty("model");
  });

  it("a schedule whose automation was already deleted in Automations can still be removed", async () => {
    const id = seedBot({ autonomy: "autonomous" });
    await createBotSchedule(id, {
      name: "Nightly",
      prompt: "Run the suite",
      cron: "0 2 * * *",
    });
    const [schedule] = botOf(id).schedules;
    automationApi.deleteAutomation.mockRejectedValueOnce(
      Object.assign(new Error("Request failed with status code 404"), {
        response: { status: 404 },
      }),
    );

    const removed = await removeBotSchedule(id, schedule.id);

    expect(removed).toBe(true);
    expect(botOf(id).schedules).toEqual([]);
  });

  it("a schedule is kept when deleting its automation fails for another reason", async () => {
    const id = seedBot({ autonomy: "autonomous" });
    await createBotSchedule(id, {
      name: "Nightly",
      prompt: "Run the suite",
      cron: "0 2 * * *",
    });
    const [schedule] = botOf(id).schedules;
    automationApi.deleteAutomation.mockRejectedValueOnce(
      Object.assign(new Error("Request failed with status code 503"), {
        response: { status: 503 },
      }),
    );

    const removed = await removeBotSchedule(id, schedule.id);

    expect(removed).toBe(false);
    expect(botOf(id).schedules).toHaveLength(1);
  });

  it("replay runs a change that is seconds old: the page of a new chat listens a little late", async () => {
    const id = seedBot({ autonomy: "balanced" });
    const call = (eventId: string, secondsAgo: number) =>
      ({
        id: eventId,
        kind: "ActionEvent",
        source: "agent",
        timestamp: new Date(Date.now() - secondsAgo * 1000).toISOString(),
        tool_name: BOT_CONTROL_TOOL_NAME,
        tool_call_id: eventId,
        action: action("delegate", { task: `Job of ${eventId}` }),
      }) as never;

    await replayMissedBotCommands([call("late", 300), call("fresh", 3)], {
      postResult: vi.fn(),
      conversationId: CONVERSATION,
    });

    expect(botOf(id).teammates.map((mate) => mate.task)).toEqual([
      "Job of fresh",
    ]);
  });

  // @spec BF-560 — a page frozen or closed for more than ten minutes.
  it("replay runs an unanswered read over ten minutes old and records its receipt without starting the agent", async () => {
    seedBot({ autonomy: "autonomous" });
    conversationApi.sendMessage.mockClear();
    const postResult = vi.fn();
    const replayed = await replayMissedBotCommands(
      [
        {
          id: "r0",
          kind: "MessageEvent",
          source: "user",
          llm_message: {
            role: "user",
            content: [
              {
                type: "text",
                text: `${BOT_RESULT_PREFIX}${JSON.stringify({ status: "ok", action_id: "z0" })}`,
              },
            ],
          },
        } as never,
        {
          id: "late1",
          kind: "ActionEvent",
          source: "agent",
          timestamp: new Date(NOW - 30 * 60_000).toISOString(),
          tool_name: BOT_CONTROL_TOOL_NAME,
          tool_call_id: "late1",
          action: action("act", { module: "app", action: "places" }),
        } as never,
      ],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );
    await vi.waitFor(() =>
      expect(conversationApi.sendMessage).toHaveBeenCalledTimes(1),
    );

    expect(replayed).toEqual(["late1"]);
    expect(postResult).not.toHaveBeenCalled();
    expect(conversationApi.sendMessage.mock.calls[0][3]).toEqual({
      run: false,
    });
  });

  it("an action event is dispatched once; replay runs missed reads and answers missed changes with studio_was_away", async () => {
    const id = seedBot({ autonomy: "autonomous" });
    const postResult = vi.fn();
    const ctx = { postResult, conversationId: CONVERSATION, now: () => NOW };
    const event = (
      eventId: string,
      command: string,
      payload: Record<string, unknown>,
    ) =>
      ({
        id: eventId,
        kind: "ActionEvent",
        source: "agent",
        // Three minutes ago: missed, not merely early.
        timestamp: "2026-12-01T09:57:00Z",
        tool_name: BOT_CONTROL_TOOL_NAME,
        tool_call_id: eventId,
        action: action(command, payload),
      }) as never;
    const places = { module: "app", action: "places" };
    await handleBotControlAction(action("act", places), {
      ...ctx,
      actionId: "e0",
    });
    await handleBotControlAction(action("act", places), {
      ...ctx,
      actionId: "e0",
    });
    expect(postResult).toHaveBeenCalledTimes(1);
    postResult.mockClear();
    const history = [
      event("e0", "act", places),
      event("e1", "act", places),
      event("e2", "act", SET_DARK),
      event("e3", "emote", { mood: "happy" }),
      {
        id: "m1",
        kind: "MessageEvent",
        source: "user",
        llm_message: { role: "user", content: [] },
      } as never,
    ];

    const replayed = await replayMissedBotCommands(history, ctx);
    const second = await replayMissedBotCommands(history, ctx);

    expect(replayed).toEqual(["e1", "e2"]);
    expect(second).toEqual([]);
    expect(receiptsOf(postResult)).toMatchObject([
      { status: "ok", action: "places" },
      { status: "rejected", reason: "studio_was_away" },
    ]);
    expect(readPersistedAppearance()).not.toBe("dark");
    expect(botOf(id).handledActionIds).toEqual(["e0", "e1", "e2", "e3"]);
    expect(botOf(id).stats.actions).toBe(2);
  });

  it("isBotReceiptEvent hides receipts and runtime nudges, never a normal message", () => {
    const message = (text: string, source = "user") =>
      ({
        id: "e1",
        kind: "MessageEvent",
        source,
        timestamp: "2026-12-01T10:00:00Z",
        llm_message: { role: "user", content: [{ type: "text", text }] },
      }) as never;

    expect(
      isBotReceiptEvent(message(`${BOT_RESULT_PREFIX}{"status":"ok"}`)),
    ).toBe(true);
    expect(isBotReceiptEvent(message("keep going", "environment"))).toBe(true);
    expect(isBotReceiptEvent(message("Please run the tests"))).toBe(false);
  });
});

describe("bot_control regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useBotsStore.getState().reset();
    automationApi.toggleAutomation.mockResolvedValue({
      id: "auto-1",
      enabled: false,
    });
  });

  it("treats an unrecognised autonomy value as the most careful one", () => {
    expect(needsApproval("careful" as BotAutonomy, "change")).toBe(true);
    const id = seedBot({ autonomy: "ask_first" });

    useBotsStore
      .getState()
      .updateBot(id, { autonomy: "careful" as BotAutonomy });

    expect(botOf(id).autonomy).toBe("ask_first");
  });

  it("refuses a second job while one is in progress and logs a start only when one was saved", async () => {
    const id = seedBot();
    await dispatch("mission", { title: "Old", steps: ["one"] });

    const [second] = await dispatch("mission", { title: "New", new: true });
    const [badUpdate] = await dispatch("mission", {
      update: [{ id: "zzz", status: "done" }],
    });

    expect(second).toMatchObject({ reason: "mission_active" });
    expect(badUpdate).toMatchObject({ reason: "unknown_steps" });
    expect(activeMission(botOf(id))?.title).toBe("Old");
    expect(
      botOf(id).activity.filter((entry) => entry.text.startsWith("Started")),
    ).toHaveLength(1);
  });

  it("keeps the speech bubble when a mood change says nothing", async () => {
    const id = seedBot();
    await dispatch("emote", { mood: "happy", say: "On it!" });

    await dispatch("emote", { mood: "working" });

    expect(botOf(id)).toMatchObject({ mood: "working", saying: "On it!" });
  });

  it("does not run an approved action whose module was switched off meanwhile", async () => {
    const id = seedBot({ autonomy: "ask_first" });
    await dispatch("act", PAUSE_AUTOMATION);
    const [decision] = openDecisions(botOf(id));
    useBotsStore.getState().updateBot(id, { modules: ["app"] });

    const [result] = await answer(id, decision.id, APPROVE_OPTION_ID);

    expect(result).toMatchObject({ status: "rejected", reason: "module_off" });
    expect(automationApi.toggleAutomation).not.toHaveBeenCalled();
  });

  it("delivers a receipt again when the server refuses the first try", async () => {
    vi.useFakeTimers();
    try {
      conversationApi.sendMessage
        .mockRejectedValueOnce(new Error("timeout"))
        .mockResolvedValue(undefined);

      createBotResultPoster(CONVERSATION)("[neobot result] {}");
      await vi.advanceTimersByTimeAsync(RECEIPT_RETRY_DELAYS_MS[0]);
      await vi.runAllTimersAsync();

      expect(conversationApi.sendMessage).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // @spec NB-003 — One client tool, twelve frozen commands
  it.each([
    ["nothing followed it", "ok", [], 5, "r1"],
    ["the reply was already being written", "ok", [["message", 1]], 5, "r1"],
    ["the turn was already finishing", "ok", [["FinishAction", 1]], 5, "r1"],
    ["the bot replied to it", "ok", [["message", 20]], 30, null],
    ["the bot acted on it", "ok", [["BotControlAction", 1]], 5, null],
    ["it only saved the plan", 'ok","mission":"', [["message", 1]], 5, null],
    ["it waits for the user", "pending_user", [], 5, null],
    ["it is from an earlier visit", "ok", [], 600, null],
  ] as [string, string, [string, number][], number, string | null][])(
    "finds a receipt the bot still owes an answer when %s",
    (_case, status, followers, nowSeconds, expected) => {
      const at = (seconds: number) =>
        new Date(NOW + seconds * 1000).toISOString();
      const message = (
        id: string,
        source: string,
        text: string,
        timestamp: string,
      ) => ({
        id,
        kind: "MessageEvent",
        source,
        timestamp,
        llm_message: {
          role: source === "agent" ? "assistant" : "user",
          content: [{ type: "text", text }],
        },
      });
      const events = [
        message(
          "r1",
          "user",
          `${BOT_RESULT_PREFIX}{"status":"${status}"}`,
          at(0),
        ),
        ...followers.map(([kind, seconds], index) =>
          kind === "message"
            ? message(`f${index}`, "agent", "I will confirm.", at(seconds))
            : {
                id: `f${index}`,
                source: "agent",
                timestamp: at(seconds),
                tool_name: "tool",
                tool_call_id: "call",
                action: { kind },
              },
        ),
      ];

      const found = unansweredReceiptId(
        events as never,
        NOW + nowSeconds * 1000,
      );

      expect(found).toBe(expected);
    },
  );

  it.each([
    ["nothing, when it looked something up", '{"status":"ok"}', null],
    [
      "the answer to another card",
      '{"status":"connected","decision_id":"d"}',
      "r",
    ],
  ])(
    "leaves the user their turn while a card waits, except for %s",
    (_name, receipt, expected) => {
      const at = (seconds: number) => new Date(NOW + seconds * 1000);
      const said = (id: string, source: string, text: string, when: Date) => ({
        id,
        source,
        timestamp: when.toISOString(),
        llm_message: { role: source, content: [{ type: "text", text }] },
      });
      const events = [
        said("r", "user", `${BOT_RESULT_PREFIX}${receipt}`, at(0)),
        said("a", "agent", "Please sign in on the card.", at(1)),
      ];
      expect(unansweredReceiptId(events as never, NOW + 5000, true)).toBe(
        expected,
      );
    },
  );
});

describe("historic actions re-sent by the socket (BF-273)", () => {
  it("answers a fresh call from a conversation with no bot once, and an old one never", async () => {
    useBotsStore.getState().reset();
    const postResult = vi.fn();
    const ctx = { postResult, conversationId: "conv-orphan", now: () => NOW };

    await handleBotControlAction(action("describe"), {
      ...ctx,
      actionId: "fresh-1",
      actionAt: "2026-12-01T09:59:50Z",
    });
    await handleBotControlAction(action("describe"), {
      ...ctx,
      actionId: "fresh-1",
      actionAt: "2026-12-01T09:59:50Z",
    });
    await handleBotControlAction(action("describe"), {
      ...ctx,
      actionId: "old-1",
      actionAt: "2026-11-01T09:00:00Z",
    });

    expect(receiptsOf(postResult)).toEqual([
      expect.objectContaining({ reason: "no_bot" }),
    ]);
  });
});

describe("mount-time replay of an old conversation (BF-279)", () => {
  const MONTH_OLD = "2026-11-01T09:00:00Z";
  const ONE_MINUTE_OLD = "2026-12-01T09:59:00Z";

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useBotsStore.getState().reset();
  });

  const call = (
    id: string,
    command: string,
    timestamp: string,
    payload: Record<string, unknown> = {},
  ) =>
    ({
      id,
      kind: "ActionEvent",
      source: "agent",
      timestamp,
      tool_name: BOT_CONTROL_TOOL_NAME,
      tool_call_id: id,
      action: action(command, payload),
    }) as never;
  const receipt = (id: string, timestamp: string) =>
    ({
      id,
      kind: "MessageEvent",
      source: "user",
      timestamp,
      llm_message: {
        role: "user",
        content: [{ type: "text", text: `${BOT_RESULT_PREFIX}{}` }],
      },
    }) as never;
  const agentMessage = (id: string, timestamp: string) =>
    ({
      id,
      kind: "MessageEvent",
      source: "agent",
      timestamp,
      llm_message: { role: "assistant", content: [] },
    }) as never;

  it("posts nothing for answered calls even when the handled list is empty", async () => {
    const id = seedBot({ autonomy: "autonomous" });
    const postResult = vi.fn();

    const replayed = await replayMissedBotCommands(
      [
        call("o1", "describe", MONTH_OLD),
        receipt("r1", MONTH_OLD),
        call("o2", "act", MONTH_OLD, SET_DARK),
        receipt("r2", MONTH_OLD),
        call("o3", "describe", ONE_MINUTE_OLD),
        agentMessage("a1", ONE_MINUTE_OLD),
      ],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );

    expect(replayed).toEqual([]);
    expect(postResult).not.toHaveBeenCalled();
    expect(botOf(id).handledActionIds).toEqual(
      expect.arrayContaining(["o1", "o2", "o3"]),
    );
  });

  it("never answers a month-old trailing call that has no receipt", async () => {
    seedBot({ autonomy: "autonomous" });
    const postResult = vi.fn();

    await replayMissedBotCommands(
      [
        call("o4", "describe", MONTH_OLD),
        call("o5", "act", MONTH_OLD, SET_DARK),
      ],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );
    await handleBotControlAction(action("describe"), {
      postResult,
      conversationId: CONVERSATION,
      actionId: "o6",
      actionAt: MONTH_OLD,
      now: () => NOW,
    });

    expect(postResult).not.toHaveBeenCalled();
  });

  it("still replays a call missed a minute ago", async () => {
    seedBot({ autonomy: "autonomous" });
    const postResult = vi.fn();

    const replayed = await replayMissedBotCommands(
      [call("f1", "describe", ONE_MINUTE_OLD)],
      { postResult, conversationId: CONVERSATION, now: () => NOW },
    );

    expect(replayed).toEqual(["f1"]);
    expect(receiptsOf(postResult)[0]).toMatchObject({ status: "ok" });
  });
});
