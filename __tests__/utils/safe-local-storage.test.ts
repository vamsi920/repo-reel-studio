import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isBrowserStorageFull,
  resetSafeLocalStorageForTests,
  retryFailedWrites,
  safeLocalStorage,
  subscribeBrowserStorageFull,
} from "#/utils/safe-local-storage";

const saved = new Map<string, string>();
let full = false;
const fakeStorage = {
  getItem: (k: string) => saved.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (full) throw new DOMException("full", "QuotaExceededError");
    saved.set(k, v);
  },
  removeItem: (k: string) => saved.delete(k),
} as unknown as Storage;

function fillStorage() {
  full = true;
  return {
    mockRestore: () => {
      full = false;
    },
  };
}

describe("safeLocalStorage", () => {
  beforeEach(() => {
    vi.spyOn(window, "localStorage", "get").mockReturnValue(fakeStorage);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetSafeLocalStorageForTests();
    saved.clear();
    full = false;
  });

  it("keeps a value it could not save, reports full storage, and saves it once there is room again", () => {
    // Arrange
    const listener = vi.fn();
    subscribeBrowserStorageFull(listener);
    const full = fillStorage();

    // Act
    expect(() => safeLocalStorage.setItem("k", "v1")).not.toThrow();

    // Assert: the tab knows storage is full
    expect(isBrowserStorageFull()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(retryFailedWrites()).toBe(false);

    full.mockRestore();
    expect(retryFailedWrites()).toBe(true);
    expect(isBrowserStorageFull()).toBe(false);
    expect(saved.get("k")).toBe("v1");
  });

  it("clears the full state when the same key is saved later", () => {
    const full = fillStorage();
    safeLocalStorage.setItem("k", "v1");
    full.mockRestore();

    safeLocalStorage.setItem("k", "v2");

    expect(isBrowserStorageFull()).toBe(false);
    expect(saved.get("k")).toBe("v2");
  });
});
