import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test-utils";
import { StorageFullBanner } from "#/components/features/alerts/storage-full-banner";
import {
  resetSafeLocalStorageForTests,
  safeLocalStorage,
} from "#/utils/safe-local-storage";
import { SCRIPT_STORAGE_KEY } from "#/lib/kt-video/tutorial-cache";

const saved = new Map<string, string>();
const LIMIT = 40;
const fakeStorage = {
  getItem: (k: string) => saved.get(k) ?? null,
  setItem: (k: string, v: string) => {
    const used = [...saved].reduce(
      (n, [key, value]) => (key === k ? n : n + value.length),
      0,
    );
    if (used + v.length > LIMIT)
      throw new DOMException("full", "QuotaExceededError");
    saved.set(k, v);
  },
  removeItem: (k: string) => saved.delete(k),
} as unknown as Storage;

describe("StorageFullBanner", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    act(() => resetSafeLocalStorageForTests());
    saved.clear();
  });

  it("appears when a save fails, and saves the kept state after freeing the Video KT cache", async () => {
    // Arrange: the cache fills the storage, so the studio's save fails
    vi.spyOn(window, "localStorage", "get").mockReturnValue(fakeStorage);
    saved.set(SCRIPT_STORAGE_KEY, "x".repeat(30));
    renderWithProviders(<StorageFullBanner />);
    expect(screen.queryByTestId("storage-full-banner")).not.toBeInTheDocument();
    act(() =>
      safeLocalStorage.setItem(
        "openhands-modernization-studio",
        "p".repeat(20),
      ),
    );
    expect(screen.getByTestId("storage-full-banner")).toBeInTheDocument();

    // Act
    await userEvent.click(screen.getByTestId("storage-full-free-up"));

    // Assert
    expect(saved.get("openhands-modernization-studio")).toBe("p".repeat(20));
    expect(saved.has(SCRIPT_STORAGE_KEY)).toBe(false);
    expect(screen.queryByTestId("storage-full-banner")).not.toBeInTheDocument();
  });
});
