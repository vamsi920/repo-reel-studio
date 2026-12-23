import React from "react";

/** True once `value` has stayed true for `delayMs`. */
export function useHeldTrue(value: boolean, delayMs: number): boolean {
  const [held, setHeld] = React.useState(false);
  React.useEffect(() => {
    if (!value) {
      setHeld(false);
      return undefined;
    }
    const timer = setTimeout(() => setHeld(true), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return value && held;
}
