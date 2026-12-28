import type { OpenHandsEvent } from "#/types/agent-server/core";

/** Live calls of this page that wait for the catch-up before them. */
const pendingLiveCalls = new Set<string>();

/** True while the live call `id` waits its turn in this page. */
export function isLiveCallPending(id: string): boolean {
  return pendingLiveCalls.has(id);
}

/**
 * Live path for a studio call (Neo Test, Synth, Bots): it is answered only
 * after every earlier call the page missed has been answered, in history
 * order.
 *
 * Calls the agent makes in the seconds before the page's socket opens reach
 * the page only through the loaded history, which the socket never
 * dispatches; the page's catch-up handles them about 1.5 s later. A call that
 * then arrived on the socket ran first: a live `set_plan` was refused with
 * `stack_required` because the `record_stack` before it had not been applied
 * yet, and the `run` after it with `no_plan` (seen on the local stack,
 * 2026-12-27). Neo ME had the same hole (BF-399) and fixed it the same way.
 *
 * `replay` must be the studio's own catch-up, which runs each call at most
 * once per tab, so running it here and from the page's timer is safe. While
 * a live call waits for it, the page's own catch-up must leave that call
 * alone (`isLiveCallPending`): it answered a waiting `run` with
 * "studio_was_away" and the run never started.
 */
export async function dispatchAfterMissedCalls(
  event: OpenHandsEvent,
  history: readonly OpenHandsEvent[],
  replay: (earlier: readonly OpenHandsEvent[]) => Promise<unknown>,
  live: () => Promise<void>,
): Promise<void> {
  const id = String(event.id);
  pendingLiveCalls.add(id);
  try {
    await answerInOrder(id, history, replay, live);
  } finally {
    pendingLiveCalls.delete(id);
  }
}

async function answerInOrder(
  id: string,
  history: readonly OpenHandsEvent[],
  replay: (earlier: readonly OpenHandsEvent[]) => Promise<unknown>,
  live: () => Promise<void>,
): Promise<void> {
  const at = history.findIndex((e) => String(e.id) === id);
  const earlier = (at >= 0 ? history.slice(0, at) : history).filter(
    (e) => String(e.id) !== id,
  );
  // A failing catch-up must not cost the live call its receipt.
  await replay(earlier).catch(() => undefined);
  await live();
}
