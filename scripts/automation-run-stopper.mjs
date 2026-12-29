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
 *
 * Before its conversation exists, a run is a setup command on the
 * agent-server (it unpacks /tmp/automation-<run id>.tar.gz, installs the
 * SDK, then starts the agent). Cancelling the run left that command going, so a run cancelled
 * during setup still started its agent seconds later; a short job finished
 * between two ticks, unseen. Every tick therefore also stops the setup
 * command of each run that is over, once.
 */
import { readAutomations } from "./automation-guard-policy.mjs";

const PAGE = 100;
const MAX_PAGES = 10;
/** The run a conversation works for is among its automation's newest. */
const RUNS_READ = 100;

/** Runs read per automation when looking for setup commands to stop. */
const RUNS_CHECKED = 20;
/** A run that ended longer ago than this has no setup command left. */
const STOP_WINDOW_MS = 60 * 60 * 1000;
/** How long after a run ended its setup command may still appear. */
const SETUP_GRACE_MS = 2 * 60 * 1000;
/** Keeps the one shell command per tick short. */
const MAX_STOPS_PER_TICK = 50;
/** Run ids go into a shell command: only plain UUIDs do. */
const RUN_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
 *   now?: () => number,
 * }} options
 */
export function createRunStopper({
  automationUrl,
  agentUrl,
  key,
  state = {},
  fetchImpl = fetch,
  log = console,
  now = () => Date.now(),
}) {
  const headers = { "X-Session-API-Key": key };
  /** Runs whose setup was dealt with: run id -> when the run ended. */
  const stoppedSetups = new Map();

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

  /**
   * Stops the setup commands of these runs: the process groups the
   * agent-server started for them, found by each run's tarball path in the
   * command line. Agent-server 1.42.1 has no endpoint to stop a command, so
   * this goes through its shell, in one command per tick, using only `ps`
   * (the image has no pgrep or awk). Each path is assembled from variables so
   * this command's own line never contains it. The image's /bin/sh is dash:
   * its kill refuses `kill -TERM -- -<pgid>` (bash accepts it), so the group
   * is signalled with the POSIX form `kill -s TERM -- -<pgid>`, which both
   * shells accept.
   * @param {string[]} runIds plain UUIDs
   * @returns {Promise<Set<string>>} the runs whose setup was stopped
   */
  async function stopSetupsOf(runIds) {
    const command = [
      `a=/tmp/automation-; list=$(ps -A -o pid= -o pgid= -o args=)`,
      `for r in ${runIds.join(" ")}; do t="$a$r.tar.gz"`,
      `printf '%s\n' "$list" | while read -r pid pgid args; do`,
      `case "$args" in *"$t"*) if [ "$pid" = "$pgid" ]; then kill -s TERM -- "-$pgid" 2>/dev/null && echo "stopped $r"; fi;; esac`,
      `done; done; true`,
    ].join("\n");
    const res = await fetchImpl(`${agentUrl}/api/bash/execute_bash_command`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ command, timeout: 20 }),
    });
    if (!res.ok) throw new Error(`stopping setup commands -> ${res.status}`);
    const output = JSON.parse((await res.text()) || "{}");
    return new Set(
      [...String(output?.stdout ?? "").matchAll(/^stopped (\S+)$/gm)].map(
        (match) => match[1],
      ),
    );
  }

  /** Stops the setup command of every run that ended recently, once. */
  async function stopSetupCommands() {
    for (const [id, endedAt] of stoppedSetups) {
      if (now() - endedAt > STOP_WINDOW_MS) stoppedSetups.delete(id);
    }
    /** @type {Map<string, number>} run id -> when it ended */
    const over = new Map();
    for (const automation of await readAutomations(get, automationUrl)) {
      try {
        const page = await get(
          `${automationUrl}/api/automation/v1/${automation.id}/runs?limit=${RUNS_CHECKED}`,
        );
        for (const run of page?.runs ?? []) {
          const endedAt = Date.parse(run.completed_at ?? "");
          if (!RUN_ID.test(run.id ?? "") || stoppedSetups.has(run.id)) continue;
          if (!isOver(run) || state.resumedRuns?.[run.id]) continue;
          if (!endedAt || now() - endedAt > STOP_WINDOW_MS) continue;
          if (over.size < MAX_STOPS_PER_TICK) over.set(run.id, endedAt);
        }
      } catch (error) {
        log.error(`[run-stopper] ${automation.id}: ${error.message}`);
      }
    }
    if (over.size === 0) return;
    const stopped = await stopSetupsOf([...over.keys()]);
    for (const [runId, endedAt] of over) {
      if (stopped.has(runId))
        log.log(
          `[run-stopper] run ${runId.slice(0, 8)} is over; stopped its setup command`,
        );
      // Setup may start its command just after the cancel: keep looking for
      // a little while unless something was stopped.
      if (stopped.has(runId) || now() - endedAt > SETUP_GRACE_MS)
        stoppedSetups.set(runId, endedAt);
    }
  }

  async function tick() {
    try {
      await stopSetupCommands();
    } catch (error) {
      log.error(`[run-stopper] ${error.message}`);
    }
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
