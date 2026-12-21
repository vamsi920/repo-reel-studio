import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handlePreloadError } from "#/utils/stale-build-reload";

const loadError = new TypeError(
  "Failed to fetch dynamically imported module: https://neo.example/assets/terminal-1a2b.js",
);

describe("stale build reload", () => {
  const fetchMock = vi.fn();
  const reload = vi.fn();

  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    reload.mockReset();
  });

  it("reloads once when a release removed the file", async () => {
    // Arrange
    fetchMock.mockResolvedValue({ status: 404 });

    // Act
    await handlePreloadError(loadError, reload);
    await handlePreloadError(loadError, reload);

    // Assert
    expect(fetchMock).toHaveBeenCalledWith(
      "/assets/terminal-1a2b.js",
      expect.objectContaining({ method: "HEAD" }),
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the file is still there", () => Promise.resolve({ status: 200 })],
    ["the network is down", () => Promise.reject(new TypeError("offline"))],
  ])("keeps the page when %s", async (_case, respond) => {
    fetchMock.mockImplementation(respond);

    await handlePreloadError(loadError, reload);

    expect(reload).not.toHaveBeenCalled();
  });
});
