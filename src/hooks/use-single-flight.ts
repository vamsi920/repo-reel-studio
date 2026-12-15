import { useCallback, useRef } from "react";

/** A second click inside this window belongs to the same double click. */
const DOUBLE_CLICK_WINDOW_MS = 600;

/**
 * Runs an action at most once per double click. `mutation.isPending` cannot do
 * that: react-query publishes it on a later tick, so the second click still
 * sees an enabled button, and a fast answer re-enables it between the clicks.
 * The returned function ignores a call while the same `key` is running or was
 * started less than a double click ago.
 */
export function useSingleFlight() {
  const busyUntil = useRef(new Map<string, number>());

  return useCallback(async (key: string, action: () => Promise<void>) => {
    const startedAt = Date.now();
    if ((busyUntil.current.get(key) ?? 0) > startedAt) return;
    busyUntil.current.set(key, Infinity);
    try {
      await action();
    } finally {
      busyUntil.current.set(key, startedAt + DOUBLE_CLICK_WINDOW_MS);
    }
  }, []);
}
