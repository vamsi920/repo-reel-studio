import React from "react";
import { useLocation, useNavigationType } from "react-router";

/** How long Back waits for the page to grow tall enough to scroll again. */
const RESTORE_FOR_MS = 1500;

/**
 * Pages scroll inside `#root-outlet`, not the window, so the router's own
 * `<ScrollRestoration />` never sees them: a page opened from halfway down a
 * list used to start halfway down too. A new page starts at the top; Back
 * and Forward return to where that page was left.
 */
export function useOutletScroll() {
  const ref = React.useRef<HTMLDivElement>(null);
  const positions = React.useRef(new Map<string, number>());
  const { pathname, hash, key } = useLocation();
  const navigationType = useNavigationType();
  const currentKey = React.useRef(key);
  const firstPath = React.useRef<string | null>(pathname);

  React.useLayoutEffect(() => {
    currentKey.current = key;
  }, [key]);

  React.useLayoutEffect(() => {
    const element = ref.current;
    if (firstPath.current === pathname) return undefined;
    firstPath.current = null;
    // A link to a section scrolls itself.
    if (!element || hash) return undefined;

    const target =
      navigationType === "POP" ? (positions.current.get(key) ?? 0) : 0;
    element.scrollTop = target;
    if (target === 0) return undefined;

    // Data-driven pages are short until their content arrives.
    const startedAt = Date.now();
    let frame = 0;
    const retry = () => {
      if (Math.abs(element.scrollTop - target) <= 1) return;
      element.scrollTop = target;
      if (Date.now() - startedAt < RESTORE_FOR_MS) {
        frame = requestAnimationFrame(retry);
      }
    };
    const stop = () => cancelAnimationFrame(frame);
    frame = requestAnimationFrame(retry);
    element.addEventListener("wheel", stop, { passive: true, once: true });
    element.addEventListener("touchmove", stop, { passive: true, once: true });
    return () => {
      stop();
      element.removeEventListener("wheel", stop);
      element.removeEventListener("touchmove", stop);
    };
  }, [pathname]);

  const onScroll = React.useCallback((event: React.UIEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    positions.current.set(currentKey.current, event.currentTarget.scrollTop);
  }, []);

  return { ref, onScroll };
}
