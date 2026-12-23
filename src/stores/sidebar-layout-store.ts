import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { registerCloudSyncedStore } from "#/lib/data-platform/cloud-state-sync";
import { safeLocalStorage } from "#/utils/safe-local-storage";

/**
 * Which sections the sidebar shows, and in which order. The user's choice,
 * kept with their account.
 */

export const SIDEBAR_LAYOUT_STORAGE_KEY = "neodevex-sidebar-layout";

/** Every section, in the order a new user sees them. */
export const SIDEBAR_SECTIONS = [
  "bots",
  "customize",
  "automations",
  "security",
  "environment",
  "modernize",
  "synth",
  "testing",
  "agentops",
  "knowledge",
  "rag",
  "usage",
] as const;
export type SidebarSection = (typeof SIDEBAR_SECTIONS)[number];

interface SidebarLayoutState {
  /**
   * Comma-joined section ids. Strings on purpose: the cloud sync merges lists
   * by union, which would bring back every section the user hid.
   */
  order: string;
  hidden: string;
}

interface SidebarLayoutActions {
  move: (section: SidebarSection, toIndex: number) => void;
  setVisible: (section: SidebarSection, visible: boolean) => void;
  resetLayout: () => void;
}

function parse(list: string): SidebarSection[] {
  return list
    .split(",")
    .filter((id): id is SidebarSection =>
      SIDEBAR_SECTIONS.includes(id as SidebarSection),
    );
}

/**
 * The saved order with sections added to Neo since then put at their default
 * place, so a new module is never invisible to someone who customized once.
 */
export function orderedSections(order: string): SidebarSection[] {
  const saved = [...new Set(parse(order))];
  if (saved.length === 0) return [...SIDEBAR_SECTIONS];
  SIDEBAR_SECTIONS.forEach((section, index) => {
    if (!saved.includes(section)) saved.splice(index, 0, section);
  });
  return saved;
}

export function hiddenSections(hidden: string): Set<SidebarSection> {
  return new Set(parse(hidden));
}

export const useSidebarLayoutStore = create<
  SidebarLayoutState & SidebarLayoutActions
>()(
  persist(
    (set) => ({
      order: "",
      hidden: "",
      move: (section, toIndex) =>
        set((state) => {
          const next = orderedSections(state.order).filter(
            (id) => id !== section,
          );
          next.splice(Math.max(0, Math.min(next.length, toIndex)), 0, section);
          return { order: next.join(",") };
        }),
      setVisible: (section, visible) =>
        set((state) => {
          const next = hiddenSections(state.hidden);
          if (visible) next.delete(section);
          else next.add(section);
          return { hidden: [...next].join(",") };
        }),
      resetLayout: () => set({ order: "", hidden: "" }),
    }),
    {
      name: SIDEBAR_LAYOUT_STORAGE_KEY,
      storage: createJSONStorage(() => safeLocalStorage),
      partialize: ({ order, hidden }): SidebarLayoutState => ({
        order,
        hidden,
      }),
    },
  ),
);

registerCloudSyncedStore(SIDEBAR_LAYOUT_STORAGE_KEY, useSidebarLayoutStore);
