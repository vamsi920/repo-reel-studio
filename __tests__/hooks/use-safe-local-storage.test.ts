import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSafeLocalStorage } from "#/hooks/use-safe-local-storage";

describe("useSafeLocalStorage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("mounts with the initial value when the browser storage is full", () => {
    // Arrange
    const quota = vi.fn(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    vi.spyOn(window, "localStorage", "get").mockReturnValue({
      getItem: () => null,
      setItem: quota,
      removeItem: () => undefined,
    } as unknown as Storage);

    // Act
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { result } = renderHook(() => useSafeLocalStorage("panel-width", 42));

    // Assert: the failed save of the default did not throw
    expect(result.current[0]).toBe(42);
    expect(quota).toHaveBeenCalled();
  });

  it("gives a functional update the initial value when nothing is stored", () => {
    const { result } = renderHook(() =>
      useSafeLocalStorage<string[]>("pinned", ["a"]),
    );

    act(() => result.current[1]((current) => [...current, "b"]));

    expect(result.current[0]).toEqual(["a", "b"]);
    expect(JSON.parse(localStorage.getItem("pinned") ?? "null")).toEqual([
      "a",
      "b",
    ]);
  });
});
