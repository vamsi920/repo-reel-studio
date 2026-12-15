import { create } from "zustand";

/** Shared with the always-loaded host, which must not import the menu itself. */
export const COMMAND_MENU_SEARCH_INPUT_ID = "command-menu-search";

interface CommandMenuState {
  isOpen: boolean;
  /** Search text. Kept here so typing can start before the menu has loaded. */
  query: string;
  open: () => void;
  close: () => void;
  toggle: () => void;
  setQuery: (query: string) => void;
}

export const useCommandMenuStore = create<CommandMenuState>((set) => ({
  isOpen: false,
  query: "",
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false, query: "" }),
  toggle: () => set((state) => ({ isOpen: !state.isOpen, query: "" })),
  setQuery: (query) => set({ query }),
}));
