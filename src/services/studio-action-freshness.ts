import { agentServerTimestampMs } from "#/utils/agent-server-timestamp";

/**
 * Guards shared by the studio client-tool dispatchers (Synth, Test, Neo ME,
 * Bots) against historic ActionEvents. A socket that falls back to
 * `resend_mode='all'` re-sends a conversation's whole history; every old
 * `*_control` call in it reaches the dispatcher again. Anything the
 * dispatcher answers becomes a user message that wakes the agent, so an
 * old call must never be answered by a path that has no persistent
 * "handled" record (no project, unknown command), and must never be routed
 * to whichever project happens to be active in this browser (BF-273).
 */

/** The active-project fallback only covers a first call racing the store write. */
export const ACTIVE_FALLBACK_MAX_AGE_MS = 60_000;
/** Older calls with no project are history: they are not answered. */
export const NO_PROJECT_REPLY_MAX_AGE_MS = 10 * 60_000;
/**
 * How far back a studio catch-up still applies a call that no receipt ever
 * answered, once NO_PROJECT_REPLY_MAX_AGE_MS has passed (BF-560: a tab
 * frozen in the background, a laptop shut over a weekend). Its receipt is
 * recorded without starting the agent.
 */
export const LATE_REPLAY_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

/**
 * "fresh" (answer normally), "late" (apply, record the receipt without
 * starting the agent) or "history" (never touch) for a call no receipt has
 * answered. Late needs a history whose receipts name their calls, so an
 * unanswered call is known to be really unanswered.
 */
export function unansweredCallAge(
  actionAt: string | undefined,
  now: number,
  receiptsNameCalls: boolean,
): "fresh" | "late" | "history" {
  if (isFreshAction(actionAt, now, NO_PROJECT_REPLY_MAX_AGE_MS)) return "fresh";
  if (receiptsNameCalls && isFreshAction(actionAt, now, LATE_REPLAY_MAX_AGE_MS))
    return "late";
  return "history";
}

const MAX_SEEN_PER_CONVERSATION = 500;
const seenByConversation = new Map<string, Set<string>>();

/** Age of the action in ms, or null when its time is unknown or unreadable. */
export function actionAgeMs(
  actionAt: string | undefined,
  now: number,
): number | null {
  if (!actionAt) return null;
  const at = agentServerTimestampMs(actionAt);
  return Number.isFinite(at) ? now - at : null;
}

/** True when the action is no older than `maxAgeMs`; unknown time counts as fresh. */
export function isFreshAction(
  actionAt: string | undefined,
  now: number,
  maxAgeMs: number,
): boolean {
  const age = actionAgeMs(actionAt, now);
  return age === null || age <= maxAgeMs;
}

/**
 * Records an action id for this tab. Returns false when it was already
 * recorded, so a reply that has no persistent dedupe is posted at most once.
 * Without an action id there is nothing to dedupe on: returns true.
 */
export function markActionSeen(
  conversationId: string | undefined,
  actionId: string | undefined,
): boolean {
  if (!conversationId || !actionId) return true;
  let seen = seenByConversation.get(conversationId);
  if (!seen) {
    seen = new Set();
    seenByConversation.set(conversationId, seen);
  }
  if (seen.has(actionId)) return false;
  seen.add(actionId);
  if (seen.size > MAX_SEEN_PER_CONVERSATION) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  return true;
}

/**
 * Whether a reply that has no project behind it may be posted: only for a
 * recent action, and only once per action id.
 */
export function mayAnswerWithoutProject(context: {
  conversationId?: string;
  actionId?: string;
  actionAt?: string;
  now?: () => number;
}): boolean {
  const now = (context.now ?? Date.now)();
  if (!isFreshAction(context.actionAt, now, NO_PROJECT_REPLY_MAX_AGE_MS))
    return false;
  return markActionSeen(context.conversationId, context.actionId);
}
