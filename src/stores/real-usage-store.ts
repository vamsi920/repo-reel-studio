import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { RealUsageEvent } from "#/lib/real-usage/types";
import { safeLocalStorage } from "#/utils/safe-local-storage";

const STORAGE_KEY = "neo-real-usage-telemetry";

/** Bounded so a long-running tab cannot grow the persisted blob without limit. */
const MAX_EVENTS_PER_WORKSPACE = 500;

/**
 * The newest events never absorb an older one: their Realtime echo may still
 * arrive, and it replaces the event with the same id.
 */
const RECENT_EVENTS = 50;

interface RealUsageState {
  eventsByWorkspace: Record<string, RealUsageEvent[]>;
}

interface RealUsageActions {
  /**
   * Upsert by id, never a blind append -- this is what makes merging in a
   * Supabase Realtime echo of this tab's own write idempotent regardless of
   * arrival order (see `patchEventId` and the Realtime subscription hook).
   */
  recordUsageEvent: (event: RealUsageEvent) => void;
  /** Swaps a client-generated id for the id Supabase assigned on insert. */
  patchEventId: (workspaceId: string, oldId: string, newId: string) => void;
  /** Puts `events` in the place of one recorded event (none removes it). */
  replaceEvent: (
    workspaceId: string,
    eventId: string,
    events: RealUsageEvent[],
  ) => void;
  clearWorkspace: (workspaceId: string) => void;
}

type RealUsageStore = RealUsageState & RealUsageActions;

function monthOf(event: RealUsageEvent): string {
  const at = new Date(event.at);
  return `${at.getFullYear()}-${at.getMonth()}`;
}

function merge(older: RealUsageEvent, newer: RealUsageEvent): RealUsageEvent {
  const sum = (key: keyof RealUsageEvent["usage"]) =>
    older.usage[key] + newer.usage[key];
  return {
    ...newer,
    conversationId:
      older.conversationId === newer.conversationId
        ? newer.conversationId
        : null,
    model: older.model === newer.model ? newer.model : null,
    costUsd:
      older.costUsd === null || newer.costUsd === null
        ? null
        : older.costUsd + newer.costUsd,
    usage: {
      promptTokens: sum("promptTokens"),
      completionTokens: sum("completionTokens"),
      cacheReadTokens: sum("cacheReadTokens"),
      cacheWriteTokens: sum("cacheWriteTokens"),
    },
  };
}

/** The two oldest events sharing a bucket, or null when every one is alone. */
function findPair(
  events: RealUsageEvent[],
  bucketOf: (event: RealUsageEvent) => string,
): [number, number] | null {
  const firstInBucket = new Map<string, number>();
  for (let index = 0; index < events.length; index += 1) {
    const bucket = bucketOf(events[index]);
    const first = firstInBucket.get(bucket);
    if (first !== undefined) return [first, index];
    firstInBucket.set(bucket, index);
  }
  return null;
}

/**
 * Keeps the list bounded without losing spend: old events of one conversation
 * and month are added up, so "all time" never goes down. Events with and
 * without a known cost are never mixed.
 */
function foldOldest(events: RealUsageEvent[]): RealUsageEvent[] {
  const kept = [...events];
  while (kept.length > MAX_EVENTS_PER_WORKSPACE) {
    const old = kept.slice(0, -RECENT_EVENTS);
    const monthBucket = (event: RealUsageEvent) =>
      `${monthOf(event)}|${event.costUsd === null}`;
    const pair = findPair(
      old,
      (event) => `${event.conversationId}|${monthBucket(event)}`,
    ) ??
      findPair(old, monthBucket) ?? [0, 0];
    const [older, newer] = pair;
    if (older !== newer) kept[newer] = merge(kept[older], kept[newer]);
    kept.splice(older, 1);
  }
  return kept;
}

function upsertById(
  events: RealUsageEvent[],
  event: RealUsageEvent,
): RealUsageEvent[] {
  const withoutExisting = events.filter((existing) => existing.id !== event.id);
  return foldOldest([...withoutExisting, event]);
}

/**
 * Takes over what other tabs wrote before this one writes. The whole record is
 * one localStorage entry, so a tab that saved its own stale copy would erase
 * every event recorded elsewhere since it was opened.
 */
function readOtherTabs(): void {
  void useRealUsageStore.persist.rehydrate();
}

export const useRealUsageStore = create<RealUsageStore>()(
  persist(
    (set) => ({
      eventsByWorkspace: {},

      recordUsageEvent: (event) => {
        readOtherTabs();
        set((state) => {
          const existing = state.eventsByWorkspace[event.workspaceId] ?? [];
          return {
            eventsByWorkspace: {
              ...state.eventsByWorkspace,
              [event.workspaceId]: upsertById(existing, event),
            },
          };
        });
      },

      replaceEvent: (workspaceId, eventId, events) => {
        readOtherTabs();
        set((state) => {
          const others = (state.eventsByWorkspace[workspaceId] ?? []).filter(
            (event) => event.id !== eventId,
          );
          return {
            eventsByWorkspace: {
              ...state.eventsByWorkspace,
              [workspaceId]: events.reduce(upsertById, others),
            },
          };
        });
      },

      patchEventId: (workspaceId, oldId, newId) => {
        readOtherTabs();
        set((state) => {
          const existing = state.eventsByWorkspace[workspaceId];
          if (!existing) return state;
          const target = existing.find((event) => event.id === oldId);
          if (!target) return state;
          // The Realtime echo of this same write can arrive (and get
          // recorded under `newId` via `recordUsageEvent`) before this patch
          // runs -- arrival order between the two is not guaranteed. Without
          // dropping any existing `newId` entry here, a plain `.map()` rename
          // would leave two rows sharing the same id once both have landed,
          // double-counting the event in anything that sums the workspace's
          // events. Filtering out both ids before re-inserting the renamed
          // target makes this idempotent regardless of which arrives first.
          const withoutOldAndNew = existing.filter(
            (event) => event.id !== oldId && event.id !== newId,
          );
          return {
            eventsByWorkspace: {
              ...state.eventsByWorkspace,
              [workspaceId]: [...withoutOldAndNew, { ...target, id: newId }],
            },
          };
        });
      },

      clearWorkspace: (workspaceId) =>
        set((state) => {
          const events = { ...state.eventsByWorkspace };
          delete events[workspaceId];
          return { eventsByWorkspace: events };
        }),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => safeLocalStorage),
      partialize: (state): RealUsageState => ({
        eventsByWorkspace: state.eventsByWorkspace,
      }),
    },
  ),
);

export default useRealUsageStore;
