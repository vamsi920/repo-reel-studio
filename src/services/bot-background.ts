import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import EventService from "#/api/event-service/event-service.api";
import BotCheckInService, {
  type BotCheckInPolicy,
} from "#/api/bot-check-in-service";
import { CHECK_IN_MINUTES } from "#/lib/bots/model";
import {
  openDecisions,
  useBotsStore,
  type BotRecord,
} from "#/stores/bots-store";
import { useBotsLiveStore } from "#/stores/bots-live-store";
import { isBotControlActionEvent } from "#/types/agent-server/type-guards";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { agentServerTimestampMs } from "#/utils/agent-server-timestamp";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import { stopWhenOverBudget } from "./bot-budget";
import {
  BOT_CONTINUE_MESSAGE,
  LIVE_COMMAND_MS,
  createBotResultPoster,
  handleBotControlAction,
  refreshTeammates,
  replayMissedBotCommands,
  unansweredReceiptId,
} from "./bot-control";

/**
 * Keeps every bot working while the app is open on some other page.
 *
 * A bot's commands run in the browser, and only its own page listened for
 * them: leaving that page froze the bot at its next `bot_control` call. This
 * reads the other bots' conversations over REST and answers the same way the
 * page would.
 *
 * @spec NB-016 — Background work
 */

const EVENT_PAGE = 50;

/** One tab at a time drives a bot: its page, else one background runner. */
export function botLockName(botId: string): string {
  return `neo-bot-${botId}`;
}

async function withBotLock(
  botId: string,
  work: () => Promise<unknown>,
  heldElsewhere: () => Promise<unknown>,
) {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return work();
  return locks.request(botLockName(botId), { ifAvailable: true }, (lock) =>
    lock ? work() : heldElsewhere(),
  );
}

const lastSeen = new Map<string, string>();
const nudged = new Set<string>();

async function answerCommands(
  bot: BotRecord,
  conversationId: string,
  events: OpenHandsEvent[],
  costUsd: number | null,
  now: number,
) {
  const postResult = createBotResultPoster(conversationId);
  const context = {
    postResult,
    conversationId,
    costUsd: () => costUsd,
    // The tending clock, not the wall clock: freshness must match `age` below.
    now: () => now,
  };
  const handled = new Set(bot.handledActionIds);
  const waiting = events.filter(
    (event) => isBotControlActionEvent(event) && !handled.has(String(event.id)),
  );
  for (const event of waiting) {
    if (!isBotControlActionEvent(event)) continue;
    const age = now - agentServerTimestampMs(event.timestamp ?? "");
    if (age > LIVE_COMMAND_MS) {
      await replayMissedBotCommands([event], context);
    } else {
      await handleBotControlAction(event.action, {
        ...context,
        actionId: String(event.id),
      });
    }
  }
  return waiting.length;
}

/** Reads a bot's status and spend from the runtime into the live store. */
export async function readBotLive(botId: string, conversationId: string) {
  const info = await AgentServerConversationService.getRuntimeConversation(
    conversationId,
    null,
    null,
  );
  const status = String(info.status);
  // One entry per model the chat has used, so a switch keeps earlier spend.
  const usage = Object.values(info.stats?.usage_to_metrics ?? {});
  const costUsd = usage.length
    ? usage.reduce((sum, m) => sum + (m?.accumulated_cost ?? 0), 0)
    : (info.metrics?.accumulated_cost ?? null);
  useBotsLiveStore.getState().setLive(botId, { status, costUsd });
  return { status, costUsd, version: `${status}:${info.updated_at}` };
}

/** One look at one bot. Exported for tests; the hook calls `runBots`. */
export async function tendBot(
  botId: string,
  now: number = Date.now(),
): Promise<void> {
  const bot = useBotsStore.getState().bots[botId];
  const conversationId = bot?.conversationId;
  if (!bot || !conversationId) return;
  const { status, costUsd, version } = await readBotLive(botId, conversationId);
  if (bot.teammates.some((m) => ["starting", "working"].includes(m.status)))
    await refreshTeammates(botId, createBotResultPoster(conversationId));

  await stopWhenOverBudget(botId, conversationId, status, costUsd);

  if (status !== ExecutionStatus.RUNNING && lastSeen.get(botId) === version)
    return;

  const page = await EventService.searchEvents(conversationId, null, null, {
    limit: EVENT_PAGE,
    sortOrder: "TIMESTAMP_DESC",
  });
  const events = (Array.isArray(page.items) ? page.items : [])
    .slice()
    .reverse();
  const answered = await answerCommands(
    bot,
    conversationId,
    events,
    costUsd,
    now,
  );
  lastSeen.set(botId, version);
  if (answered > 0) return;
  if (status !== ExecutionStatus.FINISHED && status !== ExecutionStatus.IDLE)
    return;
  // A receipt that landed while the bot was ending its turn starts no run.
  const current = useBotsStore.getState().bots[botId] ?? bot;
  const receiptId = unansweredReceiptId(
    events,
    now,
    openDecisions(current).length > 0,
  );
  if (!receiptId || nudged.has(receiptId)) return;
  nudged.add(receiptId);
  await AgentServerConversationService.sendMessage(conversationId, {
    role: "user",
    content: [{ type: "text", text: BOT_CONTINUE_MESSAGE }],
  });
}

/** Tends every started bot except the one whose chat is on screen. */
export async function runBots(openConversationId: string | null) {
  const bots = Object.values(useBotsStore.getState().bots).filter(
    (bot) => bot.conversationId && bot.conversationId !== openConversationId,
  );
  for (const bot of bots) {
    // One unreachable conversation must not stop the others.
    await withBotLock(
      bot.id,
      () => tendBot(bot.id),
      // Another tab answers this bot. This one still shows how it is doing,
      // or it would read "Checking…" for as long as that tab stays open.
      () => readBotLive(bot.id, bot.conversationId!),
    ).catch(() => undefined);
  }
}

/* ── Check-ins ─────────────────────────────────────────────────────────── */

const PUSHED_KEY_PREFIX = "neodevex-bot-check-ins:";

export function checkInPolicies(
  bots: readonly BotRecord[],
): Record<string, BotCheckInPolicy> {
  return Object.fromEntries(
    bots
      .filter((bot) => bot.conversationId && bot.checkIn !== "off")
      .map((bot) => [
        bot.id,
        {
          conversation_id: bot.conversationId!,
          every_minutes: CHECK_IN_MINUTES[bot.checkIn],
          budget_usd: bot.budgetUsd,
        },
      ]),
  );
}

function readPushed(key: string): Record<string, BotCheckInPolicy> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}");
  } catch {
    return {};
  }
}

/**
 * Tells the sidecar what changed since this browser last told it. Only this
 * browser's own bots are ever touched: the settings block is shared by
 * everyone on the same agent-server.
 */
export async function syncCheckIns(backendId: string): Promise<void> {
  const key = PUSHED_KEY_PREFIX + backendId;
  const before = readPushed(key);
  const wanted = checkInPolicies(Object.values(useBotsStore.getState().bots));
  const changes: Record<string, BotCheckInPolicy | null> = {};
  for (const id of new Set([...Object.keys(before), ...Object.keys(wanted)])) {
    const next = wanted[id] ?? null;
    if (JSON.stringify(before[id] ?? null) !== JSON.stringify(next))
      changes[id] = next;
  }
  if (Object.keys(changes).length === 0) return;
  await BotCheckInService.save(changes);
  localStorage.setItem(key, JSON.stringify(wanted));
}
