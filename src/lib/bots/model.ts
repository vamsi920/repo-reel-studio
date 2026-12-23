import { stripBidiOverrides } from "#/utils/strip-bidi-overrides";
import type { BotAccess } from "./access";

/**
 * Neo Bots: persistent, customizable agents that own an outcome and operate
 * the rest of Neo (Test, Synth, ME, Knowledge, RAG, Automations, AgentOps,
 * Brain) on the user's behalf.
 *
 * This file is the pure data model. Nothing here touches React, the network
 * or a store, so the rules (levels, permissions, validation) are testable on
 * their own. Spec: `specs/neo-bots.md` (`@spec NB-0xx`).
 */

export const BOT_SPECIES = [
  "orb",
  "robot",
  "cat",
  "fox",
  "owl",
  "ghost",
  "alien",
  "octo",
] as const;
export type BotSpecies = (typeof BOT_SPECIES)[number];

export const BOT_EYES = ["round", "visor", "sleepy", "star", "pixel"] as const;
export type BotEyes = (typeof BOT_EYES)[number];

export const BOT_ACCESSORIES = [
  "none",
  "antenna",
  "headphones",
  "crown",
  "glasses",
  "halo",
  "cap",
  "bow",
] as const;
export type BotAccessory = (typeof BOT_ACCESSORIES)[number];

export const BOT_AURAS = ["none", "glow", "rings", "sparkles"] as const;
export type BotAura = (typeof BOT_AURAS)[number];

export const BOT_MOODS = [
  "idle",
  "happy",
  "thinking",
  "working",
  "celebrating",
  "alert",
  "confused",
  "sleeping",
] as const;
export type BotMood = (typeof BOT_MOODS)[number];

export interface BotLook {
  species: BotSpecies;
  /** Body colour, `#rrggbb`. */
  primary: string;
  /** Accent colour (gradient end, accessories), `#rrggbb`. */
  secondary: string;
  eyes: BotEyes;
  accessory: BotAccessory;
  aura: BotAura;
}

/** Named colour pairs offered by the builder; a bot may use any hex. */
export const BOT_PALETTES: ReadonlyArray<{
  id: string;
  primary: string;
  secondary: string;
}> = [
  { id: "aurora", primary: "#7c5cff", secondary: "#22d3ee" },
  { id: "ember", primary: "#ff6b3d", secondary: "#ffc857" },
  { id: "mint", primary: "#10b981", secondary: "#a7f3d0" },
  { id: "rose", primary: "#f43f5e", secondary: "#fda4af" },
  { id: "ocean", primary: "#2563eb", secondary: "#7dd3fc" },
  { id: "grape", primary: "#9333ea", secondary: "#f0abfc" },
  { id: "gold", primary: "#d97706", secondary: "#fde68a" },
  { id: "graphite", primary: "#334155", secondary: "#94a3b8" },
  { id: "lime", primary: "#65a30d", secondary: "#d9f99d" },
  { id: "sakura", primary: "#ec4899", secondary: "#fbcfe8" },
];

/** Each trait is 0..100; 50 is neutral. */
export interface BotPersonality {
  humor: number;
  warmth: number;
  directness: number;
  energy: number;
  detail: number;
  emoji: boolean;
  /** Optional signature line the bot may use sparingly. */
  catchphrase: string;
}

export const PERSONALITY_TRAITS = [
  "humor",
  "warmth",
  "directness",
  "energy",
  "detail",
] as const;
export type PersonalityTrait = (typeof PERSONALITY_TRAITS)[number];

export interface BotVoice {
  enabled: boolean;
  /** `SpeechSynthesisVoice.voiceURI`; empty picks the browser default. */
  voiceUri: string;
  /** 0.5..2 */
  rate: number;
  /** 0..2 */
  pitch: number;
}

/** Parts of Neo a bot can be allowed to operate. */
export const BOT_MODULES = [
  "conversations",
  "knowledge",
  "testing",
  "synth",
  "modernize",
  "rag",
  "automations",
  "agentops",
  "brain",
  "usage",
  "team",
  "app",
] as const;
export type BotModule = (typeof BOT_MODULES)[number];

/**
 * How much the bot does without asking.
 * - ask_first: every action that changes something waits for a click.
 * - balanced: only risky actions (delete, switch off, recurring spend) wait.
 * - autonomous: nothing waits; the budget is the only brake.
 */
export const BOT_AUTONOMY_LEVELS = [
  "ask_first",
  "balanced",
  "autonomous",
] as const;
export type BotAutonomy = (typeof BOT_AUTONOMY_LEVELS)[number];

export type BotHome =
  | { kind: "none" }
  | { kind: "folder"; name: string }
  | {
      kind: "repository";
      name: string;
      branch?: string;
      gitProvider?: string;
    };

/** A model setting that lets Neo choose per message. */
export const AUTO_MODEL = "auto";

/**
 * How often the bot looks at its mission without being asked. The studio's
 * sidecar sends the check-in, so it happens with every browser tab closed.
 */
export const BOT_CHECK_INS = [
  "off",
  "hourly",
  "every_4h",
  "daily",
  "weekly",
] as const;
export type BotCheckIn = (typeof BOT_CHECK_INS)[number];

export const CHECK_IN_MINUTES: Record<BotCheckIn, number> = {
  off: 0,
  hourly: 60,
  every_4h: 240,
  daily: 1440,
  weekly: 10080,
};

export interface BotStats {
  /** Module actions the studio actually executed for this bot. */
  actions: number;
  missionsCompleted: number;
  decisionsAnswered: number;
  delegations: number;
  memories: number;
  lastActiveAt: string | null;
}

export interface Bot {
  id: string;
  name: string;
  tagline: string;
  templateId: string;
  look: BotLook;
  personality: BotPersonality;
  voice: BotVoice;
  /** The outcome this bot owns, in the user's words. */
  mission: string;
  /** Extra standing instructions. */
  instructions: string;
  modules: BotModule[];
  autonomy: BotAutonomy;
  /** Spend cap for the bot's own conversation, USD; null = none. */
  budgetUsd: number | null;
  home: BotHome;
  /** Model of the bot's own chat: an LLM profile name, or `AUTO_MODEL`. */
  model: string;
  /** Model its teammates start on, unless it asks for another per job. */
  teamModel: string;
  checkIn: BotCheckIn;
  /** Kept at the top of the sidebar and the gallery. */
  pinned: boolean;
  conversationId: string | null;
  /** Show the floating companion on every page. */
  follow: boolean;
  mood: BotMood;
  /** Latest line the bot said through `emote`, shown in its speech bubble. */
  saying: string;
  stats: BotStats;
  createdAt: string;
  updatedAt: string;
}

export const MISSION_STATUSES = [
  "active",
  "blocked",
  "done",
  "failed",
] as const;
export type MissionStatus = (typeof MISSION_STATUSES)[number];

export const STEP_STATUSES = ["pending", "active", "done", "skipped"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export interface MissionStep {
  id: string;
  title: string;
  status: StepStatus;
}

/**
 * The number a mission is judged by. The bot reports readings with where each
 * came from; the deck charts them.
 */
export interface MissionMetric {
  name: string;
  unit: string;
  target: number | null;
  readings: Array<{ at: string; value: number; source: string }>;
}

export const MAX_METRIC_READINGS = 60;

export interface BotMission {
  id: string;
  botId: string;
  title: string;
  status: MissionStatus;
  steps: MissionStep[];
  summary: string;
  metric?: MissionMetric;
  startedAt: string;
  endedAt: string | null;
}

export const ACTIVITY_KINDS = [
  "module",
  "open",
  "delegate",
  "decision",
  "memory",
  "mission",
  "schedule",
  "note",
  "refused",
  "error",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface BotActivity {
  id: string;
  botId: string;
  at: string;
  kind: ActivityKind;
  module?: BotModule;
  text: string;
  /** In-app place this entry is about. */
  link?: { path: string; label: string };
}

export interface DecisionOption {
  id: string;
  label: string;
  detail?: string;
}

export interface BotDecision {
  id: string;
  botId: string;
  /**
   * "question" came from the bot; "approval" is the studio gating an action;
   * "access" is something the bot needs and only the user can give.
   */
  kind: "question" | "approval" | "access";
  title: string;
  detail: string;
  options: DecisionOption[];
  status: "open" | "answered";
  answer: string | null;
  /** For approvals: the command the studio runs when the user approves. */
  pending?: {
    command: "act" | "delegate" | "schedule";
    payload: Record<string, unknown>;
  };
  /** For access: what is asked for. Names and addresses, never a secret. */
  access?: BotAccess;
  /** For access: where to get the key, and a page that helps. */
  howTo?: string;
  helpUrl?: string;
  /** For access: the saved tool this replaces, when one stopped working. */
  replaces?: string;
  askedAt: string;
  answeredAt: string | null;
}

export const TEAMMATE_STATUSES = [
  "starting",
  "working",
  "idle",
  "finished",
  "error",
  "lost",
] as const;
export type TeammateStatus = (typeof TEAMMATE_STATUSES)[number];

export interface BotTeammate {
  id: string;
  botId: string;
  role: string;
  title: string;
  task: string;
  conversationId: string;
  /** What it runs on: a profile name, or `AUTO_MODEL`. */
  model?: string;
  /** Where it works: its own copy of the bot's folder, or that folder. */
  folder?: string;
  status: TeammateStatus;
  /** The teammate's latest agent message, trimmed. */
  lastMessage: string;
  startedAt: string;
  updatedAt: string;
}

export interface BotSchedule {
  id: string;
  botId: string;
  automationId: string;
  name: string;
  /** Human-readable trigger ("0 9 * * 1-5", "push on owner/repo"). */
  trigger: string;
  createdAt: string;
}

/* ── Rules ─────────────────────────────────────────────────────────────── */

export const BOT_NAME_MAX = 32;
export const BOT_TEXT_MAX = 2000;
export const MAX_BOTS = 40;
export const MAX_TEAMMATES_PER_BOT = 6;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

const HEX = /^#[0-9a-f]{6}$/i;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

function oneOf<T extends string>(
  list: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return list.includes(value as T) ? (value as T) : fallback;
}

export const DEFAULT_LOOK: BotLook = {
  species: "orb",
  primary: BOT_PALETTES[0].primary,
  secondary: BOT_PALETTES[0].secondary,
  eyes: "round",
  accessory: "none",
  aura: "glow",
};

export const DEFAULT_PERSONALITY: BotPersonality = {
  humor: 40,
  warmth: 60,
  directness: 60,
  energy: 55,
  detail: 45,
  emoji: false,
  catchphrase: "",
};

export const DEFAULT_VOICE: BotVoice = {
  enabled: false,
  voiceUri: "",
  rate: 1,
  pitch: 1,
};

export function emptyStats(): BotStats {
  return {
    actions: 0,
    missionsCompleted: 0,
    decisionsAnswered: 0,
    delegations: 0,
    memories: 0,
    lastActiveAt: null,
  };
}

/** Coerces anything (a saved bot, an import, a form) into a valid look. */
export function normalizeLook(input: Partial<BotLook> | undefined): BotLook {
  const look = input ?? {};
  return {
    species: oneOf(BOT_SPECIES, look.species, DEFAULT_LOOK.species),
    primary: isHexColor(look.primary) ? look.primary : DEFAULT_LOOK.primary,
    secondary: isHexColor(look.secondary)
      ? look.secondary
      : DEFAULT_LOOK.secondary,
    eyes: oneOf(BOT_EYES, look.eyes, DEFAULT_LOOK.eyes),
    accessory: oneOf(BOT_ACCESSORIES, look.accessory, DEFAULT_LOOK.accessory),
    aura: oneOf(BOT_AURAS, look.aura, DEFAULT_LOOK.aura),
  };
}

export function normalizePersonality(
  input: Partial<BotPersonality> | undefined,
): BotPersonality {
  const p = input ?? {};
  const trait = (key: PersonalityTrait) =>
    Math.round(
      clamp(
        typeof p[key] === "number"
          ? (p[key] as number)
          : DEFAULT_PERSONALITY[key],
        0,
        100,
      ),
    );
  return {
    humor: trait("humor"),
    warmth: trait("warmth"),
    directness: trait("directness"),
    energy: trait("energy"),
    detail: trait("detail"),
    emoji: p.emoji === true,
    catchphrase:
      typeof p.catchphrase === "string" ? p.catchphrase.slice(0, 120) : "",
  };
}

export function normalizeVoice(input: Partial<BotVoice> | undefined): BotVoice {
  const v = input ?? {};
  return {
    enabled: v.enabled === true,
    voiceUri: typeof v.voiceUri === "string" ? v.voiceUri : "",
    rate: clamp(typeof v.rate === "number" ? v.rate : 1, 0.5, 2),
    pitch: clamp(typeof v.pitch === "number" ? v.pitch : 1, 0, 2),
  };
}

export function normalizeModules(input: unknown): BotModule[] {
  if (!Array.isArray(input)) return [];
  return BOT_MODULES.filter((m) => input.includes(m));
}

export function normalizeHome(input: unknown): BotHome {
  if (!input || typeof input !== "object") return { kind: "none" };
  const home = input as Record<string, unknown>;
  const name = typeof home.name === "string" ? home.name.trim() : "";
  if (home.kind === "folder" && name) return { kind: "folder", name };
  if (home.kind === "repository" && name) {
    return {
      kind: "repository",
      name,
      ...(typeof home.branch === "string" && home.branch
        ? { branch: home.branch }
        : {}),
      ...(typeof home.gitProvider === "string" && home.gitProvider
        ? { gitProvider: home.gitProvider }
        : {}),
    };
  }
  return { kind: "none" };
}

export interface BotDraft {
  name: string;
  tagline?: string;
  templateId?: string;
  look?: Partial<BotLook>;
  personality?: Partial<BotPersonality>;
  voice?: Partial<BotVoice>;
  mission?: string;
  instructions?: string;
  modules?: BotModule[];
  autonomy?: BotAutonomy;
  budgetUsd?: number | null;
  home?: BotHome;
  model?: string;
  teamModel?: string;
  checkIn?: BotCheckIn;
}

export function normalizeModel(value: unknown): string {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, 200)
    : AUTO_MODEL;
}

export function normalizeCheckIn(
  value: unknown,
  fallback: BotCheckIn = "off",
): BotCheckIn {
  return oneOf(BOT_CHECK_INS, value, fallback);
}

export function normalizeBudget(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    return null;
  return Math.round(value * 100) / 100;
}

/**
 * A budget as typed: null for an empty field (no cap), undefined when it is
 * not an amount above zero. Never turned into "no cap" silently.
 */
export function readBudget(typed: string): number | null | undefined {
  if (!typed.trim()) return null;
  return normalizeBudget(Number(typed)) || undefined;
}

export function normalizeBotName(value: unknown): string {
  return typeof value === "string"
    ? stripBidiOverrides(value).trim().slice(0, BOT_NAME_MAX)
    : "";
}

/**
 * A name for a copy of a bot called `name` that no other bot has: "Forge"
 * gives "Forge 2", then "Forge 3", and copying "Forge 2" counts on.
 */
export function copyBotName(name: string, taken: string[]): string {
  const used = new Set(taken.map((other) => other.toLowerCase()));
  const numbered = /^(.*\S)\s+(\d{1,4})$/.exec(name);
  const base = numbered ? numbered[1] : name;
  for (let n = numbered ? Number(numbered[2]) + 1 : 2; ; n += 1) {
    const suffix = ` ${n}`;
    const head = base
      .slice(0, BOT_NAME_MAX - suffix.length)
      // Never half an emoji at the cut.
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd();
    const copy = `${head}${suffix}`;
    if (!used.has(copy.toLowerCase())) return copy;
  }
}

export function normalizeTagline(value: unknown): string {
  return typeof value === "string"
    ? stripBidiOverrides(value).trim().slice(0, 140)
    : "";
}

export function newBotId(prefix = "bot"): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}

export function createBot(
  draft: BotDraft,
  now: string = new Date().toISOString(),
  id: string = newBotId(),
): Bot {
  return {
    id,
    name: normalizeBotName(draft.name) || "Neo Bot",
    tagline: normalizeTagline(draft.tagline),
    templateId: draft.templateId ?? "blank",
    look: normalizeLook(draft.look),
    personality: normalizePersonality(draft.personality),
    voice: normalizeVoice(draft.voice),
    mission: (draft.mission ?? "").trim().slice(0, BOT_TEXT_MAX),
    instructions: (draft.instructions ?? "").trim().slice(0, BOT_TEXT_MAX),
    modules: normalizeModules(draft.modules ?? [...BOT_MODULES]),
    autonomy: oneOf(BOT_AUTONOMY_LEVELS, draft.autonomy, "balanced"),
    budgetUsd: normalizeBudget(draft.budgetUsd),
    home: normalizeHome(draft.home),
    model: normalizeModel(draft.model),
    teamModel: normalizeModel(draft.teamModel),
    checkIn: normalizeCheckIn(draft.checkIn, "daily"),
    pinned: false,
    conversationId: null,
    follow: false,
    mood: "idle",
    saying: "",
    stats: emptyStats(),
    createdAt: now,
    updatedAt: now,
  };
}

/* ── Experience ────────────────────────────────────────────────────────── */

/**
 * Experience is a readout of work the studio recorded, never a number the
 * bot (or the model) reports about itself.
 */
export function experienceOf(stats: BotStats): number {
  return (
    stats.actions * 5 +
    stats.missionsCompleted * 60 +
    stats.decisionsAnswered * 10 +
    stats.delegations * 20 +
    stats.memories * 8
  );
}

export const BOT_RANKS = [
  "rookie",
  "apprentice",
  "operator",
  "specialist",
  "veteran",
  "legend",
] as const;
export type BotRank = (typeof BOT_RANKS)[number];

export interface BotLevel {
  level: number;
  rank: BotRank;
  xp: number;
  /** XP at which this level started and the next one starts. */
  floor: number;
  ceiling: number;
  /** 0..1 progress through the current level. */
  progress: number;
}

/** Level n starts at 50 * n * (n - 1) xp: 0, 100, 300, 600, 1000, ... */
function levelFloor(level: number): number {
  return 50 * level * (level - 1);
}

export function levelOf(stats: BotStats): BotLevel {
  const xp = experienceOf(stats);
  let level = 1;
  while (levelFloor(level + 1) <= xp) level += 1;
  const floor = levelFloor(level);
  const ceiling = levelFloor(level + 1);
  const rank =
    BOT_RANKS[Math.min(BOT_RANKS.length - 1, Math.floor((level - 1) / 3))];
  return {
    level,
    rank,
    xp,
    floor,
    ceiling,
    progress: (xp - floor) / (ceiling - floor),
  };
}

/* ── Export / import ───────────────────────────────────────────────────── */

export const BOT_EXPORT_KIND = "neo-bot";
export const BOT_EXPORT_VERSION = 1;

/** A shareable bot: its design and brief, never its history or ids. */
export function exportBot(bot: Bot): string {
  const draft: BotDraft = {
    name: bot.name,
    tagline: bot.tagline,
    templateId: bot.templateId,
    look: bot.look,
    personality: bot.personality,
    voice: { ...bot.voice, voiceUri: "" },
    mission: bot.mission,
    instructions: bot.instructions,
    modules: bot.modules,
    autonomy: bot.autonomy,
    budgetUsd: bot.budgetUsd,
  };
  return JSON.stringify(
    { kind: BOT_EXPORT_KIND, version: BOT_EXPORT_VERSION, bot: draft },
    null,
    2,
  );
}

export type ImportResult =
  | { ok: true; draft: BotDraft }
  | { ok: false; reason: "not_json" | "not_a_bot" | "no_name" };

export function importBot(text: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not_json" };
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as { kind?: unknown }).kind !== BOT_EXPORT_KIND
  ) {
    return { ok: false, reason: "not_a_bot" };
  }
  const raw = (parsed as { bot?: unknown }).bot;
  if (!raw || typeof raw !== "object")
    return { ok: false, reason: "not_a_bot" };
  const bot = raw as Record<string, unknown>;
  const name = normalizeBotName(bot.name);
  if (!name) return { ok: false, reason: "no_name" };
  const text_ = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    ok: true,
    draft: {
      name,
      tagline: normalizeTagline(bot.tagline),
      templateId: text_(bot.templateId) || "blank",
      look: normalizeLook(bot.look as Partial<BotLook>),
      personality: normalizePersonality(
        bot.personality as Partial<BotPersonality>,
      ),
      voice: normalizeVoice(bot.voice as Partial<BotVoice>),
      mission: text_(bot.mission),
      instructions: text_(bot.instructions),
      modules: normalizeModules(bot.modules),
      // An imported bot never arrives fully autonomous: the person who
      // imports it decides that, not the file.
      autonomy:
        bot.autonomy === "ask_first" ? "ask_first" : ("balanced" as const),
      // Nor does a file decide that a bot spends money while nobody looks.
      checkIn: "off",
      budgetUsd: normalizeBudget(bot.budgetUsd),
    },
  };
}
