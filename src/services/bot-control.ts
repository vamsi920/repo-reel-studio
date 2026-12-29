import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import {
  hasIdentifiedReceipts,
  settledStudioCallIds,
  withActionId,
} from "#/services/studio-call-receipts";
import {
  deliverReceipt,
  findUnansweredReceipt,
  recordOnlyPoster,
} from "#/services/client-tool-receipts";
import {
  BOT_CONTROL_COMMANDS,
  BOT_RESULT_PREFIX,
  type BotControlCommand,
} from "#/constants/bot-control";
import { scanForSecrets } from "#/lib/environment/discovery-guard";
import { learningKey } from "#/lib/neo-brain/learning-key";
import type { BrainLayer, BrainLearning } from "#/lib/neo-brain/types";
import { LAYER_TO_KIND } from "#/lib/neo-brain/types";
import { learn } from "#/services/neo-brain";
import { COMMAND_SHAPES } from "#/lib/bots/command-shapes";
import {
  AUTO_MODEL,
  BOT_MODULES,
  BOT_MOODS,
  MAX_METRIC_READINGS,
  MAX_TEAMMATES_PER_BOT,
  MISSION_STATUSES,
  STEP_STATUSES,
  levelOf,
  newBotId,
  type BotAutonomy,
  type BotDecision,
  type BotMission,
  type BotModule,
  type BotMood,
  type BotTeammate,
  type MissionMetric,
  type MissionStatus,
  type MissionStep,
  type StepStatus,
  type TeammateStatus,
} from "#/lib/bots/model";
import {
  activeMission,
  BOTS_STORAGE_KEY,
  findBotForConversation,
  openDecisions,
  useBotsStore,
  type BotRecord,
} from "#/stores/bots-store";
import { persistedStudioCard } from "#/stores/studio-persisted-card";
import { claimStudioCall } from "#/services/studio-call-claim";
import { queueStudioCall } from "#/services/studio-call-queue";
import { modelChoice, teammateModel } from "./bot-model";
import { useModelRoutingStore } from "#/stores/model-routing-store";
import AutomationService from "#/api/automation-service/automation-service.api";
import useMetricsStore from "#/stores/metrics-store";
import { isBotControlActionEvent } from "#/types/agent-server/type-guards";
import { agentServerTimestampMs } from "#/utils/agent-server-timestamp";
import type {
  BotControlAction,
  OpenHandsEvent,
} from "#/types/agent-server/core";
import {
  APP_PLACES,
  BOT_MODULE_SPECS,
  botWorkingDir,
  botWorkspaceId,
  conversationStatus,
  createBotAutomation,
  describeModule,
  describeSpec,
  findAction,
  isAppPath,
  latestAgentMessage,
  type ActionEffect,
  type ModuleAction,
  type ModuleContext,
  type ModuleSpec,
} from "./bot-modules";
import { ACCESS_MODULE, accessLabel } from "./bot-access";
import { SELF_MODULE, selfReadout } from "./bot-self";
import { isLiveCallPending } from "#/services/studio-live-dispatch";
import {
  NO_PROJECT_REPLY_MAX_AGE_MS,
  isFreshAction,
  mayAnswerWithoutProject,
  unansweredCallAge,
} from "./studio-action-freshness";

/**
 * Neo Bots dispatcher.
 *
 * A bot's conversation calls `bot_control`; this runs each command in the
 * browser with the user's session and answers with a receipt. The rules the
 * brief cannot be trusted to keep are enforced here:
 *   - a module the bot was not given is refused;
 *   - autonomy decides which actions wait for the user's click, and the
 *     studio (not the agent) runs a held action once it is approved;
 *   - a spent budget stops everything that changes something;
 *   - nothing with a credential in it is remembered.
 *
 * @spec NB-003 — Permissions, autonomy and budget
 */

export type PostResultFn = (message: string) => void;

export interface BotDispatchContext {
  postResult: PostResultFn;
  conversationId?: string;
  /** Id of the ActionEvent being dispatched; dedupes replays. */
  actionId?: string;
  /**
   * Timestamp of the ActionEvent (agent-server format). When set, an old
   * call from a conversation with no bot is not answered (BF-273).
   */
  actionAt?: string;
  /** Router navigation, when the bot's page is mounted. */
  navigate?: (path: string) => void;
  /** Spend of the bot's conversation so far; defaults to the live metrics. */
  costUsd?: () => number | null;
  /** Clock override for tests. */
  now?: () => number;
  /**
   * A call older than the history window that no receipt answered, applied
   * by the catch-up when the page is back (BF-560). Skips the age guard; its
   * receipts are recorded without starting the agent.
   */
  lateReplay?: boolean;
}

/**
 * Router navigation registered by the mounted bot page. The websocket
 * dispatcher has no router of its own, so `open {go: true}` uses this.
 */
let botNavigator: ((path: string) => void) | null = null;

export function setBotNavigator(navigate: ((path: string) => void) | null) {
  botNavigator = navigate;
}

export function receipt(payload: Record<string, unknown>): string {
  return `${BOT_RESULT_PREFIX}${JSON.stringify(payload)}`;
}

export function createBotResultPoster(conversationId: string): PostResultFn {
  return (message: string) => {
    void deliverReceipt(conversationId, message);
  };
}

/** Sent by the page when the agent stops with a receipt it never acted on. */
export const BOT_CONTINUE_MESSAGE =
  "Continue from the receipt above. If the job is finished, say so in one short message.";

export const APPROVE_OPTION_ID = "approve";
export const DENY_OPTION_ID = "deny";

export { COMMAND_SHAPES };

/* ── Policy ────────────────────────────────────────────────────────────── */

/** Whether an action with this effect waits for the user's click. */
export function needsApproval(
  autonomy: BotAutonomy,
  effect: ActionEffect,
): boolean {
  if (effect === "read") return false;
  if (effect === "always_ask") return true;
  if (autonomy === "autonomous") return false;
  if (autonomy === "balanced") return effect === "risky";
  // "ask_first", and anything unrecognised, waits for the user.
  return true;
}

export function budgetSpent(
  bot: Pick<BotRecord, "budgetUsd">,
  costUsd: number | null,
): boolean {
  return bot.budgetUsd !== null && costUsd !== null && costUsd >= bot.budgetUsd;
}

/* ── Small helpers ─────────────────────────────────────────────────────── */

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const clip = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

function payloadOf(action: BotControlAction): Record<string, unknown> {
  return action.payload && typeof action.payload === "object"
    ? action.payload
    : {};
}

function isCommand(value: unknown): value is BotControlCommand {
  return BOT_CONTROL_COMMANDS.includes(value as BotControlCommand);
}

function isModule(value: unknown): value is BotModule {
  return BOT_MODULES.includes(value as BotModule);
}

/**
 * Every bot has these, whatever modules it was given: without them it could
 * not ask for what it lacks or be changed by talking to it.
 */
const CORE_MODULES: Readonly<Record<string, ModuleSpec>> = {
  access: ACCESS_MODULE,
  self: SELF_MODULE,
};

function coreModule(value: unknown): ModuleSpec | null {
  return typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(CORE_MODULES, value)
    ? CORE_MODULES[value]
    : null;
}

const specFor = (module: unknown): ModuleSpec | null =>
  coreModule(module) ?? (isModule(module) ? BOT_MODULE_SPECS[module] : null);

function actionFor(module: unknown, name: string): ModuleAction | null {
  const core = coreModule(module);
  if (core) {
    return Object.prototype.hasOwnProperty.call(core.actions, name)
      ? core.actions[name]
      : null;
  }
  return isModule(module) ? findAction(module, name) : null;
}

const argsOf = (payload: Record<string, unknown>): Record<string, unknown> =>
  payload.args && typeof payload.args === "object"
    ? (payload.args as Record<string, unknown>)
    : {};

function iso(context: Pick<BotDispatchContext, "now">): string {
  return new Date((context.now ?? Date.now)()).toISOString();
}

function currentCost(context: BotDispatchContext): number | null {
  if (context.costUsd) return context.costUsd();
  return useMetricsStore.getState().cost;
}

function freshBot(botId: string): BotRecord | null {
  return useBotsStore.getState().bots[botId] ?? null;
}

function note(
  botId: string,
  context: Pick<BotDispatchContext, "now">,
  entry: {
    kind: BotRecord["activity"][number]["kind"];
    text: string;
    module?: BotModule;
    link?: { path: string; label: string };
  },
) {
  useBotsStore.getState().appendActivity(botId, {
    id: newBotId("act"),
    at: iso(context),
    kind: entry.kind,
    text: clip(entry.text, 240),
    ...(entry.module ? { module: entry.module } : {}),
    ...(entry.link ? { link: entry.link } : {}),
  });
}

/**
 * An id for every entry of a list the bot wrote: its own where it gave a
 * usable one, else numbered. Two entries never share one; a click or an
 * update would then land on the wrong entry.
 */
function distinctIds(entries: readonly unknown[], prefix: string): string[] {
  const taken = new Set<string>();
  const own = entries.map((entry) => {
    const id = text((entry as Record<string, unknown> | null)?.id);
    if (taken.has(id)) return "";
    taken.add(id);
    return id;
  });
  return own.map((id, index) => {
    if (id) return id;
    let number = index + 1;
    while (taken.has(`${prefix}${number}`)) number += 1;
    taken.add(`${prefix}${number}`);
    return `${prefix}${number}`;
  });
}

/* ── Teammates ─────────────────────────────────────────────────────────── */

export function teammateBrief(
  bot: Pick<BotRecord, "name">,
  role: string,
  ownCopy = false,
): string {
  return [
    "<NEO_BOT_TEAMMATE>",
    `You are a teammate working for ${bot.name}, a Neo Bot that leads this job. Your role: ${role}.`,
    "Do exactly the task in the first message, in this workspace, and stay inside the files your task names.",
    "When you finish, end with a short report: what you changed (paths), how you verified it (the command and its result), and anything the lead must decide.",
    // A worktree the lead merges from. In the lead's own folder the branch is
    // the user's, and committing there is not the teammate's to decide.
    ...(ownCopy
      ? [
          "You work in your own copy of the project, on a branch of your own. Commit your work there (never push it) and give the branch name in the report: the lead brings it into the project.",
        ]
      : []),
    "If you are blocked, stop and say exactly what you need.",
    "</NEO_BOT_TEAMMATE>",
  ].join("\n");
}

function teammateStatusFrom(
  runtime: string,
  previous: TeammateStatus,
): TeammateStatus {
  if (runtime === "running" || runtime === "waiting_for_confirmation")
    return "working";
  if (runtime === "error" || runtime === "stuck") return "error";
  if (runtime === "missing") return "lost";
  if (runtime === "finished") return "finished";
  if (runtime === "idle" || runtime === "paused") {
    // Idle before it ever ran is still starting; idle after work is done.
    return previous === "starting" ? "starting" : "finished";
  }
  return previous;
}

const BUSY_TEAMMATE: ReadonlySet<string> = new Set(["starting", "working"]);

/** How long a teammate that stopped on an error is still watched. */
export const ERRORED_TEAMMATE_WATCH_MS = 6 * 60 * 60 * 1000;

/**
 * Teammates worth reading again: busy ones, and for a while ones that
 * stopped on an error. A release or a crash ends a teammate's run in ERROR;
 * the user (or the Continue button) can start it again, and its report must
 * still reach the bot.
 */
export function watchedTeammates(
  bot: Pick<BotRecord, "teammates">,
  now: number = Date.now(),
): BotTeammate[] {
  return bot.teammates.filter((mate) => {
    if (BUSY_TEAMMATE.has(mate.status)) return true;
    if (mate.status !== "error") return false;
    const at = Date.parse(mate.updatedAt || mate.startedAt);
    return Number.isFinite(at) && now - at < ERRORED_TEAMMATE_WATCH_MS;
  });
}

/** The message that starts a teammate again after its run broke off. */
export const TEAMMATE_CONTINUE_MESSAGE =
  "Your run stopped before you finished (for example the server restarted). Check what is already done in your folder, then carry on with your task and end with the report.";

/**
 * Starts a teammate whose run stopped on an error again, from the deck. The
 * bot hears its report like any other because errored teammates stay watched.
 */
export async function continueTeammate(
  botId: string,
  mateId: string,
): Promise<boolean> {
  const mate = freshBot(botId)?.teammates.find((m) => m.id === mateId);
  if (mate?.status !== "error") return false;
  await AgentServerConversationService.sendMessage(mate.conversationId, {
    role: "user",
    content: [{ type: "text", text: TEAMMATE_CONTINUE_MESSAGE }],
  });
  useBotsStore.getState().patchTeammate(botId, mateId, {
    status: "working",
    updatedAt: new Date().toISOString(),
  });
  return true;
}

const STOPPED_GUIDANCE =
  "Each worked in the folder given here, which may be a copy of yours on its own branch: look there (git -C <folder> log, diff), and merge or copy what is good into your own folder, or it is lost. Only then call it done. If others are still working and you have nothing else to do, end your turn: you are told when they stop.";

const BROKEN_OFF_GUIDANCE =
  "A teammate with status error or lost did NOT finish: its run broke off (an error, or the server restarted) and its report, if any, is not a result. Never count its task as done. Look at what is in its folder, then delegate the rest again, or tell the user they can press Continue on it in the team list (you are told when it stops again).";

/**
 * Reads every live teammate's status and latest report over REST. With
 * `report`, a teammate that just stopped is announced to the bot, which wakes
 * it: without that a lead had to sit in `sleep` to notice its team was done.
 */
export async function refreshTeammates(
  botId: string,
  report?: PostResultFn,
  now: number = Date.now(),
): Promise<BotTeammate[]> {
  const bot = freshBot(botId);
  if (!bot) return [];
  const before = new Map(bot.teammates.map((m) => [m.id, m.status]));
  // Errored teammates count too: one started again reports when it stops.
  const watched = new Set(watchedTeammates(bot, now).map((m) => m.id));
  await Promise.all(
    bot.teammates
      .filter((mate) => mate.status !== "lost")
      .map(async (mate) => {
        const runtime = await conversationStatus(mate.conversationId);
        const status = teammateStatusFrom(runtime, mate.status);
        const said =
          status === "lost"
            ? mate.lastMessage
            : await latestAgentMessage(mate.conversationId).catch(
                () => mate.lastMessage,
              );
        if (status !== mate.status || said !== mate.lastMessage) {
          useBotsStore.getState().patchTeammate(botId, mate.id, {
            status: said && status === "starting" ? "working" : status,
            lastMessage: said || mate.lastMessage,
            updatedAt: new Date().toISOString(),
          });
        }
      }),
  );
  const teammates = freshBot(botId)?.teammates ?? [];
  const stopped = teammates.filter(
    (mate) =>
      watched.has(mate.id) &&
      !BUSY_TEAMMATE.has(mate.status) &&
      mate.status !== before.get(mate.id),
  );
  if (report && stopped.length > 0) {
    const brokeOff = stopped.some(
      (mate) => mate.status === "error" || mate.status === "lost",
    );
    report(
      BOT_RESULT_PREFIX +
        JSON.stringify({
          status: "ok",
          teammates_stopped: stopped.map(teammateReadout),
          still_working: teammates.filter((m) => BUSY_TEAMMATE.has(m.status))
            .length,
          guidance: brokeOff
            ? `${BROKEN_OFF_GUIDANCE} ${STOPPED_GUIDANCE}`
            : STOPPED_GUIDANCE,
        }),
    );
  }
  return teammates;
}

function teammateReadout(mate: BotTeammate) {
  return {
    id: mate.id,
    role: mate.role,
    title: mate.title,
    status: mate.status,
    ...(mate.model ? { model: mate.model } : {}),
    ...(mate.folder ? { folder: mate.folder } : {}),
    conversation_id: mate.conversationId,
    latest_report: mate.lastMessage,
  };
}

async function runDelegate(
  bot: BotRecord,
  payload: Record<string, unknown>,
  context: BotDispatchContext,
): Promise<Record<string, unknown>> {
  const role = text(payload.role) || "Engineer";
  const task = text(payload.task);
  if (!task) {
    return { status: "rejected", reason: "missing_task" };
  }
  const busy = bot.teammates.filter(
    (mate) => mate.status === "starting" || mate.status === "working",
  ).length;
  if (busy >= MAX_TEAMMATES_PER_BOT) {
    return {
      status: "rejected",
      reason: "team_full",
      guidance: `At most ${MAX_TEAMMATES_PER_BOT} teammates work at once. Check on them with team and wait for one to finish.`,
    };
  }
  const moduleContext: ModuleContext = {
    bot,
    conversationId: context.conversationId ?? bot.conversationId,
  };
  const folder = await botWorkingDir(moduleContext);
  const shared = payload.isolation === "shared";
  const model = teammateModel(text(payload.model), bot.teamModel);
  const base = {
    model: modelChoice(model),
    initialUserMsg: task,
    extraSystemSuffix: teammateBrief(bot, role),
    ...(moduleContext.conversationId
      ? { parentConversationId: moduleContext.conversationId }
      : {}),
  };
  let isolation: "worktree" | "shared" | "none" = "none";
  let started;
  try {
    if (!folder) {
      started = await AgentServerConversationService.createConversation(base);
    } else if (shared) {
      isolation = "shared";
      started = await AgentServerConversationService.createConversation({
        ...base,
        workingDirOverride: folder,
        workspaceMode: "local_repo",
      });
    } else {
      try {
        isolation = "worktree";
        started = await AgentServerConversationService.createConversation({
          ...base,
          extraSystemSuffix: teammateBrief(bot, role, true),
          workingDirOverride: folder,
          workspaceMode: "new_worktree",
        });
      } catch {
        // Not a git checkout (or worktrees unavailable): share the folder.
        isolation = "shared";
        started = await AgentServerConversationService.createConversation({
          ...base,
          workingDirOverride: folder,
          workspaceMode: "local_repo",
        });
      }
    }
  } catch (error) {
    return {
      status: "error",
      reason: "launch_failed",
      detail: error instanceof Error ? clip(error.message, 240) : "unknown",
    };
  }
  const conversationId = started.app_conversation_id ?? started.id;
  const title = text(payload.title) || `${bot.name} · ${role}`;
  void AgentServerConversationService.updateConversationTitle(
    conversationId,
    title,
  ).catch(() => undefined);
  const worksIn = await botWorkingDir({
    bot: { ...bot, home: { kind: "none" } },
    conversationId,
  });
  const at = iso(context);
  const teammate: BotTeammate = {
    id: newBotId("mate"),
    botId: bot.id,
    role,
    title,
    task: clip(task, 600),
    conversationId,
    model,
    ...(worksIn ? { folder: worksIn } : {}),
    status: "starting",
    lastMessage: "",
    startedAt: at,
    updatedAt: at,
  };
  const store = useBotsStore.getState();
  store.saveTeammate(bot.id, teammate);
  store.bumpStat(bot.id, "delegations");
  note(bot.id, context, {
    kind: "delegate",
    text: `Brought in a ${role}: ${clip(task, 120)}`,
    link: { path: `/conversations/${conversationId}`, label: title },
  });
  return {
    status: "ok",
    teammate: teammateReadout(teammate),
    isolation,
    guidance:
      "The teammate works on its own. Go on with your own part, then end your turn: you are woken with its report when it stops. Never wait with sleep; it blocks every message to you.",
  };
}

/* ── Schedules ─────────────────────────────────────────────────────────── */

/**
 * A scheduled run is a session the bot starts, so it uses the bot's team
 * model (NB-014). Before, every run used the active profile, so a bot set to a
 * small model for cost ran its schedules on whatever the user chats with.
 * Auto, or a profile that no longer exists, leaves the active profile.
 */
function scheduleModel(bot: BotRecord): string | undefined {
  if (bot.teamModel === AUTO_MODEL) return undefined;
  const { profiles } = useModelRoutingStore.getState();
  return profiles.some((profile) => profile.name === bot.teamModel)
    ? bot.teamModel
    : undefined;
}

async function runSchedule(
  bot: BotRecord,
  payload: Record<string, unknown>,
  context: BotDispatchContext,
): Promise<Record<string, unknown>> {
  const name = text(payload.name);
  const prompt = text(payload.prompt);
  const github =
    payload.github && typeof payload.github === "object"
      ? (payload.github as Record<string, unknown>)
      : null;
  const home = bot.home.kind === "repository" ? bot.home.name : "";
  // A run starts in a folder of its own, so a bot that works in a local
  // folder has to be told where that is.
  const folder = bot.home.kind === "folder" ? bot.home.name : "";
  let created;
  try {
    created = await createBotAutomation({
      name: name ? `${bot.name}: ${name}` : "",
      prompt: prompt
        ? [
            `You are running as ${bot.name}, a Neo Bot.`,
            bot.mission ? `Standing mission: ${bot.mission}` : "",
            folder ? `Work in this folder: ${folder}` : "",
            `This run: ${prompt}`,
          ]
            .filter(Boolean)
            .join("\n")
        : "",
      cron: text(payload.cron) || undefined,
      github: github
        ? {
            event: text(github.event),
            repository: text(github.repository) || home,
            match: text(github.match) || undefined,
          }
        : undefined,
      repository: home || undefined,
      model: scheduleModel(bot),
    });
  } catch (error) {
    return {
      status: "error",
      reason: "automation_service_failed",
      detail: error instanceof Error ? clip(error.message, 240) : "unknown",
    };
  }
  if (!created.ok) {
    return {
      status: "rejected",
      reason: created.reason,
      ...(created.guidance ? { guidance: created.guidance } : {}),
    };
  }
  const schedule = {
    id: newBotId("sched"),
    botId: bot.id,
    automationId: created.automationId,
    name,
    trigger: created.trigger,
    createdAt: iso(context),
  };
  useBotsStore.getState().addSchedule(bot.id, schedule);
  note(bot.id, context, {
    kind: "schedule",
    module: "automations",
    text: `Scheduled "${name}" (${created.trigger})`,
    link: {
      path: created.automationId
        ? `/automations/${created.automationId}`
        : "/automations",
      label: name,
    },
  });
  return {
    status: "ok",
    schedule_id: schedule.id,
    automation_id: created.automationId,
    trigger: created.trigger,
  };
}

/* ── Module actions ────────────────────────────────────────────────────── */

async function runAct(
  bot: BotRecord,
  payload: Record<string, unknown>,
  context: BotDispatchContext,
): Promise<Record<string, unknown>> {
  const { module } = payload;
  const actionName = text(payload.action);
  const action = actionFor(module, actionName);
  if (!action) return { status: "rejected", reason: "unknown_action" };
  const args = argsOf(payload);
  const activityModule = isModule(module) ? { module } : {};
  let outcome;
  try {
    outcome = await action.run(args, {
      bot,
      conversationId: context.conversationId ?? bot.conversationId,
    });
  } catch (error) {
    const detail =
      error instanceof Error ? clip(error.message, 240) : "unknown";
    note(bot.id, context, {
      kind: "error",
      ...activityModule,
      text: `${specFor(module)?.title}: ${actionName} failed (${detail})`,
    });
    return {
      status: "error",
      module,
      action: actionName,
      detail,
      guidance:
        "The call failed in the app. Do not invent a result; tell the user what failed, or try a different approach.",
    };
  }
  if (!outcome.ok) {
    return {
      status: "rejected",
      module,
      action: actionName,
      reason: outcome.reason,
      ...(outcome.guidance ? { guidance: outcome.guidance } : {}),
    };
  }
  const store = useBotsStore.getState();
  store.bumpStat(bot.id, "actions");
  note(bot.id, context, {
    kind: "module",
    ...activityModule,
    text: outcome.summary,
    link: outcome.link,
  });
  return {
    status: "ok",
    module,
    action: actionName,
    ...outcome.data,
    ...(outcome.link ? { link: outcome.link.path } : {}),
  };
}

type HeldCommand = NonNullable<BotDecision["pending"]>["command"];

async function runHeld(
  bot: BotRecord,
  command: HeldCommand,
  payload: Record<string, unknown>,
  context: BotDispatchContext,
): Promise<Record<string, unknown>> {
  if (command === "delegate") return runDelegate(bot, payload, context);
  if (command === "schedule") return runSchedule(bot, payload, context);
  return runAct(bot, payload, context);
}

function describeHeld(
  bot: BotRecord,
  command: HeldCommand,
  payload: Record<string, unknown>,
): { title: string; detail: string; factsFirst?: boolean } {
  if (command === "delegate") {
    return {
      title: `${bot.name} wants to bring in a ${text(payload.role) || "teammate"}`,
      detail: clip(text(payload.task), 400),
    };
  }
  if (command === "schedule") {
    const when =
      text(payload.cron) ||
      (payload.github && typeof payload.github === "object"
        ? `${text((payload.github as Record<string, unknown>).event)} on ${text((payload.github as Record<string, unknown>).repository)}`
        : "");
    return {
      title: `${bot.name} wants to schedule "${text(payload.name)}"`,
      detail: clip(`${when}\n${text(payload.prompt)}`.trim(), 400),
    };
  }
  const spec = specFor(payload.module);
  const action = actionFor(payload.module, text(payload.action));
  if (action?.explain) {
    return {
      title:
        payload.module === "self"
          ? `${bot.name} wants to change its own setup`
          : `${bot.name} asks you to confirm`,
      detail: clip(action.explain(argsOf(payload), bot), 1200),
      factsFirst: true,
    };
  }
  const args = payload.args ? JSON.stringify(payload.args) : "";
  return {
    title: `${bot.name} wants to use ${spec?.title}: ${text(payload.action)}`,
    detail: clip(
      [action?.description ?? "", args].filter(Boolean).join("\n"),
      400,
    ),
  };
}

function refuseOverBudget(
  bot: BotRecord,
  command: BotControlCommand,
  context: BotDispatchContext,
): Record<string, unknown> {
  note(bot.id, context, {
    kind: "refused",
    text: `Budget of $${bot.budgetUsd} is spent; held back "${command}"`,
  });
  useBotsStore.getState().setMood(bot.id, "alert");
  return {
    status: "rejected",
    reason: "budget_exhausted",
    budget_usd: bot.budgetUsd,
    guidance:
      "This bot's budget is spent. Stop, tell the user what is left to do, and let them raise the budget.",
  };
}

/** Runs the command now, or holds it behind an approval card. */
async function gate(
  bot: BotRecord,
  command: HeldCommand,
  effect: ActionEffect,
  payload: Record<string, unknown>,
  rationale: string,
  context: BotDispatchContext,
): Promise<Record<string, unknown>> {
  // Its own setup costs nothing, and raising the budget is how it goes on.
  const spends = effect !== "read" && payload.module !== "self";
  if (spends && budgetSpent(bot, currentCost(context)))
    return refuseOverBudget(bot, command, context);
  if (!needsApproval(bot.autonomy, effect)) {
    return runHeld(bot, command, payload, context);
  }
  // The bot often sends a held request again because the "held" receipt
  // reaches it after its turn ended. Seen live: two cards for one teammate
  // job, and approving both would start the job twice.
  const sameRequest = JSON.stringify({ command, payload });
  const waiting = openDecisions(bot).find(
    (d) => d.pending && JSON.stringify(d.pending) === sameRequest,
  );
  if (waiting) {
    return {
      status: "pending_user",
      decision_id: waiting.id,
      held: command,
      already_waiting: true,
      guidance:
        "This exact request is already waiting for the user's approval. Do not send it again: the result arrives as a receipt.",
    };
  }
  const { title, detail, factsFirst } = describeHeld(bot, command, payload);
  const decision: BotDecision = {
    id: newBotId("dec"),
    botId: bot.id,
    kind: "approval",
    title,
    // What will really happen comes before what the bot says about it.
    detail: (factsFirst ? [detail, rationale] : [rationale, detail])
      .filter(Boolean)
      .join("\n"),
    options: [
      { id: APPROVE_OPTION_ID, label: "Approve" },
      { id: DENY_OPTION_ID, label: "Not now" },
    ],
    status: "open",
    answer: null,
    pending: { command, payload },
    askedAt: iso(context),
    answeredAt: null,
  };
  const store = useBotsStore.getState();
  store.addDecision(bot.id, decision);
  store.setMood(bot.id, "alert");
  note(bot.id, context, {
    kind: "decision",
    text: `Waiting for approval: ${title}`,
  });
  return {
    status: "pending_user",
    decision_id: decision.id,
    held: command,
    guidance:
      "The studio is holding this until the user approves. Tell the user in one line what you asked for, then wait: the result arrives as a receipt. Do not call it again.",
  };
}

/* ── Describe ──────────────────────────────────────────────────────────── */

async function describeBot(
  bot: BotRecord,
  context: BotDispatchContext,
): Promise<Record<string, unknown>> {
  const teammates = bot.teammates.length ? await refreshTeammates(bot.id) : [];
  const mission = activeMission(bot);
  const level = levelOf(bot.stats);
  const cost = currentCost(context);
  const folder = await botWorkingDir({
    bot,
    conversationId: context.conversationId ?? bot.conversationId,
  });
  return {
    bot: {
      name: bot.name,
      mission: bot.mission,
      autonomy: bot.autonomy,
      level: level.level,
      rank: level.rank,
    },
    resumed: bot.activity.length > 0,
    workspace: folder,
    budget: {
      limit_usd: bot.budgetUsd,
      spent_usd: cost,
      exhausted: budgetSpent(bot, cost),
    },
    always_available: Object.entries(CORE_MODULES).map(([module, spec]) => ({
      module,
      does: spec.description,
      actions: Object.keys(spec.actions),
    })),
    modules: bot.modules.map((module) => ({
      module,
      title: BOT_MODULE_SPECS[module].title,
      does: BOT_MODULE_SPECS[module].description,
      actions: Object.keys(BOT_MODULE_SPECS[module].actions),
    })),
    current_mission: mission
      ? {
          id: mission.id,
          title: mission.title,
          status: mission.status,
          steps: mission.steps,
          ...(mission.metric ? { metric: mission.metric } : {}),
        }
      : null,
    open_decisions: openDecisions(bot).map((decision) => ({
      id: decision.id,
      kind: decision.kind,
      title: decision.title,
      ...(decision.access ? { access: accessLabel(decision.access) } : {}),
    })),
    you: selfReadout(bot),
    teammates: teammates.map(teammateReadout),
    model: bot.model,
    team_model: bot.teamModel,
    check_in: bot.checkIn,
    schedules: bot.schedules.map((schedule) => ({
      name: schedule.name,
      trigger: schedule.trigger,
      automation_id: schedule.automationId,
    })),
    recent_activity: bot.activity.slice(-8).map((entry) => entry.text),
    commands: COMMAND_SHAPES,
  };
}

/* ── Mission ───────────────────────────────────────────────────────────── */

function stepsFrom(
  input: unknown,
  current: readonly MissionStep[],
): MissionStep[] {
  if (!Array.isArray(input)) return [];
  const ids = distinctIds(input, "s");
  return input
    .map((raw, index): MissionStep | null => {
      const step = raw as Record<string, unknown>;
      const title = text(typeof raw === "string" ? raw : step?.title);
      if (!title) return null;
      return {
        id: ids[index],
        title: clip(title, 140),
        // The plan sent again, say with a step added, loses no progress.
        status:
          current.find((known) => known.title === clip(title, 140))?.status ??
          "pending",
      };
    })
    .filter((step): step is MissionStep => step !== null)
    .slice(0, 20);
}

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * The mission's number. A reading needs a source, because a figure nobody can
 * trace is the one thing this chart must not show.
 */
function metricFrom(
  current: MissionMetric | undefined,
  payload: Record<string, unknown>,
  at: string,
): { metric?: MissionMetric; rejected?: Record<string, unknown> } {
  const wanted = (payload.metric ?? null) as Record<string, unknown> | null;
  let metric = current;
  if (wanted && text(wanted.name)) {
    const name = clip(text(wanted.name), 80);
    metric = {
      name,
      unit: clip(text(wanted.unit), 16),
      target: finite(wanted.target),
      readings: current?.name === name ? current.readings : [],
    };
  }
  const reading = (payload.reading ?? null) as Record<string, unknown> | null;
  if (!reading) return { metric };
  const value = finite(reading.value);
  const source = clip(text(reading.source), 160);
  if (!metric || value === null || !source) {
    return {
      rejected: {
        status: "rejected",
        reason: "bad_reading",
        guidance:
          "A reading needs a metric on the mission, a number, and the source it came from (a command you ran or a receipt).",
      },
    };
  }
  return {
    metric: {
      ...metric,
      readings: [...metric.readings, { at, value, source }].slice(
        -MAX_METRIC_READINGS,
      ),
    },
  };
}

function applyMission(
  bot: BotRecord,
  payload: Record<string, unknown>,
  context: BotDispatchContext,
): Record<string, unknown> {
  const at = iso(context);
  const store = useBotsStore.getState();
  const current = activeMission(bot);
  const steps = stepsFrom(payload.steps, current?.steps ?? []);
  const title = text(payload.title);
  let mission: BotMission;
  let started = false;
  if (current && payload.new === true) {
    return {
      status: "rejected",
      reason: "mission_active",
      active: { id: current.id, title: current.title },
      guidance:
        "A job is still in progress. Close it first (status done, or failed with a summary), then start the new one.",
    };
  }
  if (!current) {
    if (!title) {
      return {
        status: "rejected",
        reason: "no_mission",
        guidance:
          "There is no job in progress. Start one with a title and steps.",
      };
    }
    mission = {
      id: newBotId("job"),
      botId: bot.id,
      title: clip(title, 140),
      status: "active",
      steps,
      summary: "",
      startedAt: at,
      endedAt: null,
    };
    started = true;
  } else {
    mission = {
      ...current,
      ...(title ? { title: clip(title, 140) } : {}),
      ...(steps.length ? { steps } : {}),
    };
  }
  if (Array.isArray(payload.update)) {
    const unknown: string[] = [];
    payload.update.forEach((raw) => {
      const update = raw as Record<string, unknown>;
      const id = text(update?.id);
      const status = update?.status as StepStatus;
      if (!STEP_STATUSES.includes(status)) return;
      if (!mission.steps.some((step) => step.id === id)) {
        unknown.push(id);
        return;
      }
      mission = {
        ...mission,
        steps: mission.steps.map((step) =>
          step.id === id ? { ...step, status } : step,
        ),
      };
    });
    if (unknown.length) {
      return {
        status: "rejected",
        reason: "unknown_steps",
        unknown,
        steps: mission.steps.map((step) => step.id),
      };
    }
  }
  const status = payload.status as MissionStatus;
  if (MISSION_STATUSES.includes(status)) {
    if (status === "done") {
      const unfinished = mission.steps.filter(
        (step) => step.status === "pending" || step.status === "active",
      );
      if (unfinished.length) {
        return {
          status: "rejected",
          reason: "steps_unfinished",
          unfinished: unfinished.map((step) => step.id),
          guidance:
            "Finish these steps or mark them skipped (and say why) before closing the job.",
        };
      }
      if (openDecisions(bot).length) {
        return {
          status: "rejected",
          reason: "open_decisions",
          guidance: "A decision is still waiting for the user.",
        };
      }
    }
    mission = {
      ...mission,
      status,
      endedAt: status === "done" || status === "failed" ? at : null,
    };
  }
  const measured = metricFrom(mission.metric, payload, at);
  if (measured.rejected) return measured.rejected;
  if (measured.metric) mission = { ...mission, metric: measured.metric };
  const summary = text(payload.summary);
  if (summary) mission = { ...mission, summary: clip(summary, 1200) };
  store.saveMission(bot.id, mission);
  if (started) {
    note(bot.id, context, {
      kind: "mission",
      text: `Started: ${mission.title}`,
    });
  }
  if (mission.status === "done" && current?.status !== "done") {
    store.bumpStat(bot.id, "missionsCompleted");
    store.setMood(bot.id, "celebrating");
    note(bot.id, context, {
      kind: "mission",
      text: `Finished: ${mission.title}`,
    });
  } else if (mission.status === "failed") {
    store.setMood(bot.id, "confused");
    note(bot.id, context, {
      kind: "mission",
      text: `Stopped: ${mission.title}`,
    });
  }
  return {
    status: "ok",
    mission: {
      id: mission.id,
      title: mission.title,
      status: mission.status,
      steps: mission.steps,
      ...(mission.metric ? { metric: mission.metric } : {}),
    },
  };
}

/* ── Remember ──────────────────────────────────────────────────────────── */

const REMEMBER_LAYERS: readonly BrainLayer[] = [
  "fact",
  "decision",
  "convention",
  "policy",
  "gate",
];

async function runRemember(
  bot: BotRecord,
  payload: Record<string, unknown>,
  context: BotDispatchContext,
): Promise<Record<string, unknown>> {
  const statement = text(payload.statement);
  if (!statement) return { status: "rejected", reason: "missing_statement" };
  const secrets = scanForSecrets(payload);
  if (!secrets.ok) {
    return {
      status: "rejected",
      reason: "secret_detected",
      guidance:
        "Never store credentials or connection strings. Refer to them by environment-variable name.",
    };
  }
  const conversationId = context.conversationId ?? bot.conversationId;
  const workspaceId = await botWorkspaceId({ bot, conversationId });
  if (!workspaceId) {
    return {
      status: "rejected",
      reason: "no_workspace",
      guidance:
        "Neo Brain keeps learnings per workspace, and this bot has none. Tell the user instead.",
    };
  }
  const layer = REMEMBER_LAYERS.includes(payload.kind as BrainLayer)
    ? (payload.kind as BrainLayer)
    : "fact";
  const kind = LAYER_TO_KIND[layer];
  const subject =
    text(payload.subject) ||
    `${layer}:${statement
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 48)}`;
  const at = iso(context);
  const key = learningKey(kind, subject, statement);
  const learning: BrainLearning = {
    id: key,
    key,
    layer,
    candidate: {
      workspaceId,
      kind,
      subject,
      statement: clip(statement, 600),
      tags: ["neo-bot", bot.name.toLowerCase()],
      provenance: {
        source: "agent-claim",
        sourceId: `bot:${bot.name}`,
        conversationId: conversationId ?? null,
        observedAt: at,
      },
    },
    // A bot's note is something Neo inferred: a person approves it first.
    needsReview: true,
    evidence: `Noted by ${bot.name}`,
    createdAt: at,
  };
  const result = learn(workspaceId, [learning], conversationId ?? null);
  const queued = result.queuedForReview.length > 0;
  const known = result.reinforced.length > 0;
  if (queued || known) {
    useBotsStore.getState().bumpStat(bot.id, "memories");
    note(bot.id, context, {
      kind: "memory",
      module: "brain",
      text: `Noted for Neo Brain: ${clip(statement, 140)}`,
      link: { path: "/usage", label: "Neo Brain" },
    });
  }
  let outcome = "skipped";
  if (queued) outcome = "waiting_for_review";
  else if (known) outcome = "already_known";
  return {
    status: "ok",
    outcome,
    ...(queued
      ? {
          guidance:
            "Saved to the review queue. The user approves it under Usage ▸ Brain before every agent sees it.",
        }
      : {}),
  };
}

/* ── Dispatcher ────────────────────────────────────────────────────────── */

function refused(
  bot: BotRecord,
  context: BotDispatchContext,
  textLine: string,
) {
  note(bot.id, context, { kind: "refused", text: textLine });
}

/** Answers one call of the bot, in one tab only. */
export function handleBotControlAction(
  action: BotControlAction,
  context: BotDispatchContext,
): Promise<void> {
  // One call at a time, like the other studios (see studio-call-queue).
  return queueStudioCall(context.conversationId, () =>
    claimStudioCall(context.actionId, () =>
      answerBotControlAction(action, context),
    ),
  );
}

async function answerBotControlAction(
  action: BotControlAction,
  context: BotDispatchContext,
): Promise<void> {
  const post = (payload: Record<string, unknown>) =>
    context.postResult(receipt(withActionId(payload, context.actionId)));

  if (!isCommand(action.command)) {
    if (mayAnswerWithoutProject(context))
      post({
        status: "rejected",
        reason: "unknown_command",
        valid_commands: BOT_CONTROL_COMMANDS,
      });
    return;
  }
  const found = findBotForConversation(context.conversationId);
  if (
    !context.lateReplay &&
    !isFreshAction(
      context.actionAt,
      (context.now ?? Date.now)(),
      NO_PROJECT_REPLY_MAX_AGE_MS,
    )
  ) {
    // History (socket resend or mount catch-up): record it, never answer it.
    if (found && context.actionId)
      useBotsStore.getState().markActionHandled(found.id, context.actionId);
    return;
  }
  if (!found) {
    // A historic call re-sent by the socket must not wake the agent.
    if (!mayAnswerWithoutProject(context)) return;
    post({
      status: "rejected",
      reason: "no_bot",
      guidance:
        "This conversation does not belong to a Neo Bot. Ask the user to open the bot from the Bots page.",
    });
    return;
  }
  const store = useBotsStore.getState();
  if (context.actionId && !store.markActionHandled(found.id, context.actionId))
    return;
  const bot = freshBot(found.id) ?? found;
  const payload = payloadOf(action);
  const rationale = text(action.rationale);

  switch (action.command) {
    case "describe": {
      post({ status: "ok", ...(await describeBot(bot, context)) });
      return;
    }

    case "help": {
      const module = payload.module;
      const core = coreModule(module);
      if (core) {
        post({ status: "ok", ...describeSpec(String(module), core) });
        return;
      }
      if (!isModule(module)) {
        post({
          status: "rejected",
          reason: "unknown_module",
          modules: bot.modules,
        });
        return;
      }
      if (!bot.modules.includes(module)) {
        post({
          status: "rejected",
          reason: "module_not_allowed",
          modules: bot.modules,
        });
        return;
      }
      post({ status: "ok", ...describeModule(module) });
      return;
    }

    case "act": {
      const module = payload.module;
      if (!specFor(module)) {
        post({
          status: "rejected",
          reason: "unknown_module",
          modules: [...Object.keys(CORE_MODULES), ...bot.modules],
        });
        return;
      }
      if (isModule(module) && !bot.modules.includes(module)) {
        refused(
          bot,
          context,
          `Not allowed to use ${BOT_MODULE_SPECS[module].title}`,
        );
        post({
          status: "rejected",
          reason: "module_not_allowed",
          module,
          modules: bot.modules,
          guidance:
            'The user has not given you this module. If the job needs it, ask for it: act on "self", change_limits { modules_on: [...] }.',
        });
        return;
      }
      const spec = actionFor(module, text(payload.action));
      if (!spec) {
        post({
          status: "rejected",
          reason: "unknown_action",
          module,
          actions: Object.keys(specFor(module)!.actions),
        });
        return;
      }
      // The reason is as often given beside the arguments as in them.
      if (module === "access" && !text(argsOf(payload).why)) {
        payload.args = {
          ...argsOf(payload),
          why: text(payload.why) || rationale,
        };
      }
      const effect = spec.effectOf?.(argsOf(payload), bot) ?? spec.effect;
      post(await gate(bot, "act", effect, payload, rationale, context));
      return;
    }

    case "open": {
      const path = text(payload.path);
      if (!isAppPath(path)) {
        post({
          status: "rejected",
          reason: "not_an_app_path",
          places: APP_PLACES.map((place) => place.path),
        });
        return;
      }
      const label =
        text(payload.label) ||
        APP_PLACES.find((place) => path.startsWith(place.path))?.label ||
        path;
      note(bot.id, context, {
        kind: "open",
        text: `Pointed you to ${label}`,
        link: { path, label },
      });
      const navigate = context.navigate ?? botNavigator;
      const went = payload.go === true && Boolean(navigate);
      if (went) navigate?.(path);
      post({
        status: "ok",
        path,
        navigated: went,
        ...(went
          ? {}
          : {
              guidance:
                "A link is on your deck for the user to click. Mention it in one line.",
            }),
      });
      return;
    }

    case "delegate": {
      post(await gate(bot, "delegate", "change", payload, rationale, context));
      return;
    }

    case "team": {
      const to = text(payload.to);
      const message = text(payload.message);
      if (to && message) {
        const mate = bot.teammates.find((m) => m.id === to);
        if (!mate) {
          post({
            status: "rejected",
            reason: "no_such_teammate",
            teammates: bot.teammates.map((m) => m.id),
          });
          return;
        }
        // Asking who is on the team is free; more work for them is not.
        if (budgetSpent(bot, currentCost(context))) {
          post(refuseOverBudget(bot, "team", context));
          return;
        }
        try {
          await AgentServerConversationService.sendMessage(
            mate.conversationId,
            {
              role: "user",
              content: [{ type: "text", text: message }],
            },
          );
        } catch {
          post({ status: "error", reason: "send_failed", teammate: to });
          return;
        }
        store.patchTeammate(bot.id, to, {
          status: "working",
          updatedAt: iso(context),
        });
        note(bot.id, context, {
          kind: "delegate",
          text: `Followed up with ${mate.role}`,
        });
      }
      const teammates = await refreshTeammates(bot.id);
      post({ status: "ok", teammates: teammates.map(teammateReadout) });
      return;
    }

    case "ask": {
      const title = text(payload.title);
      const optionIds = Array.isArray(payload.options)
        ? distinctIds(payload.options, "o")
        : [];
      const options = Array.isArray(payload.options)
        ? payload.options
            .map((raw, index) => {
              const option = raw as Record<string, unknown>;
              const label = text(typeof raw === "string" ? raw : option?.label);
              if (!label) return null;
              return {
                id: optionIds[index],
                label: clip(label, 80),
                ...(text(option?.detail)
                  ? { detail: clip(text(option.detail), 200) }
                  : {}),
              };
            })
            .filter((option): option is NonNullable<typeof option> => !!option)
        : [];
      if (!title || options.length < 2 || options.length > 6) {
        post({
          status: "rejected",
          reason: "bad_question",
          guidance: "Give a title and two to six options, each with a label.",
        });
        return;
      }
      // Asked again before the first receipt reached the bot: one card.
      const labels = JSON.stringify(options.map((option) => option.label));
      const asked = openDecisions(bot).find(
        (d) =>
          d.kind === "question" &&
          d.title === clip(title, 160) &&
          JSON.stringify(d.options.map((option) => option.label)) === labels,
      );
      if (asked) {
        post({
          status: "pending_user",
          decision_id: asked.id,
          already_waiting: true,
          guidance:
            "This question is already on the deck. Do not ask it again: the user's choice arrives as a receipt.",
        });
        return;
      }
      const decision: BotDecision = {
        id: newBotId("dec"),
        botId: bot.id,
        kind: "question",
        title: clip(title, 160),
        detail: clip(text(payload.detail), 600),
        options,
        status: "open",
        answer: null,
        askedAt: iso(context),
        answeredAt: null,
      };
      store.addDecision(bot.id, decision);
      store.setMood(bot.id, "thinking");
      note(bot.id, context, {
        kind: "decision",
        text: `Asked: ${decision.title}`,
      });
      post({
        status: "pending_user",
        decision_id: decision.id,
        guidance:
          "The cards are on your deck. Wait for the user's choice; it arrives as a receipt.",
      });
      return;
    }

    case "remember": {
      post(await runRemember(bot, payload, context));
      return;
    }

    case "mission": {
      post(applyMission(bot, payload, context));
      return;
    }

    case "schedule": {
      post(await gate(bot, "schedule", "risky", payload, rationale, context));
      return;
    }

    case "emote": {
      const mood = BOT_MOODS.includes(payload.mood as BotMood)
        ? (payload.mood as BotMood)
        : bot.mood;
      const say = text(payload.say);
      store.setMood(bot.id, mood, say ? clip(say, 160) : undefined);
      return;
    }

    case "log": {
      const line = text(payload.text);
      if (line) note(bot.id, context, { kind: "note", text: line });
      return;
    }

    default:
  }
}

/* ── The user's side of a decision ─────────────────────────────────────── */

/**
 * The user clicked a card. A question's answer goes back to the bot; an
 * approval makes the studio run the held command and post its real receipt.
 */
/**
 * A schedule the user set up from the deck (no approval card: the click is
 * the approval). Same path as the bot's own `schedule` command.
 */
export async function createBotSchedule(
  botId: string,
  request: { name: string; prompt: string; cron: string },
): Promise<boolean> {
  const bot = freshBot(botId);
  if (!bot) return false;
  const outcome = await runSchedule(bot, request, {
    postResult: () => {},
  });
  return outcome.status === "ok";
}

/** Deletes the automation behind a schedule, then forgets the schedule. */
export async function removeBotSchedule(
  botId: string,
  scheduleId: string,
): Promise<boolean> {
  const bot = freshBot(botId);
  const schedule = bot?.schedules.find((s) => s.id === scheduleId);
  if (!bot || !schedule) return false;
  try {
    if (schedule.automationId)
      await AutomationService.deleteAutomation(schedule.automationId);
  } catch (error) {
    // Deleted in Automations already: the schedule is gone, so forget it.
    // Before, the deck kept a row that only ever answered "could not remove".
    const status =
      (error as { response?: { status?: number } })?.response?.status ??
      (error as { status?: number })?.status;
    if (status !== 404) return false;
  }
  useBotsStore.getState().removeSchedule(botId, scheduleId);
  return true;
}

export async function answerBotDecision(
  botId: string,
  decisionId: string,
  optionId: string,
  context: Omit<BotDispatchContext, "actionId">,
): Promise<void> {
  const bot = freshBot(botId);
  const decision = bot?.decisions.find((d) => d.id === decisionId);
  if (!bot || decision?.status !== "open") return;
  // Answered in another tab already (its copy is saved before any sync
  // event reaches this one): pick that answer up instead of running the
  // held command a second time.
  const saved = persistedStudioCard<BotDecision>(
    BOTS_STORAGE_KEY,
    botId,
    "decisions",
    decisionId,
    "bots",
  );
  if (saved && saved.status !== "open") {
    await useBotsStore.persist.rehydrate();
    return;
  }
  const option = decision.options.find((o) => o.id === optionId);
  if (!option) return;
  const store = useBotsStore.getState();
  store.answerDecision(botId, decisionId, optionId);
  store.bumpStat(botId, "decisionsAnswered");
  store.setMood(botId, "idle");
  const post = (payload: Record<string, unknown>) =>
    context.postResult(receipt(payload));

  if (decision.kind === "access") {
    // Granting goes through the card's own form; the only answer is no.
    note(botId, context, {
      kind: "refused",
      text: `You said not now: ${decision.title}`,
    });
    post({
      status: "declined",
      decision_id: decisionId,
      access: decision.access ? accessLabel(decision.access) : undefined,
      guidance:
        "The user said not now. Take it well: say in one line what you will do instead, and find another way to the goal. Do not ask for this again unless they bring it up.",
    });
    return;
  }
  if (decision.kind === "question" || !decision.pending) {
    post({
      status: "answered",
      decision_id: decisionId,
      answer: option.id,
      label: option.label,
    });
    return;
  }
  if (optionId !== APPROVE_OPTION_ID) {
    note(botId, context, {
      kind: "refused",
      text: `You declined: ${decision.title}`,
    });
    post({
      status: "denied",
      decision_id: decisionId,
      held: decision.pending.command,
      guidance:
        "The user said no. Do not retry this or raise another card about it: say so in one line and go on without it.",
    });
    return;
  }
  const current = freshBot(botId) ?? bot;
  const heldModule = decision.pending.payload.module;
  if (
    decision.pending.command === "act" &&
    isModule(heldModule) &&
    !current.modules.includes(heldModule)
  ) {
    // The user switched the module off after the card was raised.
    post({
      status: "rejected",
      reason: "module_off",
      module: heldModule,
      decision_id: decisionId,
    });
    return;
  }
  const result = await runHeld(
    current,
    decision.pending.command,
    decision.pending.payload,
    context,
  );
  post({ ...result, decision_id: decisionId, approved_by_user: true });
}

const SAVED_PLAN_RECEIPT = `${BOT_RESULT_PREFIX}{"status":"ok","mission":`;

/**
 * The id of the newest receipt the bot stopped without acting on, or null.
 *
 * @spec NB-003 — One client tool, twelve frozen commands
 */
export function unansweredReceiptId(
  events: readonly OpenHandsEvent[],
  now: number,
  cardOpen = false,
): string | null {
  return findUnansweredReceipt(events, now, {
    prefix: BOT_RESULT_PREFIX,
    isSettled: (text, replied) =>
      // It is the user's turn: the bot has answered and a card is waiting.
      // Only the answer to another card still needs the bot.
      (cardOpen && replied && !text.includes('"decision_id"')) ||
      // A held command or a question waits for the user, not for the bot.
      text.includes('"status":"pending_user"') ||
      // Saving the plan changes nothing the bot has to react to: once it has
      // replied, asking it to continue only buys the same report twice.
      (replied && text.startsWith(SAVED_PLAN_RECEIPT)),
  });
}

/* ── Replay ────────────────────────────────────────────────────────────── */

/** A command older than this missed its moment; the replay rules decide. */
export const LIVE_COMMAND_MS = 120_000;

const HELD_COMMANDS: ReadonlySet<string> = new Set([
  "act",
  "delegate",
  "schedule",
]);

/**
 * Catch-up for commands that arrived while the bot's page was closed. Reads
 * and bookkeeping are handled now; anything that would change something is
 * answered `studio_was_away` (running it unasked, minutes or days late,
 * would surprise the user). Two minutes is not late: the first calls of a new
 * chat come before its page listens, and a bot whose page had just opened was
 * told that nobody was there.
 */
export async function replayMissedBotCommands(
  events: readonly OpenHandsEvent[],
  context: Omit<BotDispatchContext, "actionId">,
): Promise<string[]> {
  const bot = findBotForConversation(context.conversationId);
  if (!bot) return [];
  const now = (context.now ?? Date.now)();
  // A call the studio already answered, or one the bot moved on from, is
  // history: answering it again wakes the agent (BF-279). This must not
  // depend on the handled list, which starts empty and can be lost.
  const settled = settledStudioCallIds(
    events,
    isBotControlActionEvent,
    BOT_RESULT_PREFIX,
  );
  // Unanswered calls older than the history window are applied late, with
  // their receipts recorded without starting the agent (BF-560).
  const receiptsNameCalls = hasIdentifiedReceipts(events, BOT_RESULT_PREFIX);
  const ageOf = (event: OpenHandsEvent) =>
    unansweredCallAge(event.timestamp, now, receiptsNameCalls);
  const late = <T extends object>(ctx: T, event: OpenHandsEvent): T =>
    ageOf(event) === "late"
      ? {
          ...ctx,
          lateReplay: true,
          postResult: recordOnlyPoster(context.conversationId!),
        }
      : ctx;
  events.forEach((event) => {
    if (!isBotControlActionEvent(event)) return;
    const id = String(event.id);
    if (settled.has(id) || ageOf(event) === "history")
      useBotsStore.getState().markActionHandled(bot.id, id);
  });
  const handled = new Set(
    useBotsStore.getState().bots[bot.id]?.handledActionIds ?? [],
  );
  const replayed: string[] = [];
  for (const event of events) {
    if (!isBotControlActionEvent(event)) continue;
    const id = String(event.id);
    // A live call waiting for this catch-up is answered by its own path.
    if (handled.has(id) || isLiveCallPending(id)) continue;
    const { command } = event.action;
    const store = useBotsStore.getState();
    // A stale mood is not worth replaying; a missed log line still belongs
    // in the activity feed and goes through the normal dispatcher below.
    if (command === "emote") {
      store.markActionHandled(bot.id, id);
      continue;
    }
    const { module, action } = payloadOf(event.action);
    const effect =
      command === "act" ? actionFor(module, text(action))?.effect : undefined;
    const age = now - agentServerTimestampMs(event.timestamp ?? "");
    const away = !(age <= LIVE_COMMAND_MS);
    if (away && HELD_COMMANDS.has(command) && effect !== "read") {
      if (store.markActionHandled(bot.id, id)) {
        late(context, event).postResult(
          receipt({
            action_id: id,
            status: "rejected",
            reason: "studio_was_away",
            guidance: `The bot's page was not open when this ${command} call arrived, so nothing ran. Call describe, then decide whether it is still needed.`,
          }),
        );
        replayed.push(id);
      }
      continue;
    }
    await handleBotControlAction(
      event.action,
      late({ ...context, actionId: id, actionAt: event.timestamp }, event),
    );
    replayed.push(id);
  }
  return replayed;
}
