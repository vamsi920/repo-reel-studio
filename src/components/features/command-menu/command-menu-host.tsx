import React from "react";
import {
  COMMAND_MENU_SEARCH_INPUT_ID,
  useCommandMenuStore,
} from "#/stores/command-menu-store";

const CommandMenu = React.lazy(() =>
  import("./command-menu").then((m) => ({ default: m.CommandMenu })),
);

const SHORTCUT_KEY = "k";

/**
 * The always-loaded part of the command menu: the Cmd/Ctrl+K shortcut and the
 * keystrokes typed before the lazily loaded menu has focused its search input.
 * Those used to land in whatever had focus, usually the chat composer.
 */
export function CommandMenuHost() {
  const isOpen = useCommandMenuStore((state) => state.isOpen);
  // True from opening until the search input has focus and takes over.
  const isCapturing = React.useRef(false);

  React.useEffect(() => {
    isCapturing.current = isOpen;
    const focused = document.activeElement;
    if (
      isOpen &&
      focused instanceof HTMLElement &&
      focused.id !== COMMAND_MENU_SEARCH_INPUT_ID
    ) {
      focused.blur();
    }
  }, [isOpen]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { open, close, query, setQuery } = useCommandMenuStore.getState();
      const { key } = event;

      if (event.metaKey || event.ctrlKey) {
        if (key.toLocaleLowerCase() === SHORTCUT_KEY) {
          event.preventDefault();
          open();
        }
        return;
      }

      if (!isCapturing.current) return;
      if (document.activeElement?.id === COMMAND_MENU_SEARCH_INPUT_ID) {
        isCapturing.current = false;
        return;
      }

      if (key === "Escape") close();
      else if (key === "Backspace") setQuery(query.slice(0, -1));
      else if (key.length === 1 && !event.altKey) setQuery(query + key);
      // Enter and Tab would act on the page behind the menu.
      else if (key !== "Enter" && key !== "Tab") return;
      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // Its own boundary: sharing one made the menu wait for the other overlays.
  return (
    <React.Suspense fallback={null}>
      <CommandMenu />
    </React.Suspense>
  );
}
