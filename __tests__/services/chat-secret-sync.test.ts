import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Backend } from "#/api/backend-registry/types";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import { SecretsService } from "#/api/secrets-service";
import {
  resetChatSecretSync,
  syncSavedSecretsToChat,
} from "#/services/chat-secret-sync";

const { mockListSecrets, mockUpsertSecret, mockUpdateSecrets } = vi.hoisted(
  () => ({
    mockListSecrets: vi.fn(),
    mockUpsertSecret: vi.fn(),
    mockUpdateSecrets: vi.fn(),
  }),
);

vi.mock("@openhands/typescript-client/clients", () => ({
  SettingsClient: vi.fn(function SettingsClientMock() {
    return { listSecrets: mockListSecrets, upsertSecret: mockUpsertSecret };
  }),
  ConversationClient: vi.fn(function ConversationClientMock() {
    return { updateSecrets: mockUpdateSecrets };
  }),
}));

const localBackend: Backend = {
  id: "local",
  name: "Local",
  host: "http://127.0.0.1:8000",
  apiKey: "",
  kind: "local",
};

const saved = (...names: string[]) => ({
  secrets: names.map((name) => ({ name, description: null })),
});

const pushedNames = (call: number) =>
  Object.keys(
    (mockUpdateSecrets.mock.calls[call][1] as { secrets: object }).secrets,
  );

// @spec BF-760 — a secret saved after a chat started reaches that chat
describe("syncSavedSecretsToChat", () => {
  beforeEach(() => {
    window.localStorage.clear();
    __resetActiveStoreForTests();
    setRegisteredBackends([localBackend]);
    setActiveSelection({ backendId: localBackend.id });
    resetChatSecretSync();
    mockListSecrets.mockReset();
    mockUpsertSecret.mockReset().mockResolvedValue({});
    mockUpdateSecrets.mockReset().mockResolvedValue({ success: true });
  });

  afterEach(() => {
    __resetActiveStoreForTests();
  });

  it("gives an open chat a secret saved after it started, once", async () => {
    // Arrange
    mockListSecrets.mockResolvedValue(saved("A"));
    await syncSavedSecretsToChat("chat-1");
    mockListSecrets.mockResolvedValue(saved("A", "B"));

    // Act
    await SecretsService.createSecret("B", "sk-test-breakfix");
    await syncSavedSecretsToChat("chat-1");
    await syncSavedSecretsToChat("chat-1");

    // Assert
    expect(mockUpdateSecrets).toHaveBeenCalledTimes(2);
    expect(mockUpdateSecrets.mock.calls[1][0]).toBe("chat-1");
    expect(pushedNames(1)).toEqual(["A", "B"]);
  });

  it("holds a send back at most 3 seconds when the server hangs", async () => {
    // Arrange
    vi.useFakeTimers();
    mockListSecrets.mockResolvedValue(saved("A"));
    mockUpdateSecrets.mockReturnValue(new Promise(() => {}));

    // Act
    const done = vi.fn();
    const sync = syncSavedSecretsToChat("chat-4").then(done);
    await vi.advanceTimersByTimeAsync(3_001);
    await sync;

    // Assert
    expect(done).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("never fails the send when the server refuses", async () => {
    // Arrange
    mockListSecrets.mockResolvedValue(saved("A"));
    mockUpdateSecrets.mockRejectedValueOnce(new Error("409"));

    // Act
    await expect(syncSavedSecretsToChat("chat-2")).resolves.toBeUndefined();
    await syncSavedSecretsToChat("chat-2");

    // Assert: the next message tries again
    expect(mockUpdateSecrets).toHaveBeenCalledTimes(2);
  });
});
