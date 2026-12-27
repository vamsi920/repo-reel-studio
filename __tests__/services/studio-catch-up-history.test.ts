import { describe, expect, it, vi } from "vitest";
import {
  MAX_CATCH_UP_HISTORY_PAGES,
  createCatchUpHistoryLoader,
} from "#/services/studio-catch-up-history";
import type { OpenHandsEvent } from "#/types/agent-server/core";

// @spec BF-570 — older history for the studio catch-up, bounded.

const PREFIX = "[neome result] ";
const NOW = Date.parse("2026-12-27T06:00:00Z");
const at = (minutesAgo: number) =>
  new Date(NOW - minutesAgo * 60_000).toISOString();
const work = (id: string, minutesAgo: number) =>
  ({
    id,
    kind: "ObservationEvent",
    source: "environment",
    timestamp: at(minutesAgo),
  }) as unknown as OpenHandsEvent;

describe("createCatchUpHistoryLoader", () => {
  it("tries again after a failed fetch and stops after the page limit", async () => {
    let minutes = 10;
    const searchOlder = vi
      .fn()
      .mockRejectedValueOnce(new Error("runtime starting"))
      .mockImplementation(async () => {
        minutes += 1;
        return {
          items: [work(`w${minutes}`, minutes)],
          nextPageId: `p${minutes}`,
        };
      });
    const load = createCatchUpHistoryLoader(PREFIX, searchOlder, () => NOW);
    const tail = [work("tail", 5)];

    expect(await load(tail)).toEqual(tail);
    const second = await load(tail);

    expect(searchOlder).toHaveBeenCalledTimes(1 + MAX_CATCH_UP_HISTORY_PAGES);
    expect(second).toHaveLength(1 + MAX_CATCH_UP_HISTORY_PAGES);
    expect(second.at(-1)).toBe(tail[0]);
  });

  it("does not page past the late-replay window", async () => {
    const searchOlder = vi.fn(async () => ({
      items: [work("old", 8 * 24 * 60)],
      nextPageId: "older",
    }));
    const load = createCatchUpHistoryLoader(PREFIX, searchOlder, () => NOW);

    await load([work("tail", 5)]);

    expect(searchOlder).toHaveBeenCalledTimes(1);
  });
});
