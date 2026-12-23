import { useCallback, useEffect } from "react";
import { useLocalStorage } from "@uidotdev/usehooks";

/**
 * `useLocalStorage` from @uidotdev/usehooks without its one unguarded write:
 * on first mount it saves the initial value inside an effect, and a full
 * browser storage (QuotaExceededError) then threw during render. The page's
 * error boundary replaced the whole Neo Test studio with "This page hit a
 * problem" (break-fix 2026-12-23, `testing-panel-width`).
 *
 * The initial value is returned while nothing is stored, and saved on mount
 * through the library's own setter, which catches a failed write (a full
 * storage then just keeps the default for this visit). Functional updates
 * see the initial value, not null, when nothing is stored yet.
 */
export function useSafeLocalStorage<T>(
  key: string,
  initialValue: T,
): [T, (next: T | ((current: T) => T)) => void] {
  const [stored, setStored] = useLocalStorage<T | undefined>(key, undefined);
  const missing = stored === undefined || stored === null;
  const value = missing ? initialValue : stored;
  useEffect(() => {
    if (missing) setStored(initialValue);
    // Only for the first value of each key, like the library.
  }, [key]);
  const setValue = useCallback(
    (next: T | ((current: T) => T)) => {
      setStored(
        typeof next === "function" ? (next as (current: T) => T)(value) : next,
      );
    },
    [setStored, value],
  );
  return [value, setValue];
}
