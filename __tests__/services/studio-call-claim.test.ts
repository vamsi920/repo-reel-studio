import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimStudioCall, nudgeOnce } from "#/services/studio-call-claim";

/** Web Locks as two tabs of one browser share them (jsdom has none). */
function sharedLocks() {
  const held = new Set<string>();
  return {
    request: async (
      name: string,
      _options: { ifAvailable: true },
      work: (lock: object | null) => Promise<unknown>,
    ) => {
      if (held.has(name)) return work(null);
      held.add(name);
      try {
        return await work({ name });
      } finally {
        held.delete(name);
      }
    },
  };
}

describe("claimStudioCall", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: sharedLocks(),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "locks");
  });

  it("two tabs that get the same call run it once", async () => {
    const work = vi.fn().mockResolvedValue(undefined);
    await Promise.all([
      claimStudioCall("call-1", work),
      claimStudioCall("call-1", work),
    ]);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("a tab that hears of the call after it was answered leaves it alone", async () => {
    const work = vi.fn().mockResolvedValue(undefined);
    await claimStudioCall("call-1", work);
    await vi.advanceTimersByTimeAsync(60_000);
    await claimStudioCall("call-1", work);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("different calls, and calls without an id, all run", async () => {
    const work = vi.fn().mockResolvedValue(undefined);
    await claimStudioCall("call-1", work);
    await claimStudioCall("call-2", work);
    await claimStudioCall(undefined, work);
    await claimStudioCall(undefined, work);
    expect(work).toHaveBeenCalledTimes(4);
  });

  it("a call whose work broke off is not marked as done", async () => {
    await expect(
      claimStudioCall("call-1", () => Promise.reject(new Error("lost"))),
    ).rejects.toThrow("lost");
    const work = vi.fn().mockResolvedValue(undefined);
    await claimStudioCall("call-1", work);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("two tabs that see the agent stop send one nudge; the next stop gets its own", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    await Promise.all([nudgeOnce("event-1", send), nudgeOnce("event-1", send)]);
    expect(send).toHaveBeenCalledTimes(1);
    await nudgeOnce("event-2", send);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
