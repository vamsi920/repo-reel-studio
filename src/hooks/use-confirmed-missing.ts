import React from "react";

/** How long to wait before asking again whether something is gone. */
export const MISSING_RECHECK_MS = 20_000;

/**
 * True only once a lookup answered "not found" twice, the second time at
 * least `recheckMs` after the first. One "not found" is not proof: the hosted
 * agent-server answered it once for a conversation busy with a long command,
 * and the Neo ME studio then marked a running project failed for good.
 */
export function useConfirmedMissing({
  answeredMissing,
  dataUpdatedAt,
  refetch,
  recheckMs = MISSING_RECHECK_MS,
}: {
  answeredMissing: boolean;
  dataUpdatedAt: number;
  refetch: () => unknown;
  recheckMs?: number;
}): boolean {
  const [confirmed, setConfirmed] = React.useState(false);
  const firstMissingAt = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!answeredMissing) {
      firstMissingAt.current = null;
      setConfirmed(false);
      return undefined;
    }
    if (firstMissingAt.current === null) {
      firstMissingAt.current = dataUpdatedAt;
      const timer = setTimeout(() => {
        void refetch();
      }, recheckMs);
      return () => clearTimeout(timer);
    }
    if (dataUpdatedAt > firstMissingAt.current) setConfirmed(true);
    return undefined;
  }, [answeredMissing, dataUpdatedAt, refetch, recheckMs]);
  return answeredMissing && confirmed;
}
