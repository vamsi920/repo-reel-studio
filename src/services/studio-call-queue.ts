/**
 * One studio call at a time per conversation, in arrival order.
 *
 * The agent fires its studio calls without waiting for receipts (a client
 * tool is answered "dispatched" at once), and a model can also send several
 * calls in one reply. Some calls are slow: Neo ME's verify reads replay
 * reports through the runtime, Synth's import_schema reads the schema file
 * and generate writes the dataset. Answered side by side, a quick call was
 * judged against state a slower earlier call had not written yet: Neo ME
 * refused "complete" while "verify done" was still reading, and Synth
 * refused `generate` as `model_invalid` because the `import_schema` before it
 * was still reading schema.sql (seen on the local stack, 2026-12-27).
 */

const queues = new Map<string, Promise<void>>();

/** A call never waits longer than this for the one before it. */
export const QUEUE_WAIT_MAX_MS = 120_000;

export function queueStudioCall(
  conversationId: string | undefined,
  work: () => Promise<void>,
): Promise<void> {
  const key = conversationId ?? "";
  const previous = queues.get(key) ?? Promise.resolve();
  // A call stuck in the runtime must not hold every later call for good.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = Promise.race([
    previous.catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, QUEUE_WAIT_MAX_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  const next = waited.then(work);
  queues.set(key, next);
  const settled = () => {
    if (queues.get(key) === next) queues.delete(key);
  };
  next.then(settled, settled);
  return next;
}
