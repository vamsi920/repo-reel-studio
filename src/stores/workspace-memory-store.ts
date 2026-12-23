import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  addSample,
  savingsMonthKey,
  type SavingsSample,
  type SavingsTotals,
  type WorkspaceActivityEvent,
} from "#/lib/workspace-memory";
import { safeLocalStorage } from "#/utils/safe-local-storage";

const STORAGE_KEY = "neo-workspace-memory-telemetry";

/** Bounded so a long-running tab cannot grow the persisted blob without limit. */
const MAX_ACTIVITY = 100;
const MAX_SAMPLES_PER_WORKSPACE = 200;

interface WorkspaceMemoryState {
  activeWorkspaceId: string | null;
  /** Newest first. */
  activity: WorkspaceActivityEvent[];
  samplesByWorkspace: Record<string, SavingsSample[]>;
  /**
   * What samples dropped from `samplesByWorkspace` added up to, per month, so
   * the totals on the Usage page never go down. A sample moves here in the
   * same update that drops it and is therefore counted exactly once. Data
   * saved before this existed starts at nothing: what it had already dropped
   * is not known any more.
   */
  evictedSavingsByWorkspace: Record<string, Record<string, SavingsTotals>>;
  /** Last mirror attempt per workspace, so Memory Health can show the truth. */
  lastMirrorByWorkspace: Record<
    string,
    { at: string; flushed: number; error?: string }
  >;
}

interface WorkspaceMemoryActions {
  setActiveWorkspace: (workspaceId: string | null) => void;
  pushActivity: (event: WorkspaceActivityEvent) => void;
  recordSavings: (sample: SavingsSample) => void;
  recordMirrorResult: (
    workspaceId: string,
    result: { flushed: number; error?: string },
  ) => void;
  clearWorkspaceTelemetry: (workspaceId: string) => void;
}

type WorkspaceMemoryStore = WorkspaceMemoryState & WorkspaceMemoryActions;

/**
 * Takes over what other tabs wrote before this one writes. The whole record is
 * one localStorage entry, so a tab that saved its own stale copy would erase
 * every saving recorded elsewhere since it was opened.
 */
function readOtherTabs(): void {
  void useWorkspaceMemoryStore.persist.rehydrate();
}

/** Set once this tab has loaded; from then on its open workspace is its own. */
let loaded = false;

export const useWorkspaceMemoryStore = create<WorkspaceMemoryStore>()(
  persist(
    (set) => ({
      activeWorkspaceId: null,
      activity: [],
      samplesByWorkspace: {},
      evictedSavingsByWorkspace: {},
      lastMirrorByWorkspace: {},

      setActiveWorkspace: (workspaceId) => {
        readOtherTabs();
        set({ activeWorkspaceId: workspaceId });
      },

      pushActivity: (event) => {
        readOtherTabs();
        set((state) => ({
          activity: [event, ...state.activity].slice(0, MAX_ACTIVITY),
        }));
      },

      recordSavings: (sample) => {
        readOtherTabs();
        set((state) => {
          const { workspaceId } = sample;
          const all = [
            ...(state.samplesByWorkspace[workspaceId] ?? []),
            sample,
          ];
          const dropped = all.slice(0, -MAX_SAMPLES_PER_WORKSPACE);
          const months = { ...state.evictedSavingsByWorkspace[workspaceId] };
          dropped.forEach((old) => {
            const month = savingsMonthKey(new Date(old.at));
            months[month] = addSample(months[month], old);
          });
          return {
            samplesByWorkspace: {
              ...state.samplesByWorkspace,
              [workspaceId]: all.slice(-MAX_SAMPLES_PER_WORKSPACE),
            },
            ...(dropped.length > 0 && {
              evictedSavingsByWorkspace: {
                ...state.evictedSavingsByWorkspace,
                [workspaceId]: months,
              },
            }),
          };
        });
      },

      recordMirrorResult: (workspaceId, result) => {
        readOtherTabs();
        set((state) => ({
          lastMirrorByWorkspace: {
            ...state.lastMirrorByWorkspace,
            [workspaceId]: { at: new Date().toISOString(), ...result },
          },
        }));
      },

      clearWorkspaceTelemetry: (workspaceId) => {
        readOtherTabs();
        set((state) => {
          const samples = { ...state.samplesByWorkspace };
          const evicted = { ...state.evictedSavingsByWorkspace };
          const mirrors = { ...state.lastMirrorByWorkspace };
          delete samples[workspaceId];
          delete evicted[workspaceId];
          delete mirrors[workspaceId];
          return {
            samplesByWorkspace: samples,
            evictedSavingsByWorkspace: evicted,
            lastMirrorByWorkspace: mirrors,
            activity: state.activity.filter(
              (event) => event.workspaceId !== workspaceId,
            ),
          };
        });
      },
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => safeLocalStorage),
      merge: (persisted, current) => ({
        ...current,
        ...(persisted as Partial<WorkspaceMemoryState> | undefined),
        ...(loaded && { activeWorkspaceId: current.activeWorkspaceId }),
      }),
      partialize: (state): WorkspaceMemoryState => ({
        activeWorkspaceId: state.activeWorkspaceId,
        activity: state.activity,
        samplesByWorkspace: state.samplesByWorkspace,
        evictedSavingsByWorkspace: state.evictedSavingsByWorkspace,
        lastMirrorByWorkspace: state.lastMirrorByWorkspace,
      }),
    },
  ),
);

loaded = true;

export default useWorkspaceMemoryStore;
