/**
 * One tab answers a studio call.
 *
 * The agent's studio calls (`test_control`, `synth_control`,
 * `modernization_control`, `bot_control`) reach every tab that has the
 * conversation open, at the same moment. Each tab used to run them: two tabs
 * started two test runs and two proofs over the same files (one saved the
 * other's mutant as "the original" and left the user's code changed), a bot
 * started two teammates, and the agent read every receipt twice.
 *
 * The first tab takes a lock named after the call, the others leave it alone.
 * A tab that is closed in the middle lets go of the lock by itself, and the
 * catch-up of the next page to open decides what becomes of the call.
 */

import { isPageLeaving } from "#/utils/page-leaving";

const DONE_KEY = "neodevex-studio-calls-done";
const MAX_DONE = 300;
/**
 * How long the lock outlives the work. Another tab's socket can deliver the
 * call a little later, and it may not see yet what this tab saved.
 */
const LINGER_MS = 2_000;

function doneCalls(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.map(String) : [];
  } catch {
    return [];
  }
}

function rememberDone(actionId: string): void {
  try {
    localStorage.setItem(
      DONE_KEY,
      JSON.stringify([...doneCalls(), actionId].slice(-MAX_DONE)),
    );
  } catch {
    // Storage full or blocked: the lock still covers the usual case.
  }
}

/** True once a tab of this browser has finished the call `actionId`. */
export function hasStudioCallRun(actionId: string): boolean {
  return doneCalls().includes(actionId);
}

/**
 * Runs `work` unless another tab of this browser is running, or has run, the
 * call `actionId`. Resolves when the work is done; the lock lingers a little.
 */
export async function claimStudioCall(
  actionId: string | undefined,
  work: () => Promise<void>,
): Promise<void> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!actionId || !locks) {
    await work();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    void locks
      .request(
        `neo-studio-call-${actionId}`,
        { ifAvailable: true },
        async (lock) => {
          if (!lock || doneCalls().includes(actionId)) {
            resolve();
            return;
          }
          try {
            await work();
          } catch (error) {
            reject(error);
            return;
          }
          // A page that is closing may have stopped half way and handed the
          // call to the next page: it must not mark it done (BF-622).
          if (!isPageLeaving()) rememberDone(actionId);
          resolve();
          await new Promise((done) => {
            setTimeout(done, LINGER_MS);
          });
        },
      )
      .catch(reject);
  });
}

/**
 * Sends a studio's own "keep going" message from one tab only. Every open tab
 * sees the agent stop at the same event, so that event names the message.
 */
export async function nudgeOnce(
  lastEventId: string | undefined,
  send: () => Promise<unknown>,
): Promise<void> {
  await claimStudioCall(lastEventId && `nudge-${lastEventId}`, async () => {
    await send();
  }).catch(() => {});
}

const GO_KEY = "neodevex-studio-go-presses";
/**
 * A press another tab made on the same conversation this recently is the
 * same press. Seconds, so a person who pauses and resumes again later is
 * never held back; Pause also clears it at once.
 */
export const GO_SAME_PRESS_MS = 10_000;
/** This tab, as other tabs see it in the shared record. */
const THIS_TAB = Math.random().toString(36).slice(2);

type Press = { tab: string; at: number };

function readPresses(now: number): Record<string, Press> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(GO_KEY) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    return Object.fromEntries(
      Object.entries(saved as Record<string, Press>).filter(
        ([, p]) =>
          p && typeof p.at === "number" && now - p.at < GO_SAME_PRESS_MS,
      ),
    );
  } catch {
    return {};
  }
}

function writePresses(presses: Record<string, Press>): void {
  try {
    localStorage.setItem(GO_KEY, JSON.stringify(presses));
  } catch {
    // Storage full or blocked: tabs may each act, as before.
  }
}

/**
 * Runs a button press that sets the agent going (Start, Resume, Continue)
 * from one tab only (BF-521). Two tabs on the same project show the same
 * button; pressed in both, each tab used to send its message, so the agent
 * got "resume" twice. The second tab waits for the first to finish and then
 * leaves it. Resolves true in the tab that acted; an error reaches the
 * caller and records nothing, so the press can be retried.
 */
export async function goOnce(
  conversationId: string | null | undefined,
  work: () => Promise<void>,
  tab: string = THIS_TAB,
): Promise<boolean> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!conversationId || !locks) {
    await work();
    return true;
  }
  return locks.request(`neo-studio-go-${conversationId}`, async () => {
    const earlier = readPresses(Date.now())[conversationId];
    if (earlier && earlier.tab !== tab) return false;
    await work();
    const now = Date.now();
    writePresses({ ...readPresses(now), [conversationId]: { tab, at: now } });
    return true;
  });
}

/** A Pause makes the next Resume a new press, from whichever tab. */
export function forgetGoPress(conversationId: string | null | undefined): void {
  if (!conversationId) return;
  const presses = readPresses(Date.now());
  if (!(conversationId in presses)) return;
  delete presses[conversationId];
  writePresses(presses);
}
