import React from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetWorkspaceMemoryStorage,
  writeRecords,
} from "#/api/workspace-memory/workspace-memory-store.api";
import { setStoredConversationMetadata } from "#/api/conversation-metadata-store";
import { I18nKey } from "#/i18n/declaration";
import { computeWorkspaceId } from "#/lib/workspace-memory";
import { makeRecord } from "#/lib/workspace-memory/test-fixtures";
import useRealUsageStore from "#/stores/real-usage-store";
import useWorkspaceMemoryStore from "#/stores/workspace-memory-store";
import { useNeoBrainStore } from "#/stores/neo-brain-store";
import { extractLearnings } from "#/lib/neo-brain/corrections";
import { useUsageWorkspaceOptions } from "#/components/features/usage/usage-workspace-select";

const teams = vi.hoisted(() => ({
  listWorkspaces: vi.fn(async (): Promise<unknown[]> => []),
  resolveActiveTeam: vi.fn(
    async (): Promise<unknown> => ({
      id: "team-1",
      name: "Personal",
      isPersonal: true,
      role: "owner",
    }),
  ),
}));

vi.mock("#/lib/data-platform/client", () => ({
  supabase: null,
  isSupabaseConfigured: true,
}));
vi.mock("#/hooks/query/use-supabase-session", () => ({
  useSupabaseSession: () => ({ status: "real", user: null }),
}));
vi.mock("#/lib/data-platform/repositories/team-repository", () => ({
  teamRepository: { listWorkspaces: teams.listWorkspaces },
}));
vi.mock(
  "#/lib/data-platform/repositories/repository-identity",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    resolveActiveTeam: teams.resolveActiveTeam,
  }),
);
vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => ({ backend: { id: "backend-1", kind: "local" } }),
}));
vi.mock("#/hooks/query/use-resolved-workspaces", () => ({
  useResolvedWorkspaces: () => ({ workspaces: [], isLoading: false }),
}));

const SCRATCH_PATH =
  "/home/openhands/workspace/project/ab3909ca11114222833344445555666a";

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  resetWorkspaceMemoryStorage();
  localStorage.clear();
  useRealUsageStore.setState({ eventsByWorkspace: {} });
  useWorkspaceMemoryStore.setState({ samplesByWorkspace: {} });
  teams.listWorkspaces.mockResolvedValue([]);
  useNeoBrainStore.getState().reset();
});

describe("useUsageWorkspaceOptions", () => {
  // @spec BF-290 — Usage names workspaces the picker no longer lists
  it("names a workspace the team knows instead of calling it unknown", async () => {
    const scratchId = computeWorkspaceId("backend-1", SCRATCH_PATH)!;
    const folderId = computeWorkspaceId("backend-2", "/Users/me/code/shop")!;
    const goneId = computeWorkspaceId("backend-1", "/gone")!;
    for (const id of [scratchId, folderId, goneId]) {
      writeRecords(id, [
        makeRecord({
          workspaceId: id,
          subject: "payments:transport",
          statement: "Payments uses REST for every service call.",
        }),
      ]);
    }
    teams.listWorkspaces.mockResolvedValue([
      {
        id: `team-1_${scratchId}`,
        name: null,
        path: SCRATCH_PATH,
        backendId: "backend-1",
      },
      {
        id: `team-1_${folderId}`,
        name: null,
        path: "/Users/me/code/shop",
        backendId: "backend-2",
      },
    ]);

    const { result } = renderHook(() => useUsageWorkspaceOptions(), {
      wrapper,
    });

    await waitFor(() =>
      expect(result.current.labelByWorkspaceId[scratchId]).toBe(
        I18nKey.AGENTOPS$SCRATCH_WORKSPACE,
      ),
    );
    expect(result.current.labelByWorkspaceId[folderId]).toBe("shop");
    expect(result.current.labelByWorkspaceId[goneId]).toBe(
      I18nKey.USAGE$UNKNOWN_WORKSPACE,
    );
  });

  function remember(workspaceId: string, conversationId: string | null) {
    writeRecords(workspaceId, [
      makeRecord({
        workspaceId,
        subject: "payments:transport",
        statement: "Payments uses REST for every service call.",
        provenance: {
          source: "user-decision",
          conversationId,
          observedAt: "2026-01-01T00:00:00.000Z",
        },
      }),
    ]);
  }
  function source(
    conversationId: string,
    repository: string | null,
    folder?: string,
  ) {
    setStoredConversationMetadata(conversationId, {
      selected_repository: repository,
      selected_branch: null,
      git_provider: null,
      selected_workspace: folder,
    });
  }
  const labels = () =>
    renderHook(() => useUsageWorkspaceOptions(), { wrapper }).result.current
      .labelByWorkspaceId;

  it("names a workspace that is gone after the repository or folder its chats worked on", () => {
    remember("ws_repo", "conv-repo");
    source("conv-repo", "acme/app");
    remember("ws_folder", null);
    source("conv-folder", null, "/Users/me/code/shop");
    useRealUsageStore.getState().recordUsageEvent({
      id: "e1",
      workspaceId: "ws_folder",
      conversationId: "conv-folder",
      at: "2026-01-01T00:00:00.000Z",
      costUsd: 1,
      usage: {
        promptTokens: 1,
        completionTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      model: null,
    });

    expect(labels()).toMatchObject({ ws_repo: "acme/app", ws_folder: "shop" });
  });

  it("tells two copies of one repository apart", () => {
    remember("ws_aaaaaaaa1", "conv-1");
    source("conv-1", "acme/app");
    remember("ws_bbbbbbbb2", "conv-2");
    source("conv-2", "acme/app");

    expect(labels()).toMatchObject({
      ws_aaaaaaaa1: "acme/app (ws_aaaaaaa)",
      ws_bbbbbbbb2: "acme/app (ws_bbbbbbb)",
    });
  });

  it("does not guess when its chats worked on different repositories", () => {
    remember("ws_mixed", "conv-1");
    source("conv-1", "acme/app");
    source("conv-2", "acme/web");
    useWorkspaceMemoryStore.getState().recordSavings({
      workspaceId: "ws_mixed",
      conversationId: "conv-2",
      at: "2026-01-01T00:00:00.000Z",
      candidateRawTokens: 2,
      selectedTokensBeforeCompression: 1,
      finalContextTokens: 1,
      cachedTokensReused: 0,
      compressionRatio: 0.5,
      model: null,
      fromCache: false,
    });

    expect(labels().ws_mixed).toBe(I18nKey.USAGE$UNKNOWN_WORKSPACE);
  });

  // Break/fix 2026-12-31: a project whose only brain content was a correction
  // waiting for review was missing from the picker, so it could not be
  // approved or dismissed on Usage > Brain.
  it("lists a workspace whose only brain content is waiting for review", () => {
    source("conv-review", "acme/app");
    const [learning] = extractLearnings(
      "No, the helpers folder is lib in this project.",
      { workspaceId: "ws_review", conversationId: "conv-review" },
    );
    useNeoBrainStore.getState().addPending("ws_review", learning);

    expect(labels()).toMatchObject({ ws_review: "acme/app" });
  });
});
