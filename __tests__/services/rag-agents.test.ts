import { afterEach, describe, expect, it, vi } from "vitest";
import { RagService, type RagApiKey } from "#/api/rag/rag-service.api";
import SettingsService from "#/api/settings-service/settings-service.api";
import { DEFAULT_SETTINGS } from "#/services/settings";
import {
  connectRagToAgents,
  disconnectRagFromAgents,
  RAG_AGENT_KEY_NAME,
} from "#/services/rag-agents";

const key = (id: string, extra: Partial<RagApiKey> = {}): RagApiKey => ({
  id,
  name: RAG_AGENT_KEY_NAME,
  prefix: "nrag_",
  collection_ids: null,
  created_at: "2026-12-01T00:00:00Z",
  last_used_at: null,
  revoked_at: null,
  ...extra,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("agent keys in a shared team", () => {
  it.each([
    ["connecting", () => connectRagToAgents(null)],
    ["disconnecting", () => disconnectRagFromAgents()],
  ])("%s leaves a teammate's agents connected", async (_name, act) => {
    // Arrange: list_keys returns the whole team's keys. "old-server" comes
    // from a service that does not say whose key it is yet.
    vi.spyOn(RagService, "listApiKeys").mockResolvedValue([
      key("mine", { mine: true }),
      key("teammate", { mine: false }),
      key("old-server"),
    ]);
    vi.spyOn(RagService, "createApiKey").mockResolvedValue({
      ...key("new"),
      key: "nrag_new",
    });
    vi.spyOn(SettingsService, "getSettings").mockResolvedValue(
      DEFAULT_SETTINGS,
    );
    vi.spyOn(SettingsService, "patchMcpConfig").mockResolvedValue(true);
    const revoke = vi
      .spyOn(RagService, "revokeApiKey")
      .mockResolvedValue({ revoked: true });

    // Act
    await act();

    // Assert
    expect(revoke.mock.calls.map(([id]) => id)).toEqual(["mine", "old-server"]);
  });
});
