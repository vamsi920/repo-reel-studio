import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useKnowledgeStore } from "#/stores/knowledge-store";
import type { KnowledgeRepository } from "#/lib/knowledge/knowledge-engine";

const useActiveBackendMock = vi.fn();
vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => useActiveBackendMock(),
}));

const resolveOrgIdWithStatus = vi.fn();
const findRepositoryUuid = vi.fn();
vi.mock("#/lib/data-platform/repositories/repository-identity", () => ({
  resolveOrgIdWithStatus: (...args: unknown[]) =>
    resolveOrgIdWithStatus(...args),
  findRepositoryUuid: (...args: unknown[]) => findRepositoryUuid(...args),
}));

const getLatestGenerationForRepository = vi.fn();
vi.mock("#/lib/data-platform/repositories/knowledge-repository", () => ({
  knowledgePersistenceRepository: {
    getLatestGenerationForRepository: (...args: unknown[]) =>
      getLatestGenerationForRepository(...args),
  },
}));

const useConnectedRepositoriesMock = vi.fn();
const resolveCommitSha = vi.fn();
vi.mock("#/lib/knowledge/connected-repositories", () => ({
  useConnectedRepositories: () => useConnectedRepositoriesMock(),
  resolveCommitSha: (...args: unknown[]) => resolveCommitSha(...args),
}));

const generateKnowledge = vi.fn();
vi.mock("#/lib/knowledge/generate-knowledge", () => ({
  generateKnowledge: (...args: unknown[]) => generateKnowledge(...args),
}));

const { useKnowledgeRehydration } =
  await import("#/lib/knowledge/use-knowledge-rehydration");

const repositoryId = "acme/api@main";

function persistedKnowledge(): KnowledgeRepository {
  return {
    repositoryId,
    commitSha: "persisted-sha",
    title: "Acme API",
    summary: "",
    sections: [],
    pages: [],
    generatedAt: new Date().toISOString(),
  };
}

describe("useKnowledgeRehydration", () => {
  beforeEach(() => {
    useKnowledgeStore.getState().reset();
    useActiveBackendMock.mockReset().mockReturnValue({
      backend: { id: "backend-1", name: "Local", host: "", kind: "local" },
      orgId: null,
    });
    resolveOrgIdWithStatus.mockReset();
    findRepositoryUuid.mockReset();
    getLatestGenerationForRepository.mockReset();
    useConnectedRepositoriesMock
      .mockReset()
      .mockReturnValue({ repositories: [], isLoading: false, isError: false });
    resolveCommitSha.mockReset();
    generateKnowledge.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("reports checked immediately when there is no repositoryId to resolve", () => {
    const { result } = renderHook(() => useKnowledgeRehydration(undefined));

    expect(result.current).toBe(true);
    expect(resolveOrgIdWithStatus).not.toHaveBeenCalled();
  });

  it("reports checked without hydrating when the repositoryId doesn't parse as owner/repo@branch", async () => {
    const { result } = renderHook(() =>
      useKnowledgeRehydration("not-a-valid-id"),
    );

    await waitFor(() => expect(result.current).toBe(true));
    expect(resolveOrgIdWithStatus).not.toHaveBeenCalled();
    expect(
      useKnowledgeStore.getState().byRepositoryId["not-a-valid-id"],
    ).toBeUndefined();
  });

  it("stays unchecked while the connected-repositories query is still loading and no live match is known yet", () => {
    useConnectedRepositoriesMock.mockReturnValue({
      repositories: [],
      isLoading: true,
      isError: false,
    });

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    expect(result.current).toBe(false);
    expect(resolveOrgIdWithStatus).not.toHaveBeenCalled();
  });

  it("runs live generation for an open conversation and never falls back to cold rehydration when it succeeds", async () => {
    useConnectedRepositoriesMock.mockReturnValue({
      repositories: [
        {
          repositoryId,
          owner: "acme",
          repo: "api",
          branch: "main",
          conversationUrl: "https://conversation.example",
          sessionApiKey: "session-key",
          workingDir: "/workspace/acme-api",
        },
      ],
      isLoading: false,
      isError: false,
    });
    resolveCommitSha.mockResolvedValue("live-sha");
    generateKnowledge.mockImplementation(
      async (snapshot, _url, _key, store) => {
        store.startGenerating(
          snapshot,
          "https://conversation.example",
          "session-key",
        );
        store.setReady(snapshot.repositoryId, persistedKnowledge(), []);
      },
    );

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    await waitFor(() => expect(result.current).toBe(true));
    expect(resolveCommitSha).toHaveBeenCalledWith(
      "acme",
      "api",
      "/workspace/acme-api",
      "https://conversation.example",
      "session-key",
      expect.objectContaining({ isCancelled: expect.any(Function) }),
    );
    expect(
      useKnowledgeStore.getState().byRepositoryId[repositoryId]?.status,
    ).toBe("ready");
    expect(generateKnowledge).toHaveBeenCalledTimes(1);
  });

  it("shows persisted docs for the live conversation's exact commit instead of regenerating them", async () => {
    useConnectedRepositoriesMock.mockReturnValue({
      repositories: [
        {
          repositoryId,
          owner: "acme",
          repo: "api",
          branch: "main",
          conversationUrl: "https://conversation.example",
          sessionApiKey: "session-key",
          workingDir: "/workspace/acme-api",
        },
      ],
      isLoading: false,
      isError: false,
    });
    resolveCommitSha.mockResolvedValue("persisted-sha");
    resolveOrgIdWithStatus.mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    findRepositoryUuid.mockResolvedValue("repo-uuid");
    getLatestGenerationForRepository.mockResolvedValue(persistedKnowledge());

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    await waitFor(() => expect(result.current).toBe(true));
    const entry = useKnowledgeStore.getState().byRepositoryId[repositoryId];
    expect(generateKnowledge).not.toHaveBeenCalled();
    expect(entry).toMatchObject({
      status: "ready",
      conversationUrl: "https://conversation.example",
      sessionApiKey: "session-key",
      snapshot: {
        commitSha: "persisted-sha",
        localPath: "/workspace/acme-api",
      },
    });
  });

  it("falls through to cold rehydration when the live generation attempt errors", async () => {
    useConnectedRepositoriesMock.mockReturnValue({
      repositories: [
        {
          repositoryId,
          owner: "acme",
          repo: "api",
          branch: "main",
          conversationUrl: "https://conversation.example",
          sessionApiKey: "session-key",
          workingDir: "/workspace/acme-api",
        },
      ],
      isLoading: false,
      isError: false,
    });
    resolveCommitSha.mockResolvedValue("live-sha");
    generateKnowledge.mockImplementation(
      async (snapshot, _url, _key, store) => {
        store.startGenerating(
          snapshot,
          "https://conversation.example",
          "session-key",
        );
        store.setError(snapshot.repositoryId, "DeepWiki unreachable");
      },
    );
    resolveOrgIdWithStatus.mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    findRepositoryUuid.mockResolvedValue("repo-uuid");
    getLatestGenerationForRepository.mockResolvedValue(persistedKnowledge());

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    await waitFor(() => expect(result.current).toBe(true));
    expect(getLatestGenerationForRepository).toHaveBeenCalledWith(
      "repo-uuid",
      "main",
    );
    const entry = useKnowledgeStore.getState().byRepositoryId[repositoryId];
    expect(entry?.status).toBe("ready");
    expect(entry?.knowledge?.commitSha).toBe("persisted-sha");
  });

  it("logs the swallowed error and falls through to cold rehydration when the live match attempt throws", async () => {
    useConnectedRepositoriesMock.mockReturnValue({
      repositories: [
        {
          repositoryId,
          owner: "acme",
          repo: "api",
          branch: "main",
          conversationUrl: "https://conversation.example",
          sessionApiKey: "session-key",
          workingDir: "/workspace/acme-api",
        },
      ],
      isLoading: false,
      isError: false,
    });
    const resolveCommitShaError = new Error("clone never finished");
    resolveCommitSha.mockRejectedValue(resolveCommitShaError);
    resolveOrgIdWithStatus.mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    findRepositoryUuid.mockResolvedValue("repo-uuid");
    getLatestGenerationForRepository.mockResolvedValue(persistedKnowledge());
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    await waitFor(() => expect(result.current).toBe(true));
    expect(generateKnowledge).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[kt-repository] live rehydration failed",
      repositoryId,
      resolveCommitShaError,
    );
    const entry = useKnowledgeStore.getState().byRepositoryId[repositoryId];
    expect(entry?.knowledge?.commitSha).toBe("persisted-sha");

    consoleErrorSpy.mockRestore();
  });

  it("goes straight to cold rehydration when no live conversation exists for this repo", async () => {
    resolveOrgIdWithStatus.mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    findRepositoryUuid.mockResolvedValue("repo-uuid");
    getLatestGenerationForRepository.mockResolvedValue(persistedKnowledge());

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    await waitFor(() => expect(result.current).toBe(true));
    expect(generateKnowledge).not.toHaveBeenCalled();
    expect(
      useKnowledgeStore.getState().byRepositoryId[repositoryId]?.knowledge
        ?.commitSha,
    ).toBe("persisted-sha");
  });

  it("upgrades a cold (session-less) entry to a live one once its matching conversation's workspace becomes ready", async () => {
    // First pass: no live conversation for this repo yet -- the one-shot
    // race falls back to cold rehydration, same as the "goes straight to
    // cold rehydration" case above.
    resolveOrgIdWithStatus.mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    findRepositoryUuid.mockResolvedValue("repo-uuid");
    getLatestGenerationForRepository.mockResolvedValue(persistedKnowledge());

    const { result, rerender } = renderHook(
      ({ repoId }: { repoId: string }) => useKnowledgeRehydration(repoId),
      { initialProps: { repoId: repositoryId } },
    );

    await waitFor(() => expect(result.current).toBe(true));
    expect(generateKnowledge).not.toHaveBeenCalled();
    expect(
      useKnowledgeStore.getState().byRepositoryId[repositoryId]
        ?.conversationUrl,
    ).toBeNull();

    // Second pass: the matching conversation's workspace has since become
    // ready (e.g. the connected-repositories list caught up to a
    // just-created conversation) -- the cold, session-less entry should be
    // upgraded to a real live one rather than staying stuck forever.
    resolveCommitSha.mockResolvedValue("live-sha");
    generateKnowledge.mockImplementation(
      async (snapshot, _url, _key, store) => {
        store.startGenerating(
          snapshot,
          "https://conversation.example",
          "session-key",
        );
        store.setReady(snapshot.repositoryId, persistedKnowledge(), []);
      },
    );
    useConnectedRepositoriesMock.mockReturnValue({
      repositories: [
        {
          repositoryId,
          owner: "acme",
          repo: "api",
          branch: "main",
          conversationUrl: "https://conversation.example",
          sessionApiKey: "session-key",
          workingDir: "/workspace/acme-api",
        },
      ],
      isLoading: false,
      isError: false,
    });
    rerender({ repoId: repositoryId });

    await waitFor(() =>
      expect(
        useKnowledgeStore.getState().byRepositoryId[repositoryId]
          ?.conversationUrl,
      ).toBe("https://conversation.example"),
    );
    expect(resolveCommitSha).toHaveBeenCalledWith(
      "acme",
      "api",
      "/workspace/acme-api",
      "https://conversation.example",
      "session-key",
      expect.objectContaining({ isCancelled: expect.any(Function) }),
    );
    expect(
      useKnowledgeStore.getState().byRepositoryId[repositoryId]?.sessionApiKey,
    ).toBe("session-key");
    expect(result.current).toBe(true);
  });

  it("shows saved docs at once while the live conversation's commit is still unresolved", async () => {
    useConnectedRepositoriesMock.mockReturnValue({
      repositories: [
        {
          repositoryId,
          owner: "acme",
          repo: "api",
          branch: "main",
          conversationUrl: "https://conversation.example",
          sessionApiKey: "session-key",
          workingDir: "/workspace/acme-api",
        },
      ],
      isLoading: false,
      isError: false,
    });
    // A fresh clone whose commit lookup never settles (BF-34).
    resolveCommitSha.mockReturnValue(new Promise<string>(() => {}));
    resolveOrgIdWithStatus.mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    findRepositoryUuid.mockResolvedValue("repo-uuid");
    getLatestGenerationForRepository.mockResolvedValue(persistedKnowledge());

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    await waitFor(() => expect(result.current).toBe(true));
    const entry = useKnowledgeStore.getState().byRepositoryId[repositoryId];
    expect(entry?.status).toBe("ready");
    expect(entry?.knowledge?.commitSha).toBe("persisted-sha");
    expect(generateKnowledge).not.toHaveBeenCalled();
  });

  it("stops waiting on the live conversation's commit once the page goes away", async () => {
    useConnectedRepositoriesMock.mockReturnValue({
      repositories: [
        {
          repositoryId,
          owner: "acme",
          repo: "api",
          branch: "main",
          conversationUrl: "https://conversation.example",
          sessionApiKey: "session-key",
          workingDir: "/workspace/acme-api",
        },
      ],
      isLoading: false,
      isError: false,
    });
    resolveCommitSha.mockReturnValue(new Promise<string>(() => {}));
    resolveOrgIdWithStatus.mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    findRepositoryUuid.mockResolvedValue(null);

    const { unmount } = renderHook(() => useKnowledgeRehydration(repositoryId));
    await waitFor(() => expect(resolveCommitSha).toHaveBeenCalledTimes(1));
    const options = resolveCommitSha.mock.calls[0][5] as {
      isCancelled: () => boolean;
    };
    expect(options.isCancelled()).toBe(false);

    unmount();

    expect(options.isCancelled()).toBe(true);
  });

  it("leaves the store untouched and still reports checked when nothing was ever generated for this repo", async () => {
    resolveOrgIdWithStatus.mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    findRepositoryUuid.mockResolvedValue(null);

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    await waitFor(() => expect(result.current).toBe(true));
    expect(getLatestGenerationForRepository).not.toHaveBeenCalled();
    expect(
      useKnowledgeStore.getState().byRepositoryId[repositoryId],
    ).toBeUndefined();
  });

  it("leaves the store untouched when the org lookup genuinely has no org yet (not an error)", async () => {
    resolveOrgIdWithStatus.mockResolvedValue({ orgId: null, hadError: false });

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    await waitFor(() => expect(result.current).toBe(true));
    expect(findRepositoryUuid).not.toHaveBeenCalled();
    expect(
      useKnowledgeStore.getState().byRepositoryId[repositoryId],
    ).toBeUndefined();
  });

  it("surfaces an honest error entry instead of a false 'not found' when the org lookup itself fails (e.g. an INC-8-style auth/timing glitch)", async () => {
    resolveOrgIdWithStatus.mockResolvedValue({ orgId: null, hadError: true });
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const { result } = renderHook(() => useKnowledgeRehydration(repositoryId));

    await waitFor(() => expect(result.current).toBe(true));
    expect(findRepositoryUuid).not.toHaveBeenCalled();
    const entry = useKnowledgeStore.getState().byRepositoryId[repositoryId];
    expect(entry?.status).toBe("error");
    expect(entry?.knowledge).toBeNull();
    expect(entry?.error).toBeTruthy();

    consoleErrorSpy.mockRestore();
  });
});
