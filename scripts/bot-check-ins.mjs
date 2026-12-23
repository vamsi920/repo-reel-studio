/**
 * Neo Bots check-ins: wakes a bot on its own schedule so it looks at its
 * mission without being asked, with every browser tab closed.
 *
 * Runs on every GitHub event bridge tick (scripts/github-event-bridge.mjs),
 * so it ships wherever the automation guard does. The app writes what it
 * wants under the agent-server's `misc_settings.bot_check_ins`:
 *
 *   { [botId]: { conversation_id, every_minutes, budget_usd | null } }
 *
 * and this writes back what happened under `misc_settings.bot_check_in_notes`:
 *
 *   { [botId]: { at, outcome: "sent" | "over_budget" | "paused_no_reply" | "no_chat" } }
 *
 * A check-in is a plain user message into the bot's own conversation. It is
 * held back while the bot is working or waiting for the user, right after
 * someone talked to it, once its budget is spent, and after a week's worth of
 * check-ins nobody answered: a forgotten bot must not spend for ever.
 *
 * Dependency-free (node: builtins only); never throws out of tick().
 *
 * @spec NB-015 — Check-ins
 */

/** Same text as BOT_CHECK_IN_PREFIX in src/constants/bot-control.ts. */
export const CHECK_IN_PREFIX = "[neobot check-in] ";
/** Other messages the app sends for the user; they are not the user talking. */
const PLUMBING_PREFIX = "[neobot ";

export const MAX_UNANSWERED = 7;
export const QUIET_AFTER_ACTIVITY_MS = 20 * 60_000;
const MIN_MINUTES = 30;
/** Statuses in which the bot can take a new turn. */
const READY = new Set(["idle", "finished", "paused", "error", "stuck"]);

export const CHECK_IN_MESSAGE =
  `${CHECK_IN_PREFIX}Your scheduled look at your mission; nobody is waiting for this turn. ` +
  "Check the real state first (the repository, open pull requests, CI, the steps of your current job). " +
  "Then do the single most valuable next thing you may do without approval, and report in one or two lines: what you did, what you found, what needs the user. " +
  "If there is nothing to do, say so in one line and stop. " +
  "Neo may be closed right now: bot_control only answers while it is open, so work in the terminal and do not wait for a receipt.";

function messageText(event) {
  const content = event?.llm_message?.content;
  return Array.isArray(content)
    ? content.map((part) => part?.text ?? "").join("")
    : "";
}

/** Agent-server timestamps are UTC without a zone suffix. */
function ms(value) {
  if (!value) return 0;
  const zoned = /(Z|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value}Z`;
  const at = Date.parse(zoned);
  return Number.isFinite(at) ? at : 0;
}

/** When the person last wrote in this conversation (not the app for them). */
export function lastUserMessageAt(events) {
  let latest = 0;
  for (const event of events) {
    if (event?.kind !== "MessageEvent" || event.source !== "user") continue;
    if (messageText(event).startsWith(PLUMBING_PREFIX)) continue;
    latest = Math.max(latest, ms(event.timestamp));
  }
  return latest;
}

/** Same as in src/services/bot-budget.ts. */
const OVER_BUDGET_REPLY_SHARE = 0.1;

/** What a chat has cost, over every model it used; null when unreported. */
function costOf(conversation) {
  const usage = Object.values(conversation.stats?.usage_to_metrics ?? {});
  return usage.length
    ? usage.reduce((sum, m) => sum + (m?.accumulated_cost ?? 0), 0)
    : (conversation.metrics?.accumulated_cost ?? null);
}

/**
 * What to do for one bot now. Pure, so every rule is testable.
 * @returns {"wait" | "send" | "over_budget" | "paused_no_reply"}
 */
export function decideCheckIn({
  policy,
  memory,
  status,
  costUsd,
  lastUserAt,
  updatedAt,
  now,
}) {
  const everyMs = Math.max(MIN_MINUTES, Number(policy.every_minutes)) * 60_000;
  if (now - (memory.lastAt ?? memory.since) < everyMs) return "wait";
  if (!READY.has(status)) return "wait";
  if (now - updatedAt < QUIET_AFTER_ACTIVITY_MS) return "wait";
  if (
    typeof policy.budget_usd === "number" &&
    typeof costUsd === "number" &&
    costUsd >= policy.budget_usd
  )
    return "over_budget";
  const answered = lastUserAt > (memory.lastAt ?? 0);
  if (!answered && (memory.unanswered ?? 0) >= MAX_UNANSWERED)
    return "paused_no_reply";
  return "send";
}

/**
 * @param {{
 *   agentUrl: string,
 *   key: string,
 *   state: Record<string, any>,
 *   save: () => void,
 *   fetchImpl?: typeof fetch,
 *   log?: { log: (message: string) => void, error: (message: string) => void },
 *   now?: () => number,
 * }} options
 */
export function createBotCheckIns({
  agentUrl,
  key,
  state,
  save,
  fetchImpl = fetch,
  log = console,
  now = () => Date.now(),
}) {
  const memory = (state.botCheckIns ??= {});

  async function request(path, init = {}) {
    const res = await fetchImpl(`${agentUrl}${path}`, {
      ...init,
      headers: {
        "X-Session-API-Key": key,
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
    });
    if (!res.ok) {
      const error = new Error(
        `${init.method ?? "GET"} ${path.split("?")[0]} -> ${res.status}`,
      );
      Object.assign(error, { status: res.status });
      throw error;
    }
    const body = await res.text();
    return body ? JSON.parse(body) : null;
  }

  async function note(botId, outcome) {
    const entry = memory[botId];
    // One note per change of outcome; a "sent" is worth its new time.
    if (outcome !== "sent" && entry.outcome === outcome) return;
    entry.outcome = outcome;
    save();
    await request("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({
        misc_settings_diff: {
          bot_check_in_notes: {
            [botId]: { at: new Date(now()).toISOString(), outcome },
          },
        },
      }),
    });
  }

  /**
   * The app stops a bot that has spent its budget (src/services/bot-budget.ts,
   * same rule), but a check-in works while no tab is open to do it.
   */
  async function stopOverBudget(botId, policy, entry) {
    const budget = policy.budget_usd;
    if (typeof budget !== "number" || !entry.lastAt) return;
    const id = encodeURIComponent(policy.conversation_id);
    const conversation = await request(`/api/conversations/${id}`).catch(
      () => null,
    );
    const costUsd = conversation ? costOf(conversation) : null;
    const before = entry.stoppedAtUsd ?? 0;
    if (
      conversation?.execution_status !== "running" ||
      costUsd === null ||
      costUsd < budget ||
      (before > 0 && costUsd < before + budget * OVER_BUDGET_REPLY_SHARE)
    )
      return;
    await request(`/api/conversations/${id}/interrupt`, { method: "POST" });
    entry.stoppedAtUsd = costUsd;
    log.log(`[bot-check-ins] stopped ${botId}: its budget is spent`);
    await note(botId, "over_budget");
  }

  async function checkBot(botId, policy) {
    const fresh =
      !memory[botId] ||
      memory[botId].conversationId !== policy.conversation_id ||
      memory[botId].everyMinutes !== policy.every_minutes;
    if (fresh) {
      // The clock starts when the bot asks for check-ins, not in the past.
      memory[botId] = {
        conversationId: policy.conversation_id,
        everyMinutes: policy.every_minutes,
        since: now(),
        lastAt: null,
        unanswered: 0,
      };
      save();
      return;
    }
    const entry = memory[botId];
    await stopOverBudget(botId, policy, entry);
    const everyMs =
      Math.max(MIN_MINUTES, Number(policy.every_minutes)) * 60_000;
    if (now() - (entry.lastAt ?? entry.since) < everyMs) return;

    const id = encodeURIComponent(policy.conversation_id);
    let conversation;
    try {
      conversation = await request(`/api/conversations/${id}`);
    } catch (error) {
      if (error.status !== 404) throw error;
      await note(botId, "no_chat");
      return;
    }
    const page = await request(
      `/api/conversations/${id}/events/search?limit=100&sort_order=TIMESTAMP_DESC`,
    );
    const lastUserAt = lastUserMessageAt(page?.items ?? []);
    const decision = decideCheckIn({
      policy,
      memory: entry,
      status: conversation.execution_status,
      costUsd: costOf(conversation),
      lastUserAt,
      updatedAt: ms(conversation.updated_at),
      now: now(),
    });
    if (decision === "wait") return;
    if (decision !== "send") {
      await note(botId, decision);
      return;
    }
    // Recorded before sending: a crash in between skips one check-in, the
    // other order could send the same one over and over.
    entry.unanswered =
      lastUserAt > (entry.lastAt ?? 0) ? 1 : (entry.unanswered ?? 0) + 1;
    entry.lastAt = now();
    save();
    await request(`/api/conversations/${id}/events`, {
      method: "POST",
      body: JSON.stringify({
        role: "user",
        content: [{ type: "text", text: CHECK_IN_MESSAGE }],
        run: true,
      }),
    });
    log.log(`[bot-check-ins] woke ${botId}`);
    await note(botId, "sent");
  }

  async function tick() {
    let policies;
    try {
      const settings = await request("/api/settings");
      policies = settings?.misc_settings?.bot_check_ins ?? {};
    } catch (error) {
      log.error(`[bot-check-ins] ${error.message}`);
      return;
    }
    for (const [botId, policy] of Object.entries(policies)) {
      if (!policy?.conversation_id || !(Number(policy.every_minutes) > 0))
        continue;
      try {
        await checkBot(botId, policy);
      } catch (error) {
        log.error(`[bot-check-ins] ${botId}: ${error.message}`);
      }
    }
    for (const botId of Object.keys(memory)) {
      if (policies[botId]) continue;
      delete memory[botId];
      save();
    }
  }

  return { tick };
}
