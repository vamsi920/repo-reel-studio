import React from "react";

export interface MenuVerticalFit {
  openUpward: boolean;
  /** Tallest the menu may be and still end inside the window. */
  maxHeight: number;
}

/** Space kept between the menu and the window edge. */
const WINDOW_GUTTER = 8;
/** Menus never take more of the window than this, however much room there is. */
const MAX_WINDOW_SHARE = 0.6;

/**
 * Which way an absolutely positioned menu should open, and how tall it may
 * be, so that it always ends inside the window and its own scrolling reaches
 * every entry. It opens downwards unless there is too little room there and
 * more above. Null while closed; measured again when the window is resized.
 */
export function useMenuVerticalFit(
  triggerRef: React.RefObject<HTMLElement | null>,
  open: boolean,
): MenuVerticalFit | null {
  const [fit, setFit] = React.useState<MenuVerticalFit | null>(null);

  React.useLayoutEffect(() => {
    if (!open) {
      setFit(null);
      return undefined;
    }
    const measure = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const { top, bottom } = trigger.getBoundingClientRect();
      const above = top - WINDOW_GUTTER;
      const below = window.innerHeight - bottom - WINDOW_GUTTER;
      const tallest = window.innerHeight * MAX_WINDOW_SHARE;
      const openUpward = below < tallest && above > below;
      setFit({
        openUpward,
        maxHeight: Math.max(0, Math.min(tallest, openUpward ? above : below)),
      });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open, triggerRef]);

  return fit;
}
