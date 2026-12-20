import React from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetWorkspaceMemoryStorage,
  writeRecords,
} from "#/api/workspace-memory/workspace-memory-store.api";
import { I18nKey } from "#/i18n/declaration";
import { computeWorkspaceId } from "#/lib/workspace-memory";
import { makeRecord } from "#/lib/workspace-memory/test-fixtures";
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
});
