import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BACKENDS_STORAGE_KEY,
  readStoredBackends,
} from "#/api/backend-registry/storage";
import { withBackendSelectionParams } from "#/api/backend-registry/url-selection";
import type { Backend } from "#/api/backend-registry/types";

afterEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllEnvs();
});

describe("backend-registry storage (break-fix)", () => {
  it.each([
    ["invalid JSON", "{not-json"],
    ["an object instead of an array", "{}"],
    ["JSON null", "null"],
  ])(
    "re-seeds the launcher's default Local backend when storage holds %s",
    (_label, raw) => {
      // Arrange: launcher supplied host + key, but storage is corrupt.
      vi.stubEnv("VITE_BACKEND_BASE_URL", "http://localhost:9000");
      vi.stubEnv("VITE_SESSION_API_KEY", "fresh-session-key");
      window.localStorage.setItem(BACKENDS_STORAGE_KEY, raw);

      // Act
      const result = readStoredBackends();

      // Assert: same recovery as an empty/all-invalid array, instead of
      // trapping the user behind the Manage Backends modal.
      expect(result.map((b) => b.id)).toEqual(["default-local"]);
    },
  );

  it("does not overwrite the key of a default-local backend the user pointed at a different loopback port", () => {
    // Arrange: launcher runs on :8000; the user edited default-local to a
    // second agent-server on :9100 with that server's own key.
    vi.stubEnv("VITE_BACKEND_BASE_URL", "http://127.0.0.1:8000");
    vi.stubEnv("VITE_SESSION_API_KEY", "launcher-key");
    const edited: Backend = {
      id: "default-local",
      name: "Second server",
      host: "http://localhost:9100",
      apiKey: "second-server-key",
      kind: "local",
    };
    window.localStorage.setItem(BACKENDS_STORAGE_KEY, JSON.stringify([edited]));

    // Act
    const [backend] = readStoredBackends();

    // Assert
    expect(backend.apiKey).toBe("second-server-key");
  });
});

describe("withBackendSelectionParams (break-fix)", () => {
  it("keeps the query string before a #fragment", () => {
    // Arrange
    const active = {
      backend: {
        id: "b1",
        name: "B1",
        host: "http://localhost:8000",
        apiKey: "",
        kind: "local" as const,
      },
      orgId: null,
    };

    // Act
    const href = withBackendSelectionParams(
      "/conversations/abc#event-42",
      active,
    );

    // Assert: the backend pin must be in the search, not swallowed by the hash.
    expect(href).toBe("/conversations/abc?backend=b1#event-42");
  });
});
