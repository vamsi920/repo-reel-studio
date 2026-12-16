import { describe, expect, it } from "vitest";
import {
  BOT_MODULES,
  BOT_NAME_MAX,
  DEFAULT_LOOK,
  createBot,
  emptyStats,
  experienceOf,
  exportBot,
  importBot,
  levelOf,
  normalizeBudget,
  normalizeLook,
  normalizeModules,
  normalizePersonality,
  type BotAutonomy,
  type BotModule,
} from "#/lib/bots/model";
import {
  BLANK_TEMPLATE_ID,
  TEMPLATE_LIBRARY,
  draftFromGoal,
  matchTemplate,
  draftFromTemplate,
  findTemplate,
} from "#/lib/bots/templates";
import { buildBotBrief, personalityLines } from "#/lib/bots/brief";
import { BOT_CONTROL_CLIENT_TOOL } from "#/api/bot-control-client-tool";
import {
  BOT_CONTROL_COMMANDS,
  BOT_CONTROL_TOOL_NAME,
  BOT_RESULT_PREFIX,
} from "#/constants/bot-control";

const NOW = "2026-12-01T10:00:00.000Z";

describe("bot model", () => {
  it("clamps the name, falls back when it is blank and defaults to every module", () => {
    const long = createBot({ name: `  ${"x".repeat(60)}  ` }, NOW, "bot-1");
    const blank = createBot({ name: "   " }, NOW, "bot-2");

    expect(long.name).toBe("x".repeat(BOT_NAME_MAX));
    expect(blank.name).toBe("Neo Bot");
    expect(long.modules).toEqual([...BOT_MODULES]);
    expect(long).toMatchObject({
      id: "bot-1",
      autonomy: "balanced",
      budgetUsd: null,
      conversationId: null,
      follow: false,
      createdAt: NOW,
    });
  });

  it("drops direction overrides from a name and tagline, typed or imported", () => {
    const created = createBot({ name: "\u202ERex\u2069", tagline: "\u202Aok" });
    const file = JSON.parse(exportBot(created));
    file.bot.name = "\u202ERex";
    const imported = importBot(JSON.stringify(file));
    const nameless = importBot(
      JSON.stringify({ ...file, bot: { ...file.bot, name: "\u202E" } }),
    );

    expect(created).toMatchObject({ name: "Rex", tagline: "ok" });
    expect(imported).toMatchObject({ ok: true, draft: { name: "Rex" } });
    expect(nameless).toEqual({ ok: false, reason: "no_name" });
  });

  it("normalizers replace a bad hex or species and clamp traits", () => {
    const look = normalizeLook({
      species: "dragon" as never,
      primary: "red",
      secondary: "#ABCDEF",
      eyes: "star",
    });
    const personality = normalizePersonality({
      humor: 400,
      warmth: -3,
      detail: 12.6,
      emoji: "yes" as never,
      catchphrase: "z".repeat(300),
    });

    expect(look).toEqual({
      ...DEFAULT_LOOK,
      secondary: "#ABCDEF",
      eyes: "star",
    });
    expect(personality).toMatchObject({
      humor: 100,
      warmth: 0,
      detail: 13,
      emoji: false,
    });
    expect(personality.catchphrase).toHaveLength(120);
    expect(normalizeModules(["app", "nope", "testing"])).toEqual([
      "testing",
      "app",
    ]);
    expect(normalizeModules("app")).toEqual([]);
  });

  it.each([
    [12.345, 12.35],
    [5, 5],
    [0, null],
    [-4, null],
    [Number.NaN, null],
    ["10", null],
    [undefined, null],
  ])("normalizes a budget of %s to %s", (input, expected) => {
    expect(normalizeBudget(input)).toBe(expected);
  });

  it.each([2, 3, 4, 5, 10])("level %i starts at 50*n*(n-1) experience", (n) => {
    const floor = 50 * n * (n - 1);
    const at = levelOf({ ...emptyStats(), actions: floor / 5 });
    const below = levelOf({ ...emptyStats(), actions: floor / 5 - 1 });

    expect(at).toMatchObject({ level: n, xp: floor, floor, progress: 0 });
    expect(below.level).toBe(n - 1);
  });

  it("counts experience from recorded work only and starts a new bot as a level 1 rookie", () => {
    const xp = experienceOf({
      actions: 2,
      missionsCompleted: 1,
      decisionsAnswered: 3,
      delegations: 1,
      memories: 1,
      lastActiveAt: null,
    });

    expect(xp).toBe(10 + 60 + 30 + 20 + 8);
    expect(levelOf(emptyStats())).toMatchObject({
      level: 1,
      rank: "rookie",
      ceiling: 100,
    });
  });

  it("export then import keeps the look, personality and modules but never arrives autonomous", () => {
    const bot = createBot(
      {
        name: "Forge",
        look: { species: "fox", primary: "#112233", accessory: "crown" },
        personality: { humor: 90, emoji: true, catchphrase: "Ship it." },
        voice: { enabled: true, voiceUri: "com.apple.voice.Samantha" },
        modules: ["testing", "app"],
        autonomy: "autonomous",
        budgetUsd: 7.5,
        mission: "Keep the build green.",
      },
      NOW,
    );

    const result = importBot(exportBot(bot));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft).toMatchObject({
      name: "Forge",
      look: bot.look,
      personality: bot.personality,
      modules: ["testing", "app"],
      mission: "Keep the build green.",
      budgetUsd: 7.5,
      autonomy: "balanced",
    });
    // The device-specific voice is not shared, and no history or id travels.
    expect(result.draft.voice).toMatchObject({ enabled: true, voiceUri: "" });
    expect(exportBot(bot)).not.toContain(bot.id);
  });

  it.each([
    ["{nope", "not_json"],
    [
      JSON.stringify({ kind: "something-else", bot: { name: "A" } }),
      "not_a_bot",
    ],
    [JSON.stringify({ kind: "neo-bot" }), "not_a_bot"],
    [JSON.stringify({ kind: "neo-bot", bot: { name: "  " } }), "no_name"],
  ])("refuses the import %s as %s", (text, reason) => {
    expect(importBot(text)).toEqual({ ok: false, reason });
  });
});

describe("bot templates", () => {
  it("every template has a unique id, valid modules and starters, and yields a creatable draft", () => {
    const all = [...TEMPLATE_LIBRARY, findTemplate(BLANK_TEMPLATE_ID)];
    const ids = all.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const template of all) {
      const bot = createBot(draftFromTemplate(template), NOW);

      expect(template.modules.length).toBeGreaterThan(0);
      expect(normalizeModules(template.modules)).toHaveLength(
        template.modules.length,
      );
      expect(template.starters.length).toBeGreaterThan(0);
      expect(template.starters.every((s) => s.trim().length > 0)).toBe(true);
      // Nothing in the template needed correcting to become a bot.
      expect(bot).toMatchObject({
        name: template.name,
        templateId: template.id,
        look: template.look,
        personality: template.personality,
        autonomy: template.autonomy,
      });
      expect([...bot.modules].sort()).toEqual([...template.modules].sort());
    }
  });

  // @spec NB-017 — Goal-first creation
  it.each([
    ["Keep main green: find why CI fails and fix flaky tests", "ci-doctor"],
    ["get every open pull request reviewed and merged", "pr-shepherd"],
    ["write documentation for our API", "tech-writer"],
    ["upgrade outdated dependencies every week", "dependency-keeper"],
    ["find security vulnerabilities and leaked secrets", "security-bot"],
    ["make the checkout page faster", "performance"],
    ["water my plants", BLANK_TEMPLATE_ID],
    ["", BLANK_TEMPLATE_ID],
  ])("matches the goal %j to %s", (goal, id) => {
    expect(matchTemplate(goal).id).toBe(id);
  });

  it("gives a goal-made bot the user's words as its mission", () => {
    const bot = createBot(draftFromGoal("  Fix our flaky CI.  "), NOW);
    expect(bot.mission).toBe("Fix our flaky CI.");
    expect(bot.checkIn).toBe("daily");
    expect(bot.modules).toContain("team");
  });

  it("findTemplate falls back to the blank template", () => {
    expect(findTemplate("software-factory").id).toBe("software-factory");
    expect(findTemplate("no-such-template").id).toBe(BLANK_TEMPLATE_ID);
    expect(findTemplate(undefined).id).toBe(BLANK_TEMPLATE_ID);
  });
});

describe("bot brief", () => {
  const modules: BotModule[] = ["testing", "knowledge"];
  const bot = createBot(
    {
      name: "Sentinel",
      mission: "Own the nightly test run.",
      instructions: "Report before 9am.",
      modules,
      budgetUsd: 3,
    },
    NOW,
  );

  it("carries the name, mission, instructions, tool, receipt prefix and budget", () => {
    const brief = buildBotBrief(bot);

    expect(brief).toContain("You are Sentinel");
    expect(brief).toContain("Mission: Own the nightly test run.");
    expect(brief).toContain("Standing instructions: Report before 9am.");
    expect(brief).toContain(BOT_CONTROL_TOOL_NAME);
    expect(brief).toContain(BOT_RESULT_PREFIX.trim());
    expect(brief).toContain("Budget: $3");
    expect(brief).not.toMatch(/\n\n\n/);
  });

  it("lists only the modules that are switched on", () => {
    const line = (text: string) =>
      text.split("\n").find((l) => l.startsWith("Modules you may operate:"));

    const listed = line(buildBotBrief(bot))!
      .slice("Modules you may operate: ".length)
      .split(".")[0]
      .split(", ");

    expect(listed).toEqual(["knowledge", "testing"]);
    expect(line(buildBotBrief({ ...bot, modules: [] }))).toContain(
      "Modules you may operate: none.",
    );
  });

  it("tells the bot that people come from the Team module, not from its own teammates", () => {
    const line = buildBotBrief(createBot({ name: "Rex" }))
      .split("\n")
      .find((l) => l.startsWith("- team:"));

    expect(line).toContain("only bots you delegated to");
    expect(line).toContain('act on module "team"');
  });

  it("gives each autonomy level its own line", () => {
    const levels: BotAutonomy[] = ["ask_first", "balanced", "autonomous"];

    const lines = levels.map(
      (autonomy) =>
        buildBotBrief({ ...bot, autonomy })
          .split("\n")
          .find((l) => l.startsWith("Autonomy:"))!,
    );

    expect(new Set(lines).size).toBe(3);
    expect(lines[0]).toContain("ASK FIRST");
    expect(lines[1]).toContain("BALANCED");
    expect(lines[2]).toContain("AUTONOMOUS");
  });

  it("turns personality into voice lines by band, with emoji and catchphrase", () => {
    const quiet = personalityLines({
      humor: 0,
      warmth: 50,
      directness: 100,
      energy: 50,
      detail: 50,
      emoji: false,
      catchphrase: "",
    });
    const loud = personalityLines({
      humor: 100,
      warmth: 50,
      directness: 0,
      energy: 50,
      detail: 50,
      emoji: true,
      catchphrase: "Ship it.",
    });

    expect(quiet).toHaveLength(6);
    expect(quiet).toContain("Stay serious; no jokes.");
    expect(quiet).toContain("Do not use emoji.");
    expect(loud).toHaveLength(7);
    expect(loud[0]).not.toBe(quiet[0]);
    expect(loud[2]).not.toBe(quiet[2]);
    expect(loud[6]).toContain('"Ship it."');
  });

  it("together with the tool description, names every command the tool accepts", () => {
    // The brief is resent on every call, so it only spells out the commands
    // it has a rule for; the tool description covers the rest.
    const seen = `${buildBotBrief(bot)}\n${BOT_CONTROL_CLIENT_TOOL.description}`;

    const missing = BOT_CONTROL_COMMANDS.filter(
      (command) => !new RegExp(`\\b${command}\\b`).test(seen),
    );

    expect(missing).toEqual([]);
  });
});
