/**
 * Stops the agent of an automation run that is over.
 *
 * On a local backend openhands-automation keeps the books and the
 * agent-server does the work. Cancelling a run (by hand, or by
 * automation-guard.mjs because its budget is spent), deleting its automation
 * and a run timeout only changed the books: the app said "Cancelled" while
 * the agent went on working, and spending, until it was done.
 *
 * Every tick reads the conversations that are working right now and interrupts
 * those whose run is cancelled, timed out or gone with its automation. That
 * also catches a run cancelled while it was still being set up: its
 * conversation starts afterwards. A chat somebody wrote in themselves is
 * theirs, whatever became of the run.
 */
const PAGE = 100;
const MAX_PAGES = 10;
/** The run a conversation works for is among its automation's newest. */
const RUNS_READ = 100;

const RUN_TAG = "automationrunid";
const AUTOMATION_TAG = "automationid";

/**
 * The conversations of automation runs that are working right now, by run id.
 * A run only learns its `conversation_id` when it ends, so for a live one this
 * is the only way to its conversation.
 * @param {(url: string) => Promise<any>} getJson
 * @param {string} agentUrl
 * @returns {Promise<Map<string, any>>}
 */
export async function readWorkingRunConversations(getJson, agentUrl) {
  const byRun = new Map();
  let pageId = "";
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await getJson(
      `${agentUrl}/api/conversations/search?limit=${PAGE}&status=running${pageId ? `&page_id=${encodeURIComponent(pageId)}` : ""}`,
    );
    for (const conversation of result?.items ?? []) {
      const runId = conversation?.tags?.[RUN_TAG];
      if (runId) byRun.set(runId, conversation);
    }
    pageId = result?.next_page_id;
    if (!pageId) break;
  }
  return byRun;
}

/** @param {{ status?: string, error_detail?: string | null } | undefined} run */
export function isOver(run) {
  if (!run) return false;
  return (
    run.status === "CANCELLED" ||
    // The service's own words for a run past its time limit. Other failures
    // end the conversation, or are being resumed by automation-run-recovery.
    (run.status === "FAILED" && /^timed out/i.test(run.error_detail ?? ""))
  );
}

/**
 * @param {{
 *   automationUrl: string,
 *   agentUrl: string,
 *   key: string,
 *   state?: Record<string, any>,
 *   fetchImpl?: typeof fetch,
 *   log?: { log: (message: string) => void, error: (message: string) => void },
 * }} options
 */
export function createRunStopper({
  automationUrl,
  agentUrl,
  key,
  state = {},
  fetchImpl = fetch,
  log = console,
}) {
  const headers = { "X-Session-API-Key": key };

  async function get(url) {
    const res = await fetchImpl(url, { headers });
    if (!res.ok) {
      const error = new Error(`GET ${url.split("?")[0]} -> ${res.status}`);
      throw Object.assign(error, { status: res.status });
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  /** Whether the run this conversation works for has ended without it. */
  async function runIsOver(automationId, runId) {
    if (state.resumedRuns?.[runId]) return false;
    try {
      const page = await get(
        `${automationUrl}/api/automation/v1/${automationId}/runs?limit=${RUNS_READ}`,
      );
      return isOver(page?.runs?.find((run) => run.id === runId));
    } catch (error) {
      if (error.status === 404) return true; // the automation was deleted
      throw error;
    }
  }

  /** A second user message: somebody carried on in the chat of the run. */
  async function takenOver(conversationId) {
    const page = await get(
      `${agentUrl}/api/conversations/${conversationId}/events/search?limit=2&source=user&kind=MessageEvent`,
    );
    const messages = (page?.items ?? []).filter(
      (event) => event.kind === "MessageEvent" && event.source === "user",
    );
    return messages.length > 1;
  }

  async function tick() {
    try {
      const working = await readWorkingRunConversations(get, agentUrl);
      for (const [runId, conversation] of working) {
        try {
          const automationId = conversation.tags[AUTOMATION_TAG];
          if (!automationId || !(await runIsOver(automationId, runId)))
            continue;
          if (await takenOver(conversation.id)) continue;
          const res = await fetchImpl(
            `${agentUrl}/api/conversations/${conversation.id}/interrupt`,
            { method: "POST", headers },
          );
          log.log(
            `[run-stopper] run ${runId.slice(0, 8)} is over; stopped its conversation ${conversation.id.slice(0, 8)} -> ${res.status}`,
          );
        } catch (error) {
          log.error(`[run-stopper] ${runId}: ${error.message}`);
        }
      }
    } catch (error) {
      log.error(`[run-stopper] ${error.message}`);
    }
  }

  return { tick };
}
