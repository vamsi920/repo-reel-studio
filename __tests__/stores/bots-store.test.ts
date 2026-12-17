import { beforeEach, describe, expect, it } from "vitest";
import {
  BOTS_STORAGE_KEY,
  MAX_ACTIVITY,
  activeMission,
  botConversationIds,
  displayMood,
  findBotForConversation,
  listBots,
  openDecisions,
  useBotsStore,
} from "#/stores/bots-store";
import {
  BOT_NAME_MAX,
  MAX_BOTS,
  type BotDecision,
  type BotMission,
} from "#/lib/bots/model";

const store = () => useBotsStore.getState();
const bot = (id: string) => store().bots[id];

function decision(id: string): BotDecision {
  return {
    id,
    botId: "x",
    kind: "question",
    title: "Which one?",
    detail: "",
    options: [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ],
    status: "open",
    answer: null,
    askedAt: "2026-12-01T10:00:00.000Z",
    answeredAt: null,
  };
}

function mission(id: string, status: BotMission["status"]): BotMission {
  return {
    id,
    botId: "x",
    title: id,
    status,
    steps: [],
    summary: "",
    startedAt: "2026-12-01T10:00:00.000Z",
    endedAt: null,
  };
}

describe("bots store", () => {
  beforeEach(() => {
    store().reset();
  });

  it("creates a bot with an empty record and lists it", () => {
    const created = store().createBot({ name: "Forge", modules: ["app"] })!;

    expect(bot(created.id)).toMatchObject({
      name: "Forge",
      modules: ["app"],
      missions: [],
      activity: [],
      decisions: [],
      teammates: [],
      schedules: [],
      handledActionIds: [],
    });
    expect(listBots().map((b) => b.id)).toEqual([created.id]);
  });

  it("updates through the same rules as creation and ignores an unknown bot", () => {
    const { id } = store().createBot({ name: "Forge", budgetUsd: 5 })!;

    store().updateBot(id, {
      name: "   ",
      tagline: "  Ships things  ",
      look: { primary: "not-a-colour", species: "cat" },
      modules: ["testing", "bogus" as never],
      autonomy: "ask_first",
      budgetUsd: -1,
    });
    store().updateBot("missing", { name: "Ghost" });

    expect(bot(id)).toMatchObject({
      name: "Forge",
      tagline: "Ships things",
      modules: ["testing"],
      autonomy: "ask_first",
      budgetUsd: null,
    });
    // A bad colour keeps the default; the valid part of the edit lands.
    expect(bot(id).look).toMatchObject({ species: "cat", primary: "#7c5cff" });
    expect(Object.keys(store().bots)).toEqual([id]);
  });

  it("takes direction overrides out of a renamed and an already stored bot", async () => {
    const { id } = store().createBot({ name: "Forge" })!;
    store().updateBot(id, { name: "\u202ERex", tagline: "a\u2066b" });
    expect(bot(id)).toMatchObject({ name: "Rex", tagline: "ab" });

    localStorage.setItem(
      BOTS_STORAGE_KEY,
      JSON.stringify({
        state: { bots: { [id]: { ...bot(id), name: "Old\u202Etob" } } },
        version: 1,
      }),
    );
    await useBotsStore.persist.rehydrate();

    expect(bot(id).name).toBe("Oldtob");
  });

  it("duplicates the design but none of the history", () => {
    const source = store().createBot({
      name: "Forge",
      mission: "Keep it green",
      modules: ["testing"],
      autonomy: "autonomous",
    })!;
    store().setConversationId(source.id, "conv-1");
    store().bumpStat(source.id, "actions");
    store().addDecision(source.id, decision("d1"));

    const copy = store().duplicateBot(source.id)!;

    expect(copy.id).not.toBe(source.id);
    expect(copy).toMatchObject({
      name: "Forge 2",
      mission: "Keep it green",
      modules: ["testing"],
      autonomy: "autonomous",
      conversationId: null,
      decisions: [],
    });
    expect(copy.stats.actions).toBe(0);
    expect(store().duplicateBot("missing")).toBeNull();
  });

  // BF-240: a copy could carry exactly its source's name.
  it("gives every copy a name of its own, also copies of copies and long names", () => {
    const forge = store().createBot({ name: "Forge" })!;
    const second = store().duplicateBot(forge.id)!;
    const third = store().duplicateBot(forge.id)!;
    const fourth = store().duplicateBot(second.id)!;
    const long = store().createBot({ name: "x".repeat(BOT_NAME_MAX) })!;
    const longCopy = store().duplicateBot(long.id)!;

    expect([second.name, third.name, fourth.name]).toEqual([
      "Forge 2",
      "Forge 3",
      "Forge 4",
    ]);
    expect(longCopy.name).toMatch(/^x+ 2$/);
    expect(longCopy.name).toHaveLength(BOT_NAME_MAX);
  });

  it("removes a bot", () => {
    const keep = store().createBot({ name: "Keep" })!;
    const drop = store().createBot({ name: "Drop" })!;

    store().removeBot(drop.id);

    expect(Object.keys(store().bots)).toEqual([keep.id]);
  });

  it("refuses to create or duplicate past MAX_BOTS", () => {
    const first = store().createBot({ name: "Bot 0" })!;
    for (let i = 1; i < MAX_BOTS; i += 1) {
      store().createBot({ name: `Bot ${i}` });
    }

    const extra = store().createBot({ name: "One too many" });
    const copy = store().duplicateBot(first.id);

    expect(extra).toBeNull();
    expect(copy).toBeNull();
    expect(Object.keys(store().bots)).toHaveLength(MAX_BOTS);
  });

  it("lets only one bot follow the user", () => {
    const a = store().createBot({ name: "A" })!;
    const b = store().createBot({ name: "B" })!;
    store().setFollow(a.id, true);

    store().setFollow(b.id, true);

    expect(bot(a.id).follow).toBe(false);
    expect(bot(b.id).follow).toBe(true);

    store().setFollow(b.id, false);

    expect(Object.values(store().bots).some((x) => x.follow)).toBe(false);
  });

  it("caps the activity feed at the newest entries and records when the bot was last active", () => {
    const { id } = store().createBot({ name: "Busy" })!;

    for (let i = 0; i < MAX_ACTIVITY + 5; i += 1) {
      store().appendActivity(id, {
        id: `a${i}`,
        at: `2026-12-01T10:00:00.${String(i).padStart(3, "0")}Z`,
        kind: "note",
        text: `line ${i}`,
      });
    }

    const { activity, stats } = bot(id);
    expect(activity).toHaveLength(MAX_ACTIVITY);
    expect(activity[0].id).toBe("a5");
    expect(activity[activity.length - 1]).toMatchObject({
      id: `a${MAX_ACTIVITY + 4}`,
      botId: id,
    });
    expect(stats.lastActiveAt).toBe(activity[activity.length - 1].at);
  });

  it("markActionHandled dedupes replayed actions until a new conversation starts", () => {
    const { id } = store().createBot({ name: "Replay" })!;

    const first = store().markActionHandled(id, "evt-1");
    const second = store().markActionHandled(id, "evt-1");
    const unknownBot = store().markActionHandled("missing", "evt-1");

    expect([first, second, unknownBot]).toEqual([true, false, false]);
    expect(bot(id).handledActionIds).toEqual(["evt-1"]);

    store().setConversationId(id, "conv-2");

    expect(store().markActionHandled(id, "evt-1")).toBe(true);
  });

  it("answers an open decision once", () => {
    const { id } = store().createBot({ name: "Asker" })!;
    store().addDecision(id, decision("d1"));
    store().addDecision(id, decision("d2"));

    store().answerDecision(id, "d1", "a");
    store().answerDecision(id, "d1", "b");

    const [d1] = bot(id).decisions;
    expect(d1).toMatchObject({ status: "answered", answer: "a" });
    expect(d1.answeredAt).not.toBeNull();
    expect(openDecisions(bot(id)).map((d) => d.id)).toEqual(["d2"]);
  });

  it("treats the latest unfinished mission as the active one", () => {
    const { id } = store().createBot({ name: "Planner" })!;
    store().saveMission(id, mission("m1", "active"));
    store().saveMission(id, mission("m2", "blocked"));
    store().saveMission(id, mission("m3", "done"));

    expect(activeMission(bot(id))?.id).toBe("m2");

    store().saveMission(id, mission("m2", "failed"));
    store().saveMission(id, mission("m1", "done"));

    expect(activeMission(bot(id))).toBeNull();
    expect(bot(id).missions).toHaveLength(3);
  });

  it("finds the bot that owns a conversation", () => {
    const a = store().createBot({ name: "A" })!;
    store().createBot({ name: "B" });
    store().setConversationId(a.id, "conv-a");

    expect(findBotForConversation("conv-a")?.id).toBe(a.id);
    expect(findBotForConversation("conv-other")).toBeNull();
    expect(findBotForConversation(null)).toBeNull();
  });

  it("shows a failed run instead of the stored mood while the conversation errored", () => {
    const { id } = store().createBot({ name: "Forge" })!;
    store().setMood(id, "happy");

    expect(displayMood(bot(id), "error")).toEqual({
      mood: "confused",
      runFailed: true,
    });
    expect(displayMood(bot(id), "stuck").runFailed).toBe(true);
    expect(displayMood(bot(id), "running")).toEqual({
      mood: "working",
      runFailed: false,
    });
    expect(displayMood(bot(id), "finished")).toEqual({
      mood: "happy",
      runFailed: false,
    });
  });

  it("lists the bot's own conversation and its teammates' conversations", () => {
    const { id } = store().createBot({ name: "Forge" })!;
    expect(botConversationIds(bot(id))).toEqual([]);
    store().setConversationId(id, "conv-main");
    store().saveTeammate(id, {
      id: "mate-1",
      botId: id,
      role: "Engineer",
      title: "Mate",
      task: "Busy",
      conversationId: "conv-mate",
      status: "finished",
      lastMessage: "",
      startedAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-01T09:00:00.000Z",
    });

    expect(botConversationIds(bot(id))).toEqual(["conv-main", "conv-mate"]);
  });
});
