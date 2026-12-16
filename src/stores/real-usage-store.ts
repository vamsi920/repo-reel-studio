import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { RealUsageEvent } from "#/lib/real-usage/types";

const STORAGE_KEY = "neo-real-usage-telemetry";

/** Bounded so a long-running tab cannot grow the persisted blob without limit. */
const MAX_EVENTS_PER_WORKSPACE = 500;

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

function upsertById(
  events: RealUsageEvent[],
  event: RealUsageEvent,
): RealUsageEvent[] {
  const withoutExisting = events.filter((existing) => existing.id !== event.id);
  return [...withoutExisting, event].slice(-MAX_EVENTS_PER_WORKSPACE);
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
      storage: createJSONStorage(() => localStorage),
      partialize: (state): RealUsageState => ({
        eventsByWorkspace: state.eventsByWorkspace,
      }),
    },
  ),
);

export default useRealUsageStore;
