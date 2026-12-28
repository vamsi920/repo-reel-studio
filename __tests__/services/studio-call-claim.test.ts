import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimStudioCall,
  forgetGoPress,
  GO_SAME_PRESS_MS,
  goOnce,
  nudgeOnce,
} from "#/services/studio-call-claim";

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

  it("a call finished while the page was closing is left for the next page", async () => {
    // Arrange: the page that answers the call is being reloaded.
    window.dispatchEvent(new Event("beforeunload"));
    await claimStudioCall("call-1", vi.fn().mockResolvedValue(undefined));
    window.dispatchEvent(new Event("pageshow"));
    await vi.advanceTimersByTimeAsync(5_000);
    const nextPage = vi.fn().mockResolvedValue(undefined);

    // Act
    await claimStudioCall("call-1", nextPage);

    // Assert
    expect(nextPage).toHaveBeenCalledTimes(1);
  });

  it("two tabs that see the agent stop send one nudge; the next stop gets its own", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    await Promise.all([nudgeOnce("event-1", send), nudgeOnce("event-1", send)]);
    expect(send).toHaveBeenCalledTimes(1);
    await nudgeOnce("event-2", send);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

/** Exclusive Web Locks shared by two tabs: a second request waits its turn. */
function queuedLocks() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request: (name: string, work: () => Promise<unknown>) => {
      const run = (tails.get(name) ?? Promise.resolve()).then(() => work());
      tails.set(
        name,
        run.catch(() => {}),
      );
      return run;
    },
  };
}

// BF-521: Start / Resume / Continue pressed in two tabs sent the message twice.
describe("goOnce", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: queuedLocks(),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "locks");
  });

  it("a press made in two tabs at once acts in one tab only", async () => {
    const work = vi.fn().mockResolvedValue(undefined);
    const acted = await Promise.all([
      goOnce("c1", work, "tab-a"),
      goOnce("c1", work, "tab-b"),
    ]);
    expect(work).toHaveBeenCalledTimes(1);
    expect(acted).toEqual([true, false]);
  });

  it("presses on other conversations, later presses and presses after a Pause all act", async () => {
    const work = vi.fn().mockResolvedValue(undefined);
    await goOnce("c1", work, "tab-a");
    await goOnce("c2", work, "tab-b");
    expect(work).toHaveBeenCalledTimes(2);

    forgetGoPress("c1");
    await expect(goOnce("c1", work, "tab-b")).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(GO_SAME_PRESS_MS);
    await expect(goOnce("c1", work, "tab-a")).resolves.toBe(true);
    expect(work).toHaveBeenCalledTimes(4);
  });

  it("the same tab is never held back by its own press", async () => {
    const work = vi.fn().mockResolvedValue(undefined);
    await goOnce("c1", work, "tab-a");
    await expect(goOnce("c1", work, "tab-a")).resolves.toBe(true);
  });

  it("a press whose work failed records nothing, and the error reaches the caller", async () => {
    await expect(
      goOnce("c1", () => Promise.reject(new Error("offline")), "tab-a"),
    ).rejects.toThrow("offline");
    const work = vi.fn().mockResolvedValue(undefined);
    await expect(goOnce("c1", work, "tab-b")).resolves.toBe(true);
  });
});
