import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  BOT_AUTONOMY_LEVELS,
  BOT_MODULES,
  BOT_TEXT_MAX,
  MAX_BOTS,
  copyBotName,
  createBot,
  newBotId,
  normalizeBotName,
  normalizeBudget,
  normalizeCheckIn,
  normalizeHome,
  normalizeLook,
  normalizeModel,
  normalizeModules,
  normalizePersonality,
  normalizeTagline,
  normalizeVoice,
  type Bot,
  type BotActivity,
  type BotDecision,
  type BotDraft,
  type BotMission,
  type BotMood,
  type BotSchedule,
  type BotStats,
  type BotTeammate,
} from "#/lib/bots/model";
import { registerCloudSyncedStore } from "#/lib/data-platform/cloud-state-sync";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { safeLocalStorage } from "#/utils/safe-local-storage";

/**
 * Neo Bots state.
 *
 * One record per bot holding its design and everything it has done: the
 * mission plans, the activity feed, the decisions it raised, its teammates
 * and its schedules. Keyed by bot id so the cloud sync merges per bot.
 *
 * @spec NB-001 — A bot and its record
 */

export const BOTS_STORAGE_KEY = "neodevex-bots";

export const MAX_ACTIVITY = 200;
export const MAX_MISSIONS = 30;
export const MAX_DECISIONS = 60;
const MAX_HANDLED_ACTIONS = 400;

export interface BotRecord extends Bot {
  missions: BotMission[];
  activity: BotActivity[];
  decisions: BotDecision[];
  teammates: BotTeammate[];
  schedules: BotSchedule[];
  handledActionIds: string[];
}

interface BotsState {
  bots: Record<string, BotRecord>;
}

export type BotEdit = Partial<
  Pick<
    BotDraft,
    | "name"
    | "tagline"
    | "look"
    | "personality"
    | "voice"
    | "mission"
    | "instructions"
    | "modules"
    | "autonomy"
    | "budgetUsd"
    | "home"
    | "model"
    | "teamModel"
    | "checkIn"
  >
>;

interface BotsActions {
  /** Null when the workspace already holds `MAX_BOTS` bots. */
  createBot: (draft: BotDraft) => BotRecord | null;
  updateBot: (botId: string, edit: BotEdit) => void;
  /** Copies the design under a new, numbered name; none of the history. */
  duplicateBot: (botId: string) => BotRecord | null;
  removeBot: (botId: string) => void;
  setConversationId: (botId: string, conversationId: string | null) => void;
  setMood: (botId: string, mood: BotMood, saying?: string) => void;
  /** At most one bot follows the user around the app. */
  setFollow: (botId: string, follow: boolean) => void;
  setPinned: (botId: string, pinned: boolean) => void;
  appendActivity: (botId: string, entry: Omit<BotActivity, "botId">) => void;
  bumpStat: (
    botId: string,
    stat: Exclude<keyof BotStats, "lastActiveAt">,
  ) => void;
  saveMission: (botId: string, mission: BotMission) => void;
  addDecision: (botId: string, decision: BotDecision) => void;
  answerDecision: (botId: string, decisionId: string, answer: string) => void;
  saveTeammate: (botId: string, teammate: BotTeammate) => void;
  patchTeammate: (
    botId: string,
    teammateId: string,
    patch: Partial<Pick<BotTeammate, "status" | "lastMessage" | "updatedAt">>,
  ) => void;
  addSchedule: (botId: string, schedule: BotSchedule) => void;
  removeSchedule: (botId: string, scheduleId: string) => void;
  /** False when this action id was already handled (a replayed event). */
  markActionHandled: (botId: string, actionId: string) => boolean;
  reset: () => void;
}

export type BotsStore = BotsState & BotsActions;

const EMPTY_STATE: BotsState = { bots: {} };

const now = () => new Date().toISOString();

function emptyRecord(bot: Bot): BotRecord {
  return {
    ...bot,
    missions: [],
    activity: [],
    decisions: [],
    teammates: [],
    schedules: [],
    handledActionIds: [],
  };
}

function withDefaults(bot: BotRecord): BotRecord {
  return {
    ...bot,
    name: normalizeBotName(bot.name) || "Neo Bot",
    tagline: normalizeTagline(bot.tagline),
    model: normalizeModel(bot.model),
    teamModel: normalizeModel(bot.teamModel),
    checkIn: normalizeCheckIn(bot.checkIn),
    pinned: bot.pinned === true,
  };
}

function applyEdit(bot: BotRecord, edit: BotEdit): BotRecord {
  const next = { ...bot };
  if (typeof edit.name === "string") {
    next.name = normalizeBotName(edit.name) || bot.name;
  }
  if (typeof edit.tagline === "string") {
    next.tagline = normalizeTagline(edit.tagline);
  }
  if (edit.look) next.look = normalizeLook({ ...bot.look, ...edit.look });
  if (edit.personality) {
    next.personality = normalizePersonality({
      ...bot.personality,
      ...edit.personality,
    });
  }
  if (edit.voice) next.voice = normalizeVoice({ ...bot.voice, ...edit.voice });
  if (typeof edit.mission === "string") {
    next.mission = edit.mission.slice(0, BOT_TEXT_MAX);
  }
  if (typeof edit.instructions === "string") {
    next.instructions = edit.instructions.slice(0, BOT_TEXT_MAX);
  }
  if (edit.modules) next.modules = normalizeModules(edit.modules);
  if (edit.autonomy && BOT_AUTONOMY_LEVELS.includes(edit.autonomy)) {
    next.autonomy = edit.autonomy;
  }
  if ("budgetUsd" in edit) next.budgetUsd = normalizeBudget(edit.budgetUsd);
  if (edit.home) next.home = normalizeHome(edit.home);
  if (edit.model) next.model = normalizeModel(edit.model);
  if (edit.teamModel) next.teamModel = normalizeModel(edit.teamModel);
  if (edit.checkIn) next.checkIn = normalizeCheckIn(edit.checkIn, bot.checkIn);
  return next;
}

export const useBotsStore = create<BotsStore>()(
  persist(
    (set, get) => {
      const patch = (botId: string, updater: (bot: BotRecord) => BotRecord) => {
        const bot = get().bots[botId];
        if (!bot) return;
        set((state) => ({
          bots: {
            ...state.bots,
            [botId]: { ...updater(bot), updatedAt: now() },
          },
        }));
      };
      const add = (draft: BotDraft): BotRecord | null => {
        if (Object.keys(get().bots).length >= MAX_BOTS) return null;
        const record = emptyRecord(createBot(draft, now()));
        set((state) => ({ bots: { ...state.bots, [record.id]: record } }));
        return record;
      };
      return {
        ...EMPTY_STATE,

        createBot: add,

        updateBot: (botId, edit) => patch(botId, (bot) => applyEdit(bot, edit)),

        duplicateBot: (botId) => {
          const source = get().bots[botId];
          if (!source) return null;
          return add({
            name: copyBotName(
              source.name,
              Object.values(get().bots).map((bot) => bot.name),
            ),
            tagline: source.tagline,
            templateId: source.templateId,
            look: source.look,
            personality: source.personality,
            voice: source.voice,
            mission: source.mission,
            instructions: source.instructions,
            modules: source.modules,
            autonomy: source.autonomy,
            budgetUsd: source.budgetUsd,
            home: source.home,
            model: source.model,
            teamModel: source.teamModel,
            checkIn: source.checkIn,
          });
        },

        removeBot: (botId) =>
          set((state) => {
            const bots = { ...state.bots };
            delete bots[botId];
            return { bots };
          }),

        setConversationId: (botId, conversationId) =>
          patch(botId, (bot) => ({
            ...bot,
            conversationId,
            // A new conversation starts with a clean slate of handled ids.
            handledActionIds: [],
          })),

        setMood: (botId, mood, saying) =>
          patch(botId, (bot) => ({
            ...bot,
            mood,
            saying: saying === undefined ? bot.saying : saying.slice(0, 160),
          })),

        setFollow: (botId, follow) =>
          set((state) => {
            if (!state.bots[botId]) return state;
            const bots: Record<string, BotRecord> = {};
            for (const [id, bot] of Object.entries(state.bots)) {
              if (id === botId) bots[id] = { ...bot, follow, updatedAt: now() };
              else if (follow && bot.follow)
                bots[id] = { ...bot, follow: false, updatedAt: now() };
              else bots[id] = bot;
            }
            return { bots };
          }),

        setPinned: (botId, pinned) =>
          patch(botId, (bot) => ({ ...bot, pinned })),

        appendActivity: (botId, entry) =>
          patch(botId, (bot) => ({
            ...bot,
            activity: [...bot.activity, { ...entry, botId }].slice(
              -MAX_ACTIVITY,
            ),
            stats: { ...bot.stats, lastActiveAt: entry.at },
          })),

        bumpStat: (botId, stat) =>
          patch(botId, (bot) => ({
            ...bot,
            stats: { ...bot.stats, [stat]: bot.stats[stat] + 1 },
          })),

        saveMission: (botId, mission) =>
          patch(botId, (bot) => {
            const others = bot.missions.filter((m) => m.id !== mission.id);
            return {
              ...bot,
              missions: [...others, mission].slice(-MAX_MISSIONS),
            };
          }),

        addDecision: (botId, decision) =>
          patch(botId, (bot) => ({
            ...bot,
            decisions: [
              ...bot.decisions.filter((d) => d.id !== decision.id),
              decision,
            ].slice(-MAX_DECISIONS),
          })),

        answerDecision: (botId, decisionId, answer) =>
          patch(botId, (bot) => ({
            ...bot,
            decisions: bot.decisions.map((d) =>
              d.id === decisionId && d.status === "open"
                ? { ...d, status: "answered", answer, answeredAt: now() }
                : d,
            ),
          })),

        saveTeammate: (botId, teammate) =>
          patch(botId, (bot) => ({
            ...bot,
            teammates: [
              ...bot.teammates.filter((t) => t.id !== teammate.id),
              teammate,
            ],
          })),

        patchTeammate: (botId, teammateId, teammatePatch) =>
          patch(botId, (bot) => ({
            ...bot,
            teammates: bot.teammates.map((t) =>
              t.id === teammateId ? { ...t, ...teammatePatch } : t,
            ),
          })),

        addSchedule: (botId, schedule) =>
          patch(botId, (bot) => ({
            ...bot,
            schedules: [...bot.schedules, schedule],
          })),

        removeSchedule: (botId, scheduleId) =>
          patch(botId, (bot) => ({
            ...bot,
            schedules: bot.schedules.filter((s) => s.id !== scheduleId),
          })),

        markActionHandled: (botId, actionId) => {
          const bot = get().bots[botId];
          if (!bot) return false;
          if (bot.handledActionIds.includes(actionId)) return false;
          // Not `patch`: a replay check must not look like an edit to the
          // cloud merge (`updatedAt` stays as it was).
          set((state) => ({
            bots: {
              ...state.bots,
              [botId]: {
                ...bot,
                handledActionIds: [...bot.handledActionIds, actionId].slice(
                  -MAX_HANDLED_ACTIONS,
                ),
              },
            },
          }));
          return true;
        },

        reset: () => set(EMPTY_STATE),
      };
    },
    {
      name: BOTS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => safeLocalStorage),
      // A bot saved before a field existed (here, or by an older browser
      // through the cloud copy) gets that field's quiet default on load.
      merge: (persisted, current) => ({
        ...current,
        bots: Object.fromEntries(
          Object.entries(
            (persisted as Partial<BotsState> | undefined)?.bots ?? {},
          ).map(([id, bot]) => [id, withDefaults(bot)]),
        ),
      }),
    },
  ),
);

/** The bot whose conversation this is, if any. */
export function findBotForConversation(
  conversationId: string | null | undefined,
): BotRecord | null {
  if (!conversationId) return null;
  return (
    Object.values(useBotsStore.getState().bots).find(
      (bot) => bot.conversationId === conversationId,
    ) ?? null
  );
}

export function listBots(): BotRecord[] {
  return Object.values(useBotsStore.getState().bots).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
}

export function openDecisions(
  bot: Pick<BotRecord, "decisions">,
): BotDecision[] {
  return bot.decisions.filter((d) => d.status === "open");
}

/** Runtime states that mean the bot's last run ended in failure. */
const FAILED_RUN_STATUSES: ReadonlySet<string> = new Set([
  ExecutionStatus.ERROR,
  ExecutionStatus.STUCK,
]);

/**
 * What the deck shows for a bot given its conversation's live status: a
 * failed run wins (the stored mood may still say "happy" from before the run),
 * then a waiting card, then live work, then the mood the bot set for itself.
 */
export function displayMood(
  bot: Pick<BotRecord, "decisions" | "mood">,
  executionStatus: string | null | undefined,
): { mood: BotMood; runFailed: boolean } {
  if (executionStatus && FAILED_RUN_STATUSES.has(executionStatus)) {
    return { mood: "confused", runFailed: true };
  }
  if (openDecisions(bot).length > 0) return { mood: "alert", runFailed: false };
  if (
    executionStatus === ExecutionStatus.RUNNING &&
    (bot.mood === "idle" || bot.mood === "happy")
  ) {
    return { mood: "working", runFailed: false };
  }
  return { mood: bot.mood, runFailed: false };
}

/** Conversations that belong to the bot: its own chat and its teammates'. */
export function botConversationIds(
  bot: Pick<BotRecord, "conversationId" | "teammates">,
): string[] {
  const ids = [
    bot.conversationId,
    ...bot.teammates.map((m) => m.conversationId),
  ].filter((id): id is string => Boolean(id));
  return [...new Set(ids)];
}

export function activeMission(
  bot: Pick<BotRecord, "missions">,
): BotMission | null {
  for (let i = bot.missions.length - 1; i >= 0; i -= 1) {
    const mission = bot.missions[i];
    if (mission.status === "active" || mission.status === "blocked")
      return mission;
  }
  return null;
}

export { newBotId, BOT_MODULES };

// A merged cloud copy (another browser, localhost or production) replaces
// the in-memory state.
registerCloudSyncedStore(BOTS_STORAGE_KEY, useBotsStore);

// Another tab of the same browser wrote the store: without this, this tab's
// older copy would overwrite what that tab just recorded.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === BOTS_STORAGE_KEY && event.newValue)
      void useBotsStore.persist.rehydrate();
  });
}

/** Sidebar and gallery order: pinned, then waiting on you, then recent. */
export function rankBots(bots: readonly BotRecord[]): BotRecord[] {
  return [...bots].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      Number(openDecisions(b).length > 0) -
        Number(openDecisions(a).length > 0) ||
      (b.stats.lastActiveAt ?? b.createdAt).localeCompare(
        a.stats.lastActiveAt ?? a.createdAt,
      ),
  );
}
