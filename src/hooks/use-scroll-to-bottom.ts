import { RefObject, useState, useCallback, useEffect, useRef } from "react";

export function useScrollToBottom(scrollRef: RefObject<HTMLDivElement | null>) {
  // Track whether the user is currently near the bottom of the scroll area.
  // Used by consumers to decide whether to scroll when new UI elements appear.
  // NOT used for automatic content-following.
  const [autoscroll, setAutoscroll] = useState(true);

  // Track whether the user is currently at the bottom of the scroll area
  const [hitBottom, setHitBottom] = useState(true);

  // Store previous scroll position to detect scroll direction
  const prevScrollTopRef = useRef<number>(0);

  // Check if the scroll position is at the bottom
  const isAtBottom = useCallback((element: HTMLElement): boolean => {
    // Use a fixed 20px buffer
    const bottomThreshold = 20;
    const bottomPosition = element.scrollTop + element.clientHeight;
    return bottomPosition >= element.scrollHeight - bottomThreshold;
  }, []);

  // Handle scroll events
  const onChatBodyScroll = useCallback(
    (e: HTMLElement) => {
      const isCurrentlyAtBottom = isAtBottom(e);
      setHitBottom(isCurrentlyAtBottom);

      // Get current scroll position
      const currentScrollTop = e.scrollTop;

      // Detect scroll direction
      const isScrollingUp = currentScrollTop < prevScrollTopRef.current;

      // Update previous scroll position for next comparison
      prevScrollTopRef.current = currentScrollTop;

      // Turn off autoscroll only when scrolling up
      if (isScrollingUp) {
        setAutoscroll(false);
      }

      // Turn on autoscroll when scrolled to the bottom
      if (isCurrentlyAtBottom) {
        setAutoscroll(true);
      }
    },
    [isAtBottom],
  );

  // Scroll to bottom on manual click only
  const scrollDomToBottom = useCallback(() => {
    const dom = scrollRef.current;
    if (dom) {
      requestAnimationFrame(() => {
        setAutoscroll(true);
        setHitBottom(true);

        dom.scrollTop = dom.scrollHeight;
      });
    }
  }, [scrollRef]);

  // Opening the side panel or growing the composer changes the size of the
  // scroll area without a scroll event. Someone reading the end stays there.
  const autoscrollRef = useRef(autoscroll);
  autoscrollRef.current = autoscroll;
  const observedRef = useRef<HTMLElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  // Runs after every render because the scroll area comes and goes with the
  // graph view; it only does work when the element is a different one.
  useEffect(() => {
    const dom = scrollRef.current;
    if (dom === observedRef.current) return;
    observerRef.current?.disconnect();
    observedRef.current = dom;
    if (!dom || typeof ResizeObserver === "undefined") return;
    let lastSize: string | null = null;
    observerRef.current = new ResizeObserver(() => {
      const size = `${dom.clientWidth}x${dom.clientHeight}`;
      // The first call only reports the starting size.
      const resized = lastSize !== null && lastSize !== size;
      lastSize = size;
      if (resized && autoscrollRef.current) dom.scrollTop = dom.scrollHeight;
    });
    observerRef.current.observe(dom);
  });
  useEffect(
    () => () => {
      observerRef.current?.disconnect();
      observedRef.current = null;
    },
    [],
  );

  return {
    scrollRef,
    autoScroll: autoscroll,
    setAutoScroll: setAutoscroll,
    scrollDomToBottom,
    hitBottom,
    setHitBottom,
    onChatBodyScroll,
  };
}
