import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  QUEUE_WAIT_MAX_MS,
  queueStudioCall,
} from "#/services/studio-call-queue";

describe("queueStudioCall", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers one conversation's calls in arrival order, and other conversations at once", async () => {
    // Arrange
    const order: string[] = [];
    const slow = () =>
      new Promise<void>((resolve) => {
        setTimeout(() => {
          order.push("slow");
          resolve();
        }, 1_000);
      });

    // Act
    const first = queueStudioCall("conv-a", slow);
    const second = queueStudioCall("conv-a", async () => {
      order.push("quick");
    });
    const other = queueStudioCall("conv-b", async () => {
      order.push("other");
    });
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all([first, second, other]);

    // Assert
    expect(order).toEqual(["other", "slow", "quick"]);
  });

  it("a call stuck in the runtime holds the next one back only so long", async () => {
    // Arrange
    queueStudioCall("conv-a", () => new Promise<void>(() => {}));
    const next = vi.fn().mockResolvedValue(undefined);

    // Act
    const queued = queueStudioCall("conv-a", next);
    await vi.advanceTimersByTimeAsync(QUEUE_WAIT_MAX_MS);
    await queued;

    // Assert
    expect(next).toHaveBeenCalledTimes(1);
  });
});
