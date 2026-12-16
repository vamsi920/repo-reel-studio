import React from "react";

/**
 * Close a popup menu on Escape, wherever the focus is, and hand the focus
 * back to what opened it.
 *
 * @param triggerRef The trigger, or an element wrapping it.
 */
export function useCloseOnEscape(
  isOpen: boolean,
  onClose: () => void,
  triggerRef?: React.RefObject<HTMLElement | null>,
): void {
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  React.useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      onCloseRef.current();
      const trigger = triggerRef?.current;
      (trigger?.matches("button")
        ? trigger
        : trigger?.querySelector<HTMLElement>("button")
      )?.focus();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, triggerRef]);
}
