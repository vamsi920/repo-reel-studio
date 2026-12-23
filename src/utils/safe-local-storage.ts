import type { StateStorage } from "zustand/middleware";

/**
 * localStorage for persisted zustand stores that never throws into `set()`.
 *
 * zustand's persist middleware writes synchronously inside every `set()`, so
 * a full browser storage (QuotaExceededError) or a blocked one made every
 * store action throw after the in-memory state had already changed. In a
 * studio that meant the client-tool call stopped half way: the change was
 * made, but the agent never got its receipt and the run stalled, and the
 * change was gone on the next reload without a word (break-fix, full
 * localStorage).
 *
 * Here a failed write is kept in memory, the tab carries on, and listeners
 * (the storage-full notice) are told. `retryFailedWrites` writes the kept
 * values again once the user has made room; any later successful write of a
 * key clears it.
 */

const failed = new Map<string, string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function write(name: string, value: string): boolean {
  const target = storage();
  if (!target) return false;
  try {
    target.setItem(name, value);
    return true;
  } catch {
    return false;
  }
}

export const safeLocalStorage: StateStorage = {
  getItem: (name) => {
    try {
      return storage()?.getItem(name) ?? null;
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    const wasFull = failed.size > 0;
    if (write(name, value)) failed.delete(name);
    else failed.set(name, value);
    if (wasFull !== failed.size > 0) notify();
  },
  removeItem: (name) => {
    const wasFull = failed.size > 0;
    failed.delete(name);
    try {
      storage()?.removeItem(name);
    } catch {
      // Nothing to remove from a blocked storage.
    }
    if (wasFull !== failed.size > 0) notify();
  },
};

/** True while at least one store's latest state could not be saved. */
export function isBrowserStorageFull(): boolean {
  return failed.size > 0;
}

export function subscribeBrowserStorageFull(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Writes every kept value again; true when all of them are saved now. */
export function retryFailedWrites(): boolean {
  for (const [name, value] of [...failed]) {
    if (write(name, value)) failed.delete(name);
  }
  notify();
  return failed.size === 0;
}

/** Test helper: forget kept values. */
export function resetSafeLocalStorageForTests(): void {
  failed.clear();
  notify();
}
