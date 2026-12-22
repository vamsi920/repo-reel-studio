import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MISSING_RECHECK_MS,
  useConfirmedMissing,
} from "#/hooks/use-confirmed-missing";

// A busy hosted server once answered "not found" for a conversation in the
// middle of a long command, and the Neo ME studio marked the running project
// failed for good.
describe("useConfirmedMissing", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks again before calling something lost, and forgets a one-off miss", () => {
    const refetch = vi.fn();
    const { result, rerender } = renderHook(
      (props: { answeredMissing: boolean; dataUpdatedAt: number }) =>
        useConfirmedMissing({ ...props, refetch }),
      { initialProps: { answeredMissing: true, dataUpdatedAt: 1 } },
    );

    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(MISSING_RECHECK_MS);
    });
    expect(refetch).toHaveBeenCalledTimes(1);

    // The second answer finds it: not lost.
    rerender({ answeredMissing: false, dataUpdatedAt: 2 });
    expect(result.current).toBe(false);

    // Missing again later: still needs its own second answer.
    rerender({ answeredMissing: true, dataUpdatedAt: 3 });
    expect(result.current).toBe(false);
    rerender({ answeredMissing: true, dataUpdatedAt: 4 });
    expect(result.current).toBe(true);
  });
});
