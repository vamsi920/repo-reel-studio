import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useHoldBotLock } from "#/hooks/use-bot-background";

afterEach(() => vi.unstubAllGlobals());

describe("useHoldBotLock", () => {
  // @spec NB-016 — Background work
  it("lets go of a lock that is granted after the page was left", async () => {
    let grant: () => Promise<unknown> = async () => undefined;
    const request = vi.fn((_name, _options, callback) => {
      grant = callback;
      return new Promise(() => {});
    });
    vi.stubGlobal("navigator", { locks: { request } });
    const { unmount } = renderHook(() => useHoldBotLock("bot-1"));

    unmount();
    const outcome = await Promise.race([
      grant().then(() => "released"),
      new Promise((resolve) => {
        setTimeout(() => resolve("held forever"), 50);
      }),
    ]);

    expect(outcome).toBe("released");
  });
});
