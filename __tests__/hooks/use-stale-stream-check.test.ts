import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventService from "#/api/event-service/event-service.api";
import { useStaleStreamCheck } from "#/hooks/use-stale-stream-check";
import { useEventStore } from "#/stores/use-event-store";
import type { OpenHandsEvent } from "#/types/agent-server/core";

const event = (id: string) =>
  ({
    id,
    timestamp: "2026-12-19T14:00:00Z",
    source: "agent",
  }) as OpenHandsEvent;

describe("useStaleStreamCheck", () => {
  const reconnect = vi.fn();
  const searchEvents = vi.spyOn(EventService, "searchEvents");
  const mount = () =>
    renderHook(() =>
      useStaleStreamCheck({
        enabled: true,
        conversationId: "conv-1",
        conversationUrl: null,
        sessionApiKey: null,
        reconnect,
      }),
    );
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  beforeEach(() => {
    vi.useFakeTimers();
    reconnect.mockReset();
    searchEvents.mockReset();
    useEventStore.setState({ events: [], eventIds: new Set(["seen"]) });
  });
  afterEach(() => vi.useRealTimers());

  it("reopens the stream once when the server has an event the page never got", async () => {
    searchEvents.mockResolvedValue({ items: [event("newer")] });
    const { unmount } = mount();

    await wait(40_000);
    expect(reconnect).toHaveBeenCalledTimes(1);

    // An event the page does not keep must not reopen it for ever.
    await wait(10 * 60_000);
    expect(reconnect).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("leaves a stream alone that is up to date or whose server is busy", async () => {
    searchEvents
      .mockResolvedValueOnce({ items: [event("seen")] })
      .mockRejectedValue(new Error("timeout"));
    const { unmount } = mount();

    await wait(10 * 60_000);

    expect(searchEvents.mock.calls.length).toBeGreaterThan(1);
    expect(reconnect).not.toHaveBeenCalled();
    unmount();
  });
});
