import { personalityLines } from "#/lib/bots/brief";
import {
  AUTO_MODEL,
  BOT_ACCESSORIES,
  BOT_AURAS,
  BOT_AUTONOMY_LEVELS,
  BOT_SPECIES,
  BOT_CHECK_INS,
  BOT_EYES,
  BOT_MODULES,
  CHECK_IN_MINUTES,
  normalizeHome,
  type BotAutonomy,
  type BotCheckIn,
  type BotModule,
} from "#/lib/bots/model";
import {
  useBotsStore,
  type BotEdit,
  type BotRecord,
} from "#/stores/bots-store";
import { useModelRoutingStore } from "#/stores/model-routing-store";
import {
  MODEL_STRENGTHS,
  applyBotModel,
  profileForStrength,
} from "./bot-model";
import type {
  ActionEffect,
  ActionOutcome,
  ModuleAction,
  ModuleSpec,
} from "./bot-modules";

/**
 * A bot changes its own setup when it is told to in the chat.
 *
 * How it looks, talks and what it runs on it may change at once. What it is
 * for waits for a click under "balanced", because text the bot merely read
 * could try to rewrite it. What limits it (autonomy, budget, modules) can be
 * tightened freely and loosened only by the user's own click, always.
 *
 * @spec NB-023 — Setup through chat
 */

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const one = <T extends string>(
  allowed: readonly T[],
  value: unknown,
): T | undefined => allowed.find((item) => item === value);

const fail = (reason: string, guidance?: string): ActionOutcome => ({
  ok: false,
  reason,
  ...(guidance ? { guidance } : {}),
});

const freshBot = (bot: BotRecord): BotRecord =>
  useBotsStore.getState().bots[bot.id] ?? bot;

export function selfReadout(bot: BotRecord): Record<string, unknown> {
  return {
    name: bot.name,
    tagline: bot.tagline,
    look: bot.look,
    personality: bot.personality,
    voice: personalityLines(bot.personality),
    speaks_aloud: bot.voice.enabled,
    mission: bot.mission,
    instructions: bot.instructions,
    model: bot.model,
    team_model: bot.teamModel,
    check_in: bot.checkIn,
    autonomy: bot.autonomy,
    budget_usd: bot.budgetUsd,
    modules: bot.modules,
    modules_off: BOT_MODULES.filter((m) => !bot.modules.includes(m)),
    home: bot.home,
  };
}

/** A saved model by its name, its model id, or a strength in plain words. */
function modelSetting(value: unknown): string | null {
  const wanted = text(value).toLowerCase();
  if (!wanted) return null;
  if (wanted === AUTO_MODEL || wanted === "auto") return AUTO_MODEL;
  const { profiles } = useModelRoutingStore.getState();
  const match =
    profiles.find((p) => p.name.toLowerCase() === wanted) ??
    profiles.find((p) => (p.model ?? "").toLowerCase().endsWith(wanted)) ??
    profiles.find((p) =>
      wanted
        .split(/[\s-]+/)
        .every((part) =>
          `${p.name} ${p.model ?? ""}`.toLowerCase().includes(part),
        ),
    );
  if (match) return match.name;
  return wanted in MODEL_STRENGTHS ? profileForStrength(wanted) : null;
}

const checksMoreOften = (from: BotCheckIn, to: BotCheckIn): boolean => {
  const every = (value: BotCheckIn) =>
    value === "off" ? Infinity : CHECK_IN_MINUTES[value];
  return every(to) < every(from);
};

function updateEffect(
  args: Record<string, unknown>,
  bot: BotRecord,
): ActionEffect {
  const checkIn = one(BOT_CHECK_INS, args.check_in);
  const rewrites = "mission" in args || "instructions" in args;
  return rewrites || (checkIn && checksMoreOften(bot.checkIn, checkIn))
    ? "risky"
    : "change";
}

const LOOK_VALUES = `species: ${BOT_SPECIES.join("|")}; eyes: ${BOT_EYES.join("|")}; accessory: ${BOT_ACCESSORIES.join("|")}; aura: ${BOT_AURAS.join("|")}; primary, secondary: "#rrggbb"`;

const update: ModuleAction = {
  description:
    "Change yourself when the user asks: name, look, personality, voice, model, check-ins, mission, standing instructions.",
  args: `{ name?, tagline?, look?: { ${LOOK_VALUES} }, personality?: { humor, warmth, directness, energy, detail: 0-100, emoji: boolean, catchphrase: string }, speak_aloud?: boolean, model?: "auto"|"fast"|"balanced"|"strongest"|a saved model, team_model?, check_in?: ${BOT_CHECK_INS.map((c) => `"${c}"`).join("|")}, mission?: string, instructions?: string (the whole new text; keep what still holds) }`,
  effect: "risky",
  effectOf: updateEffect,
  explain: (args, bot) =>
    [
      "mission" in args
        ? `New mission: ${text(args.mission) || "(none)"}\nNow: ${bot.mission || "(none)"}`
        : "",
      "instructions" in args
        ? `New standing instructions: ${text(args.instructions) || "(none)"}`
        : "",
      args.check_in
        ? `Look at the mission by itself: ${text(args.check_in)} (now ${bot.checkIn})`
        : "",
      ...["name", "tagline", "model", "team_model"].map((key) =>
        args[key] ? `${key.replace("_", " ")}: ${text(args[key])}` : "",
      ),
    ]
      .filter(Boolean)
      .join("\n"),
  run: async (args, context) => {
    const bot = freshBot(context.bot);
    const edit: BotEdit = {};
    const changed: string[] = [];
    const set = (key: string, part: BotEdit) => {
      Object.assign(edit, part);
      changed.push(key);
    };
    if (text(args.name)) set("name", { name: text(args.name) });
    if (typeof args.tagline === "string")
      set("tagline", { tagline: args.tagline });
    const look = record(args.look);
    if (look) set("look", { look: { ...bot.look, ...look } as never });
    const personality = record(args.personality);
    if (personality)
      set("personality", {
        personality: { ...bot.personality, ...personality } as never,
      });
    if (typeof args.speak_aloud === "boolean")
      set("voice", { voice: { ...bot.voice, enabled: args.speak_aloud } });
    if (typeof args.mission === "string")
      set("mission", { mission: args.mission.trim() });
    if (typeof args.instructions === "string")
      set("instructions", { instructions: args.instructions.trim() });
    if (args.check_in !== undefined) {
      const checkIn = one(BOT_CHECK_INS, args.check_in);
      if (!checkIn)
        return fail("bad_check_in", `One of ${BOT_CHECK_INS.join(", ")}.`);
      set("check_in", { checkIn });
    }
    const models = () =>
      useModelRoutingStore.getState().profiles.map((p) => p.name);
    let model: string | null = null;
    if (args.model !== undefined) {
      model = modelSetting(args.model);
      if (!model)
        return fail("unknown_model", `Saved models: ${models().join(", ")}.`);
      set("model", { model });
    }
    if (args.team_model !== undefined) {
      const teamModel = modelSetting(args.team_model);
      if (!teamModel)
        return fail("unknown_model", `Saved models: ${models().join(", ")}.`);
      set("team_model", { teamModel });
    }
    if (changed.length === 0) return fail("nothing_to_change");
    const conversationId = context.conversationId ?? bot.conversationId;
    if (model && conversationId) await applyBotModel(conversationId, model);
    useBotsStore.getState().updateBot(bot.id, edit);
    return {
      ok: true,
      summary: `Changed its ${changed.join(", ").replace(/_/g, " ")}`,
      data: {
        changed,
        you_are_now: selfReadout(freshBot(bot)),
        guidance:
          "This replaces what your brief says, from this message on. Confirm in one line, in your new voice if that changed.",
      },
    };
  },
};

/* ── Limits ────────────────────────────────────────────────────────────── */

interface Limits {
  autonomy?: BotAutonomy;
  budgetUsd?: number | null;
  modules?: BotModule[];
  home?: BotRecord["home"];
}

const moduleList = (value: unknown): BotModule[] =>
  Array.isArray(value) ? BOT_MODULES.filter((m) => value.includes(m)) : [];

function readLimits(args: Record<string, unknown>, bot: BotRecord): Limits {
  const autonomy = one(BOT_AUTONOMY_LEVELS, args.autonomy);
  const on = moduleList(args.modules_on);
  const off = moduleList(args.modules_off);
  const budget = args.budget_usd;
  const validBudget =
    budget === null || (typeof budget === "number" && budget > 0);
  return {
    ...(autonomy ? { autonomy } : {}),
    ...(validBudget ? { budgetUsd: budget as number | null } : {}),
    ...(on.length || off.length
      ? {
          modules: BOT_MODULES.filter(
            (m) =>
              (bot.modules.includes(m) || on.includes(m)) && !off.includes(m),
          ),
        }
      : {}),
    ...(record(args.home) ? { home: normalizeHome(args.home) } : {}),
  };
}

/** Anything that lets the bot do, spend or reach more than it can now. */
function loosens(limits: Limits, bot: BotRecord): boolean {
  const rank = (level: BotAutonomy) =>
    (["ask_first", "balanced", "autonomous"] as const).indexOf(level);
  if (limits.autonomy && rank(limits.autonomy) > rank(bot.autonomy))
    return true;
  if (limits.budgetUsd !== undefined && bot.budgetUsd !== null) {
    if (limits.budgetUsd === null || limits.budgetUsd > bot.budgetUsd)
      return true;
  }
  if (limits.modules?.some((m) => !bot.modules.includes(m))) return true;
  return limits.home !== undefined;
}

const money = (value: number | null) =>
  value === null ? "no limit" : `$${value}`;

const changeLimits: ModuleAction = {
  description:
    "Change what you are allowed: autonomy, budget, modules, the folder or repository you work in. Loosening always waits for the user's click.",
  args: '{ autonomy?: "ask_first"|"balanced"|"autonomous", budget_usd?: number | null, modules_on?: string[], modules_off?: string[], home?: { kind: "repository", name: "owner/repo", branch? } | { kind: "folder", name: "/path" } | { kind: "none" } }',
  effect: "always_ask",
  effectOf: (args, bot) =>
    loosens(readLimits(args, bot), bot) ? "always_ask" : "change",
  explain: (args, bot) => {
    const limits = readLimits(args, bot);
    const on = limits.modules?.filter((m) => !bot.modules.includes(m)) ?? [];
    const off = bot.modules.filter((m) => !(limits.modules ?? [m]).includes(m));
    return [
      limits.autonomy
        ? `Autonomy: ${limits.autonomy} (now ${bot.autonomy})`
        : "",
      limits.budgetUsd !== undefined
        ? `Budget per chat: ${money(limits.budgetUsd)} (now ${money(bot.budgetUsd)})`
        : "",
      on.length ? `May also use: ${on.join(", ")}` : "",
      off.length ? `No longer uses: ${off.join(", ")}` : "",
      limits.home
        ? `Works in: ${limits.home.kind === "none" ? "nowhere in particular" : limits.home.name} (from the next chat)`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
  },
  run: async (args, context) => {
    const bot = freshBot(context.bot);
    const limits = readLimits(args, bot);
    const changed = Object.keys(limits);
    if (changed.length === 0)
      return fail("nothing_to_change", "Check the values against help.");
    useBotsStore.getState().updateBot(bot.id, limits as BotEdit);
    return {
      ok: true,
      summary: `Changed its limits (${changed.join(", ")})`,
      data: {
        changed,
        you_are_now: selfReadout(freshBot(bot)),
        ...(limits.home
          ? { guidance: "The new home takes effect with your next chat." }
          : {}),
      },
    };
  },
};

const get: ModuleAction = {
  description: "Your own current setup.",
  args: "{}",
  effect: "read",
  run: async (_args, context) => ({
    ok: true,
    summary: "Looked at its own setup",
    data: {
      ...selfReadout(freshBot(context.bot)),
      saved_models: useModelRoutingStore
        .getState()
        .profiles.map((p) => ({ name: p.name, model: p.model })),
    },
  }),
};

export const SELF_MODULE: ModuleSpec = {
  title: "Yourself",
  description:
    "Your own setup: look, voice, model, mission, limits. Always available.",
  path: "/bots",
  actions: { get, update, change_limits: changeLimits },
};
