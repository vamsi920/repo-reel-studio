/**
 * Studio cards (choice questions, approvals) are kept in zustand stores that
 * every tab of the browser holds its own copy of. The same card answered in
 * two tabs used to send the agent two answers, often contradicting each other
 * (break/fix 2026-12-22). Before a store records an answer it asks what the
 * saved copy says: another tab of this browser writes its answer there at
 * once, before any cross-tab sync event arrives.
 */

interface PersistedStudioState {
  state?: Record<string, Record<string, Record<string, unknown>> | undefined>;
}

/**
 * The card `cardId` in the list `list` ("questions", "approvals",
 * "decisions") of the record `ownerId` in `state[container]` ("projects",
 * "bots"), as saved under `storageKey`. Undefined when there is no saved
 * copy, it cannot be read, or it does not hold that card.
 */
export function persistedStudioCard<T extends { id: string }>(
  storageKey: string,
  ownerId: string,
  list: string,
  cardId: string,
  container = "projects",
): T | undefined {
  try {
    if (typeof localStorage === "undefined") return undefined;
    const raw = localStorage.getItem(storageKey);
    if (!raw) return undefined;
    const saved = JSON.parse(raw) as PersistedStudioState;
    const cards = saved?.state?.[container]?.[ownerId]?.[list];
    if (!Array.isArray(cards)) return undefined;
    return (cards as T[]).find((card) => card?.id === cardId);
  } catch {
    return undefined;
  }
}

/**
 * Reloads `store` whenever another tab of this browser writes `storageKey`.
 * Every tab of a studio also handles the agent's calls and saves its whole
 * copy: without this, a tab that had not seen another tab's answer saved the
 * card as open again on the agent's next call, and then answered it a second
 * time. Cloud sync reloads on the same event, but only when it is running.
 */
export function reloadOnOtherTabWrite(
  storageKey: string,
  store: { persist: { rehydrate: () => Promise<void> | void } },
): void {
  if (typeof window === "undefined") return;
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey && event.newValue) {
      void store.persist.rehydrate();
    }
  });
}
