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
          rememberDone(actionId);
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
