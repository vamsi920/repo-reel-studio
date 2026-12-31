import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, useParamsMock } from "test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import KtGraph from "#/routes/kt-graph";
import { I18nKey } from "#/i18n/declaration";
import { useKnowledgeStore } from "#/stores/knowledge-store";
import { pinKey, useCodeGraphStore } from "#/stores/codegraph-store";
import {
  resolveOrgIdWithStatus,
  findRepositoryUuid,
  resolvePersistenceIds,
} from "#/lib/data-platform/repositories/repository-identity";
import { codegraphPersistenceRepository } from "#/lib/data-platform/repositories/codegraph-repository";
import { knowledgePersistenceRepository } from "#/lib/data-platform/repositories/knowledge-repository";
import { resolveHeadCommitSha } from "#/lib/codegraph/workspace-identity";
import { codeGraphKey } from "#/lib/codegraph/codegraph-types";
import {
  openExistingAnalysis,
  runAnalysis,
  type AnalysisHandle,
  type CodeGraphLevelPayload,
  type SearchEntry,
} from "#/lib/codegraph/analyzer-runner";
import type {
  CodeGraphMeta,
  CodeGraphNode,
} from "#/lib/codegraph/codegraph-types";

vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => ({ backend: { id: "local" }, orgId: null }),
}));

vi.mock("#/lib/data-platform/repositories/repository-identity", () => ({
  resolvePersistenceIds: vi.fn().mockResolvedValue(null),
  resolveOrgIdWithStatus: vi
    .fn()
    .mockResolvedValue({ orgId: null, hadError: false }),
  findRepositoryUuid: vi.fn().mockResolvedValue(null),
}));

vi.mock("#/lib/data-platform/repositories/codegraph-repository", () => ({
  codegraphPersistenceRepository: {
    hasSnapshot: vi.fn().mockResolvedValue(false),
    saveSnapshot: vi.fn(),
    findSnapshotWorkspaceId: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock("#/lib/codegraph/analyzer-runner", async () => {
  const actual = await vi.importActual<
    typeof import("#/lib/codegraph/analyzer-runner")
  >("#/lib/codegraph/analyzer-runner");
  return {
    ...actual,
    openExistingAnalysis: vi.fn().mockResolvedValue(null),
    runAnalysis: vi.fn(),
  };
});

vi.mock("#/lib/knowledge/connected-repositories", () => ({
  useConnectedRepositories: () => ({ repositories: [], isLoading: false }),
  resolveCommitSha: vi.fn(),
}));

vi.mock("#/lib/data-platform/repositories/knowledge-repository", () => ({
  knowledgePersistenceRepository: {
    getLatestGenerationForRepository: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock("#/lib/codegraph/workspace-identity", () => ({
  workspaceIdForSnapshot: (snapshot: { localPath: string }) =>
    snapshot.localPath,
  resolveHeadCommitSha: vi.fn().mockResolvedValue(null),
}));

const createConversationMock = vi.fn();
vi.mock("#/hooks/mutation/use-create-conversation", () => ({
  useCreateConversation: () => ({ mutateAsync: createConversationMock }),
}));

const waitForWorkspaceReadyMock = vi.fn();
vi.mock("#/lib/knowledge/conversation-provisioning", () => ({
  waitForWorkspaceReady: (...args: unknown[]) =>
    waitForWorkspaceReadyMock(...args),
}));

const REPOSITORY_ID = "acme/api@main";
const WORKSPACE_ID = "/workspace/api";
const COMMIT = "abcdef1234567890";

function node(
  id: string,
  overrides: Partial<CodeGraphNode> = {},
): CodeGraphNode {
  return {
    id,
    level: "subsystem",
    type: "service",
    name: id,
    summary: "",
    complexity: "simple",
    tags: [],
    childCount: 0,
    filePaths: [],
    ...overrides,
  };
}

const knowledge = {
  repositoryId: REPOSITORY_ID,
  commitSha: COMMIT,
  title: "acme/api",
  summary: "",
  sections: [],
  pages: [],
  generatedAt: "2026-01-01T00:00:00.000Z",
};

describe("KtGraph search", () => {
  beforeEach(() => {
    useParamsMock.mockReturnValue({
      repositoryId: encodeURIComponent(REPOSITORY_ID),
    } as never);
    useKnowledgeStore.setState({
      byRepositoryId: {
        [REPOSITORY_ID]: {
          snapshot: {
            repositoryId: REPOSITORY_ID,
            owner: "acme",
            repo: "api",
            branch: "main",
            commitSha: COMMIT,
            localPath: WORKSPACE_ID,
          },
          conversationUrl: null,
          sessionApiKey: null,
          status: "ready",
          progress: null,
          lastNonTerminalStatus: null,
          knowledge,
          error: null,
          qualityFlags: [],
          refreshCadence: "manual",
        },
      },
    });
    useCodeGraphStore.setState({
      byKey: {},
      handles: {},
      pinnedCommitByWorkspaceRepo: {},
    });
  });

  afterEach(() => {
    useKnowledgeStore.setState({ byRepositoryId: {} });
    useCodeGraphStore.setState({
      byKey: {},
      handles: {},
      pinnedCommitByWorkspaceRepo: {},
    });
    vi.clearAllMocks();
  });

  it("returns to the system view when a root-level result is picked from a deeper level", async () => {
    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1", { childCount: 1 })],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const childLevel: CodeGraphLevelPayload = {
      parentId: "sub1",
      nodes: [node("leaf1", { level: "unit", type: "function" })],
      edges: [],
      crumbs: [
        { id: null, name: "System" },
        { id: "sub1", name: "sub1" },
      ],
    };
    const meta: CodeGraphMeta = {
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 1,
      symbolCount: 1,
      languages: [],
      frameworks: [],
    };
    // A subsystem's search entry carries `parentId: ""` — it lives at the
    // system root, not under another node.
    const searchIndex: SearchEntry[] = [
      {
        id: "sub1",
        name: "sub1",
        type: "service",
        filePath: "",
        parentId: "",
        level: "subsystem",
      },
      {
        id: "leaf1",
        name: "leaf1",
        type: "function",
        filePath: "",
        parentId: "sub1",
        level: "unit",
      },
    ];
    const handle: AnalysisHandle = {
      meta,
      root: rootLevel,
      loadLevel: async (parentId) => (parentId === "sub1" ? childLevel : null),
      loadSearchIndex: async () => searchIndex,
      readSource: async () => null,
    };

    const key = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setReady(key, handle);
    // Drill into "sub1" before the user searches, so the open level's nodes
    // no longer include the subsystem itself.
    useCodeGraphStore.getState().beginLoadLevel(key, "sub1");
    useCodeGraphStore.getState().setLevel(key, "sub1", childLevel);
    useCodeGraphStore.getState().navigateTo(key, "sub1");

    renderWithProviders(<KtGraph />);

    const user = userEvent.setup();
    const search = await screen.findByTestId("codegraph-search");
    await user.type(search, "sub1");

    const results = await screen.findByTestId("codegraph-search-results");
    await user.click(within(results).getByText("sub1"));

    await waitFor(() => {
      expect(screen.getByTestId("codegraph-breadcrumbs")).toHaveTextContent(
        "CODEGRAPH$SYSTEM_ROOT",
      );
      expect(screen.getByTestId("codegraph-breadcrumbs")).not.toHaveTextContent(
        "sub1",
      );
    });
    expect(screen.getByTestId("codegraph-node-details")).toHaveTextContent(
      "sub1",
    );
  });

  it("keeps the graph on screen while a forced rebuild is running instead of blanking to a spinner", async () => {
    const meta: CodeGraphMeta = {
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 1,
      symbolCount: 1,
      languages: [],
      frameworks: [],
    };
    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1")],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const handle: AnalysisHandle = {
      meta,
      root: rootLevel,
      loadLevel: async () => null,
      loadSearchIndex: async () => [],
      readSource: async () => null,
    };

    const key = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setReady(key, handle);
    useCodeGraphStore.getState().beginRebuild(key);

    renderWithProviders(<KtGraph />);

    // The already-open graph (breadcrumbs, node) stays mounted...
    expect(
      await screen.findByTestId("codegraph-breadcrumbs"),
    ).toHaveTextContent("CODEGRAPH$SYSTEM_ROOT");
    expect(screen.getByTestId("codegraph-node-count")).toBeInTheDocument();
    // ...and the rebuild control reflects the in-progress rebuild rather than
    // the whole view disappearing behind a blank "analyzing" spinner.
    expect(screen.getByTestId("codegraph-rebuild")).toBeDisabled();
  });

  it("rebuilds from the stale banner under HEAD and clears the banner", async () => {
    const HEAD = "fedcba0987654321";
    // The rebuild needs a live session; the freshness check and the rebuild
    // both resolve the same HEAD, which is not the commit the graph is on.
    useKnowledgeStore.setState((current) => ({
      byRepositoryId: {
        [REPOSITORY_ID]: {
          ...current.byRepositoryId[REPOSITORY_ID],
          conversationUrl: "http://agent.test/conversations/1",
          sessionApiKey: "key",
        },
      },
    }));
    vi.mocked(resolveHeadCommitSha).mockResolvedValue(HEAD);

    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1")],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const makeHandle = (commitSha: string): AnalysisHandle => ({
      meta: {
        workspaceId: WORKSPACE_ID,
        repositoryId: REPOSITORY_ID,
        commitSha,
        generatedAt: "2026-01-01T00:00:00.000Z",
        fileCount: 1,
        symbolCount: 1,
        languages: [],
        frameworks: [],
      },
      root: rootLevel,
      loadLevel: async () => null,
      loadSearchIndex: async () => [],
      readSource: async () => null,
    });
    vi.mocked(runAnalysis).mockImplementation(async (options) => ({
      ...makeHandle(options.snapshot.commitSha),
      storageMirrored: false,
    }));

    const oldKey = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setReady(oldKey, makeHandle(COMMIT));

    renderWithProviders(<KtGraph />);

    const staleBanner = await screen.findByTestId("codegraph-stale-banner");
    expect(staleBanner).toHaveTextContent(
      `${COMMIT.slice(0, 7)} → ${HEAD.slice(0, 7)}`,
    );
    // Accessibility: nothing else on this route announces that the graph has
    // gone stale — without a role, a screen reader user would only learn
    // about it by noticing the new warning-colored text on screen.
    expect(staleBanner).toHaveAttribute("role", "status");

    await userEvent.click(screen.getByTestId("codegraph-reanalyze"));

    // The analyzer scans the HEAD checkout, so the run is labelled — and its
    // output dir, Storage mirror and snapshot row keyed — under HEAD, not
    // under the commit the Docs snapshot was generated at.
    await waitFor(() => expect(runAnalysis).toHaveBeenCalledTimes(1));
    expect(vi.mocked(runAnalysis).mock.calls[0][0].snapshot.commitSha).toBe(
      HEAD,
    );

    // The route follows the rebuilt graph: header on HEAD, no stale banner,
    // and the old commit's in-memory graph is gone rather than overwritten.
    const newKey = codeGraphKey(WORKSPACE_ID, REPOSITORY_ID, HEAD);
    await waitFor(() =>
      expect(useCodeGraphStore.getState().byKey[newKey]?.status).toBe("ready"),
    );
    expect(
      await screen.findByText(`acme/api@${HEAD.slice(0, 7)}`, { exact: false }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("codegraph-stale-banner"),
    ).not.toBeInTheDocument();
    expect(useCodeGraphStore.getState().byKey[oldKey]).toBeUndefined();
    expect(
      useCodeGraphStore.getState().byKey[newKey]?.freshness?.freshness,
    ).toBe("fresh");
    // The Docs snapshot itself keeps the commit the docs were generated at.
    expect(
      useKnowledgeStore.getState().byRepositoryId[REPOSITORY_ID].snapshot
        .commitSha,
    ).toBe(COMMIT);
  });

  it("only persists a snapshot pointer when the analysis's Storage mirror actually landed", async () => {
    // Regression for a bug where a snapshot row was written with a real
    // node/edge count pointing at an `outputPath` that Storage mirroring
    // never actually wrote -- once the sandbox that produced it was gone,
    // the graph became permanently unrecoverable and the cold-load path
    // showed a misleading "needs a live workspace session" error even
    // though the analysis itself had genuinely succeeded.
    vi.mocked(resolvePersistenceIds).mockResolvedValue({
      workspaceId: "real-ws-id",
      repositoryUuid: "real-repo-uuid",
    });
    useKnowledgeStore.setState((current) => ({
      byRepositoryId: {
        [REPOSITORY_ID]: {
          ...current.byRepositoryId[REPOSITORY_ID],
          conversationUrl: "http://agent.test/conversations/1",
          sessionApiKey: "key",
        },
      },
    }));

    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1")],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const meta: CodeGraphMeta = {
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 1,
      symbolCount: 1,
      languages: [],
      frameworks: [],
    };
    vi.mocked(runAnalysis).mockResolvedValue({
      meta,
      root: rootLevel,
      loadLevel: async () => null,
      loadSearchIndex: async () => [],
      readSource: async () => null,
      storageMirrored: false,
    });

    renderWithProviders(<KtGraph />);

    await userEvent.click(await screen.findByTestId("codegraph-generate"));

    await waitFor(() => expect(runAnalysis).toHaveBeenCalledTimes(1));
    await screen.findByTestId("codegraph-breadcrumbs");
    expect(codegraphPersistenceRepository.saveSnapshot).not.toHaveBeenCalled();
  });

  it("offers to open a workspace, not a failed analysis, when the user asks to build with no live session", async () => {
    // Unlike the silent cold-load probe (which falls back to the empty
    // state on the same guard, see the "KtGraph cold rehydration" describe
    // block), a user explicitly clicking "Build code graph" with no live
    // session must see why and a way forward. It used to say "Graph
    // analysis failed" with a Re-analyze button that repeated the error.
    renderWithProviders(<KtGraph />);

    await userEvent.click(await screen.findByTestId("codegraph-generate"));

    expect(
      await screen.findByText("CODEGRAPH$NEEDS_CONVERSATION"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("codegraph-open-workspace")).toBeInTheDocument();
    expect(screen.queryByText("CODEGRAPH$FAILED")).not.toBeInTheDocument();
    expect(runAnalysis).not.toHaveBeenCalled();
  });

  it("opens a workspace for the repository and builds once the workspace reaches the page", async () => {
    createConversationMock.mockResolvedValue({
      conversation_id: "c1",
      session_api_key: null,
      url: null,
    });
    waitForWorkspaceReadyMock.mockResolvedValue({ conversation_id: "c1" });
    vi.mocked(runAnalysis).mockReturnValue(new Promise(() => {}));
    renderWithProviders(<KtGraph />);
    await userEvent.click(await screen.findByTestId("codegraph-generate"));

    await userEvent.click(
      await screen.findByTestId("codegraph-open-workspace"),
    );
    expect(
      await screen.findByText("CODEGRAPH$OPENING_WORKSPACE"),
    ).toBeInTheDocument();
    // What the Knowledge rehydration does once the new workspace is listed.
    act(() => {
      const entry = useKnowledgeStore.getState().byRepositoryId[REPOSITORY_ID]!;
      useKnowledgeStore.setState({
        byRepositoryId: {
          [REPOSITORY_ID]: {
            ...entry,
            conversationUrl: "http://localhost:18000/api/conversations/c1",
            sessionApiKey: "session",
          },
        },
      });
    });

    await waitFor(() => expect(runAnalysis).toHaveBeenCalledTimes(1));
    expect(createConversationMock).toHaveBeenCalledTimes(1);
    expect(createConversationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: expect.objectContaining({
          name: "acme/api",
          branch: "main",
        }),
      }),
    );
  });

  it("says why the workspace could not open and lets the user try again", async () => {
    createConversationMock.mockRejectedValueOnce(new Error("quota reached"));
    renderWithProviders(<KtGraph />);
    await userEvent.click(await screen.findByTestId("codegraph-generate"));

    await userEvent.click(
      await screen.findByTestId("codegraph-open-workspace"),
    );

    expect(await screen.findByText("quota reached")).toBeInTheDocument();
    expect(screen.getByTestId("codegraph-open-workspace")).toBeInTheDocument();
  });

  it("persists a snapshot pointer once the analysis's Storage mirror lands", async () => {
    vi.mocked(resolvePersistenceIds).mockResolvedValue({
      workspaceId: "real-ws-id",
      repositoryUuid: "real-repo-uuid",
    });
    useKnowledgeStore.setState((current) => ({
      byRepositoryId: {
        [REPOSITORY_ID]: {
          ...current.byRepositoryId[REPOSITORY_ID],
          conversationUrl: "http://agent.test/conversations/1",
          sessionApiKey: "key",
        },
      },
    }));

    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1")],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const meta: CodeGraphMeta = {
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 1,
      symbolCount: 1,
      languages: [],
      frameworks: [],
    };
    vi.mocked(runAnalysis).mockResolvedValue({
      meta,
      root: rootLevel,
      loadLevel: async () => null,
      loadSearchIndex: async () => [],
      readSource: async () => null,
      storageMirrored: true,
    });

    renderWithProviders(<KtGraph />);

    await userEvent.click(await screen.findByTestId("codegraph-generate"));

    await waitFor(() =>
      expect(codegraphPersistenceRepository.saveSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: "real-ws-id",
          repositoryUuid: "real-repo-uuid",
          commitSha: COMMIT,
        }),
      ),
    );
  });

  it("does not apply another workspace's pin to a repository checked out somewhere else", () => {
    // Simulates a stale-banner rebuild that already happened under one
    // workspace's checkout of this repository (WORKSPACE_ID), which left a
    // pin from COMMIT -> HEAD for that workspace only.
    const HEAD = "fedcba0987654321";
    useCodeGraphStore
      .getState()
      .pinCommit(WORKSPACE_ID, REPOSITORY_ID, { from: COMMIT, to: HEAD });

    // A different workspace (e.g. a second conversation against the same
    // repository) whose own Docs snapshot happens to carry the exact same
    // commit must not be redirected by the first workspace's pin -- it was
    // never analyzed under that workspace's checkout.
    const OTHER_WORKSPACE_ID = "/workspace/api-2";
    act(() => {
      useKnowledgeStore.setState((current) => ({
        byRepositoryId: {
          [REPOSITORY_ID]: {
            ...current.byRepositoryId[REPOSITORY_ID],
            snapshot: {
              ...current.byRepositoryId[REPOSITORY_ID].snapshot,
              localPath: OTHER_WORKSPACE_ID,
            },
          },
        },
      }));
    });

    renderWithProviders(<KtGraph />);

    expect(
      screen.getByText(`acme/api@${COMMIT.slice(0, 7)}`, { exact: false }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(`acme/api@${HEAD.slice(0, 7)}`, { exact: false }),
    ).not.toBeInTheDocument();
  });

  it("keeps the existing graph on screen when a forced rebuild to a new HEAD commit fails", async () => {
    const HEAD = "fedcba0987654321";
    useKnowledgeStore.setState((current) => ({
      byRepositoryId: {
        [REPOSITORY_ID]: {
          ...current.byRepositoryId[REPOSITORY_ID],
          conversationUrl: "http://agent.test/conversations/1",
          sessionApiKey: "key",
        },
      },
    }));
    vi.mocked(resolveHeadCommitSha).mockResolvedValue(HEAD);
    vi.mocked(runAnalysis).mockRejectedValue(new Error("sandbox timed out"));

    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1")],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const handle: AnalysisHandle = {
      meta: {
        workspaceId: WORKSPACE_ID,
        repositoryId: REPOSITORY_ID,
        commitSha: COMMIT,
        generatedAt: "2026-01-01T00:00:00.000Z",
        fileCount: 1,
        symbolCount: 1,
        languages: [],
        frameworks: [],
      },
      root: rootLevel,
      loadLevel: async () => null,
      loadSearchIndex: async () => [],
      readSource: async () => null,
    };

    const oldKey = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setReady(oldKey, handle);

    renderWithProviders(<KtGraph />);

    expect(
      await screen.findByTestId("codegraph-stale-banner"),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("codegraph-reanalyze"));

    await waitFor(() => expect(runAnalysis).toHaveBeenCalledTimes(1));

    // The rebuild targeted the new HEAD and failed -- the graph that was
    // already valid and on screen must survive that, not be replaced by a
    // full error screen.
    await waitFor(() => {
      expect(useCodeGraphStore.getState().byKey[oldKey]?.status).toBe("ready");
      expect(useCodeGraphStore.getState().byKey[oldKey]?.rebuilding).toBe(
        false,
      );
    });
    expect(screen.getByTestId("codegraph-breadcrumbs")).toHaveTextContent(
      "CODEGRAPH$SYSTEM_ROOT",
    );
    // ...but the failure is said: a failed Re-analyze used to look exactly
    // like one that worked.
    expect(screen.getByTestId("codegraph-rebuild-failed")).toHaveTextContent(
      "sandbox timed out",
    );
    expect(screen.queryByText("CODEGRAPH$FAILED")).not.toBeInTheDocument();
    // The failed, retargeted attempt leaves no orphaned store entry and no
    // premature pin to a commit that was never actually analyzed.
    const newKey = codeGraphKey(WORKSPACE_ID, REPOSITORY_ID, HEAD);
    expect(useCodeGraphStore.getState().byKey[newKey]).toBeUndefined();
    expect(
      useCodeGraphStore.getState().pinnedCommitByWorkspaceRepo[
        pinKey(WORKSPACE_ID, REPOSITORY_ID)
      ],
    ).toBeUndefined();
  });

  it("fetches the search index once even when the user types before the first fetch resolves", async () => {
    const meta: CodeGraphMeta = {
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 1,
      symbolCount: 1,
      languages: [],
      frameworks: [],
    };
    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1")],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    let resolveLoad: ((entries: SearchEntry[]) => void) | undefined;
    const loadSearchIndex = vi.fn(
      () =>
        new Promise<SearchEntry[]>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    const handle: AnalysisHandle = {
      meta,
      root: rootLevel,
      loadLevel: async () => null,
      loadSearchIndex,
      readSource: async () => null,
    };

    const key = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setReady(key, handle);

    renderWithProviders(<KtGraph />);

    const user = userEvent.setup();
    const search = await screen.findByTestId("codegraph-search");
    await user.type(search, "sub");

    expect(loadSearchIndex).toHaveBeenCalledTimes(1);
    resolveLoad?.([]);
  });

  it("fetches a level shard once, shows progress meanwhile, and says so with a retry when it cannot be read", async () => {
    const meta: CodeGraphMeta = {
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 1,
      symbolCount: 1,
      languages: [],
      frameworks: [],
    };
    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1", { name: "Payments", childCount: 3 })],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    // The first fetch stays pending until the test releases it, so every
    // extra click lands while it is still in flight — exactly what a real
    // double click on the canvas produces (single + double click handlers).
    let release: (level: CodeGraphLevelPayload | null) => void = () => {};
    const loadLevel = vi.fn(
      () =>
        new Promise<CodeGraphLevelPayload | null>((resolve) => {
          release = resolve;
        }),
    );
    const handle: AnalysisHandle = {
      meta,
      root: rootLevel,
      loadLevel,
      loadSearchIndex: async () => [],
      readSource: async () => null,
    };

    const key = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setReady(key, handle);
    useCodeGraphStore.getState().selectNode(key, "sub1");

    renderWithProviders(<KtGraph />);

    const user = userEvent.setup();
    const drill = await screen.findByTestId("codegraph-drill-down");
    await user.click(drill);
    await user.click(drill);
    await user.click(drill);

    expect(loadLevel).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("codegraph-level-loading")).toBeInTheDocument();
    expect(
      screen.queryByTestId("codegraph-level-error"),
    ).not.toBeInTheDocument();

    release(null);

    // Route tests render bare i18n keys; the interpolated node name is
    // covered by the toolbar's own test.
    expect(
      await screen.findByTestId("codegraph-level-error"),
    ).toHaveTextContent("CODEGRAPH$LEVEL_LOAD_FAILED");
    expect(
      screen.queryByTestId("codegraph-level-loading"),
    ).not.toBeInTheDocument();
    // Still on the system view — a failed drill must not navigate.
    expect(screen.getByTestId("codegraph-breadcrumbs")).not.toHaveTextContent(
      "Payments",
    );

    await user.click(screen.getByTestId("codegraph-level-retry"));
    expect(loadLevel).toHaveBeenCalledTimes(2);
    expect(loadLevel).toHaveBeenLastCalledWith("sub1");
    expect(
      screen.queryByTestId("codegraph-level-error"),
    ).not.toBeInTheDocument();

    release({
      parentId: "sub1",
      nodes: [node("leaf1", { level: "unit", type: "function" })],
      edges: [],
      crumbs: [
        { id: null, name: "System" },
        { id: "sub1", name: "Payments" },
      ],
    });
    await waitFor(() => {
      expect(screen.getByTestId("codegraph-breadcrumbs")).toHaveTextContent(
        "Payments",
      );
    });
  });

  it("does not snap back to a stale drill-down once the user has already navigated elsewhere", async () => {
    // Regression: `drillDown`'s success path used to call `navigateTo`
    // unconditionally once its fetch resolved, with no check for whether the
    // user was still where they started. Reproduces the race by drilling
    // into "sub1" (a slow fetch this test controls) and then, while that
    // fetch is still in flight, drilling into the sibling "sub2" (a fast
    // fetch) instead -- the same shape as the sibling's own guard on
    // `failLevel` already exists for the error path.
    const meta: CodeGraphMeta = {
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 1,
      symbolCount: 1,
      languages: [],
      frameworks: [],
    };
    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [
        node("sub1", { name: "Payments", childCount: 1 }),
        node("sub2", { name: "Billing", childCount: 1 }),
      ],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const sub1Level: CodeGraphLevelPayload = {
      parentId: "sub1",
      nodes: [node("leaf1", { level: "unit", type: "function" })],
      edges: [],
      crumbs: [
        { id: null, name: "System" },
        { id: "sub1", name: "Payments" },
      ],
    };
    const sub2Level: CodeGraphLevelPayload = {
      parentId: "sub2",
      nodes: [node("leaf2", { level: "unit", type: "function" })],
      edges: [],
      crumbs: [
        { id: null, name: "System" },
        { id: "sub2", name: "Billing" },
      ],
    };
    let sub1Promise: Promise<CodeGraphLevelPayload | null> =
      Promise.resolve(null);
    let releaseSub1: (level: CodeGraphLevelPayload | null) => void = () => {};
    const loadLevel = vi.fn((parentId: string) => {
      if (parentId === "sub1") {
        sub1Promise = new Promise((resolve) => {
          releaseSub1 = resolve;
        });
        return sub1Promise;
      }
      if (parentId === "sub2") return Promise.resolve(sub2Level);
      return Promise.resolve(null);
    });
    const handle: AnalysisHandle = {
      meta,
      root: rootLevel,
      loadLevel,
      loadSearchIndex: async () => [],
      readSource: async () => null,
    };

    const key = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setReady(key, handle);
    useCodeGraphStore.getState().selectNode(key, "sub1");

    renderWithProviders(<KtGraph />);

    const user = userEvent.setup();
    await user.click(await screen.findByTestId("codegraph-drill-down"));
    expect(loadLevel).toHaveBeenCalledWith("sub1");

    // Still on the system view -- "sub1"'s fetch hasn't resolved yet -- so
    // sub2 is still selectable. This is the same kind of interleaving a
    // second real click, or a search result, could trigger.
    await act(async () => {
      useCodeGraphStore.getState().selectNode(key, "sub2");
    });
    await user.click(await screen.findByTestId("codegraph-drill-down"));

    await waitFor(() => {
      expect(screen.getByTestId("codegraph-breadcrumbs")).toHaveTextContent(
        "Billing",
      );
    });

    // The stale "sub1" fetch finally resolves. It must not yank the view
    // back to "Payments" out from under the user.
    releaseSub1(sub1Level);
    await act(async () => {
      await sub1Promise;
    });

    expect(screen.getByTestId("codegraph-breadcrumbs")).toHaveTextContent(
      "Billing",
    );
    expect(screen.getByTestId("codegraph-breadcrumbs")).not.toHaveTextContent(
      "Payments",
    );
    expect(useCodeGraphStore.getState().byKey[key]?.currentParentId).toBe(
      "sub2",
    );
    // The stale fetch's result is still cached, just not navigated to.
    expect(useCodeGraphStore.getState().byKey[key]?.levels.sub1).toEqual(
      sub1Level,
    );
  });

  it("leaves the search box and selection untouched when a search result's level fails to load", async () => {
    // Regression: `selectSearchResult` used to call `selectNode` and clear
    // the search query unconditionally after awaiting `drillDown`, even when
    // that drill failed (a real fetch/storage error) and never navigated
    // anywhere -- silently pointing `selectedNodeId` at a node the open level
    // doesn't contain (so no details panel opens) while also clearing the
    // query text, leaving the user with no visible feedback and no easy way
    // to retry the same search.
    const meta: CodeGraphMeta = {
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 1,
      symbolCount: 1,
      languages: [],
      frameworks: [],
    };
    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1", { childCount: 1 })],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const searchIndex: SearchEntry[] = [
      {
        id: "leaf1",
        name: "leaf1",
        type: "function",
        filePath: "",
        parentId: "sub1",
        level: "unit",
      },
    ];
    const handle: AnalysisHandle = {
      meta,
      root: rootLevel,
      loadLevel: async () => null,
      loadSearchIndex: async () => searchIndex,
      readSource: async () => null,
    };

    const key = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setReady(key, handle);

    renderWithProviders(<KtGraph />);

    const user = userEvent.setup();
    const search = await screen.findByTestId("codegraph-search");
    await user.type(search, "leaf1");

    const results = await screen.findByTestId("codegraph-search-results");
    await user.click(within(results).getByText("leaf1"));

    expect(
      await screen.findByTestId("codegraph-level-error"),
    ).toBeInTheDocument();
    // Nothing was selected -- the drill never reached "sub1" -- so no
    // details panel opens for an id the open (root) level doesn't contain.
    expect(
      screen.queryByTestId("codegraph-node-details"),
    ).not.toBeInTheDocument();
    // The query is still there, so the user can see what they searched for
    // and retry once the underlying failure clears, instead of the box
    // silently going blank.
    expect(search).toHaveValue("leaf1");
  });

  it("does not carry a type filter from one level onto another", async () => {
    const meta: CodeGraphMeta = {
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 1,
      symbolCount: 1,
      languages: [],
      frameworks: [],
    };
    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1", { name: "Payments", childCount: 2 })],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const childLevel: CodeGraphLevelPayload = {
      parentId: "sub1",
      nodes: [
        node("file1", { level: "unit", type: "file", name: "charge.ts" }),
        node("dir1", { level: "unit", type: "folder", name: "helpers" }),
      ],
      edges: [],
      crumbs: [
        { id: null, name: "System" },
        { id: "sub1", name: "Payments" },
      ],
    };
    const handle: AnalysisHandle = {
      meta,
      root: rootLevel,
      loadLevel: async (parentId) => (parentId === "sub1" ? childLevel : null),
      loadSearchIndex: async () => [],
      readSource: async () => null,
    };

    const key = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setReady(key, handle);
    useCodeGraphStore.getState().selectNode(key, "sub1");

    renderWithProviders(<KtGraph />);

    const user = userEvent.setup();
    await user.click(await screen.findByTestId("codegraph-drill-down"));
    await waitFor(() => {
      expect(screen.getByTestId("codegraph-breadcrumbs")).toHaveTextContent(
        "Payments",
      );
    });

    // Hide "file" inside the folder level.
    const filtersToggle = screen.getByTestId("codegraph-filters-toggle");
    await user.click(filtersToggle);
    await user.click(
      within(screen.getByTestId("codegraph-filters")).getByRole("button", {
        name: "file",
      }),
    );
    expect(filtersToggle).toHaveTextContent("1");
    expect(screen.getByTestId("codegraph-node-count")).toHaveTextContent(
      "CODEGRAPH$NODES_FILTERED",
    );

    // Back on the system level there is nothing hidden: no badge, a plain
    // count, and only this level's own type in the panel.
    await user.click(screen.getByTestId("codegraph-back"));
    await waitFor(() => {
      expect(screen.getByTestId("codegraph-breadcrumbs")).not.toHaveTextContent(
        "Payments",
      );
    });
    expect(
      screen.getByTestId("codegraph-filters-toggle"),
    ).not.toHaveTextContent("1");
    expect(screen.getByTestId("codegraph-node-count")).toHaveTextContent(
      "CODEGRAPH$NODES",
    );
    expect(screen.getByTestId("codegraph-node-count")).not.toHaveTextContent(
      "CODEGRAPH$NODES_FILTERED",
    );
    const panel = screen.getByTestId("codegraph-filters");
    expect(
      within(panel).getByRole("button", { name: "service" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(panel).queryByRole("button", { name: "file" }),
    ).not.toBeInTheDocument();
  });

  it("colors the analysis-failed icon with a real design-system token", async () => {
    const key = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    useCodeGraphStore.getState().setError(key, "analysis: boom");

    const { container } = renderWithProviders(<KtGraph />);

    await screen.findByText("analysis: boom");
    // `--danger-500` is not a token this app defines (the real one is
    // `--error-500`, used everywhere else on this page); referencing it left
    // the icon uncolored.
    expect(container.querySelector('[class*="--error-500"]')).not.toBeNull();
    expect(container.querySelector('[class*="--danger-500"]')).toBeNull();
  });

  it("announces the analyzing and failed states to screen readers", async () => {
    // Neither status region had a live-region role, unlike the toolbar's own
    // level-loading indicator (`role="status"`) and the canvas's own layout
    // failure (`role="alert"`) — a screen reader user got no announcement
    // when analysis started or failed.
    useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });

    renderWithProviders(<KtGraph />);

    expect(await screen.findByRole("status")).toHaveTextContent(
      "CODEGRAPH$ANALYZING",
    );

    const key = codeGraphKey(WORKSPACE_ID, REPOSITORY_ID, COMMIT);
    useCodeGraphStore.getState().setError(key, "analysis: boom");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "CODEGRAPH$FAILED",
    );
  });

  it("announces a reduced analysis to screen readers", async () => {
    // Unlike the stale banner right above it, this notice had no ARIA role at
    // all -- a screen reader user had no way to learn the graph only covers
    // part of the repository unless they happened to read the muted text.
    const key = useCodeGraphStore.getState().start({
      workspaceId: WORKSPACE_ID,
      repositoryId: REPOSITORY_ID,
      commitSha: COMMIT,
    });
    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1")],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    useCodeGraphStore.getState().setReady(key, {
      meta: {
        workspaceId: WORKSPACE_ID,
        repositoryId: REPOSITORY_ID,
        commitSha: COMMIT,
        generatedAt: "2026-01-01T00:00:00.000Z",
        fileCount: 1,
        symbolCount: 1,
        languages: [],
        frameworks: [],
        reducedAnalysis: true,
        skippedFileCount: 42,
      },
      root: rootLevel,
      loadLevel: async () => null,
      loadSearchIndex: async () => [],
      readSource: async () => null,
    });

    renderWithProviders(<KtGraph />);

    const notice = await screen.findByText("CODEGRAPH$REDUCED");
    expect(notice).toHaveAttribute("role", "status");
  });
});

describe("KtGraph cold rehydration", () => {
  const COLD_REPOSITORY_ID = "acme/docs@main";
  const COLD_COMMIT = "1122334455667788";

  beforeEach(() => {
    useParamsMock.mockReturnValue({
      repositoryId: encodeURIComponent(COLD_REPOSITORY_ID),
    } as never);
    // A cold-rehydrated (Supabase) Docs entry has real content but no
    // `localPath` and no live session -- see kt-repository.tsx's
    // `tryColdRehydration`.
    useKnowledgeStore.setState({
      byRepositoryId: {
        [COLD_REPOSITORY_ID]: {
          snapshot: {
            repositoryId: COLD_REPOSITORY_ID,
            owner: "acme",
            repo: "docs",
            branch: "main",
            commitSha: COLD_COMMIT,
            localPath: "",
          },
          conversationUrl: null,
          sessionApiKey: null,
          status: "ready",
          progress: null,
          lastNonTerminalStatus: null,
          knowledge,
          error: null,
          qualityFlags: [],
          refreshCadence: "manual",
        },
      },
    });
    useCodeGraphStore.setState({
      byKey: {},
      handles: {},
      pinnedCommitByWorkspaceRepo: {},
    });
  });

  afterEach(() => {
    // Unmount before clearing the store: `useKnowledgeRehydration` treats a
    // store clear on an already-mounted, still-`hasEntry` route as "the
    // entry just disappeared, try a fresh cold-rehydration attempt" -- with
    // the previous test's `resolveOrgIdWithStatus`/`findRepositoryUuid`
    // mocks still in place (this file's own `vi.clearAllMocks()` below
    // clears call history, not the resolved-value implementation), that
    // stray attempt's calls can land during the *next* test instead,
    // confirmed by reproduction (`findRepositoryUuid` seen called with a
    // stale "org-1" from a prior test while asserting the INC-8 case below
    // never calls it at all). Unmounting first lets the effect's own
    // cleanup (`cancelled = true`) suppress that stray attempt entirely.
    cleanup();
    useKnowledgeStore.setState({ byRepositoryId: {} });
    useCodeGraphStore.setState({
      byKey: {},
      handles: {},
      pinnedCommitByWorkspaceRepo: {},
    });
    vi.clearAllMocks();
  });

  it("renders a graph that was already generated elsewhere instead of showing the empty state", async () => {
    vi.mocked(resolveOrgIdWithStatus).mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    vi.mocked(findRepositoryUuid).mockResolvedValue("repo-uuid-1");
    vi.mocked(
      codegraphPersistenceRepository.findSnapshotWorkspaceId,
    ).mockResolvedValue("real-workspace-1");

    const meta: CodeGraphMeta = {
      workspaceId: "real-workspace-1",
      repositoryId: COLD_REPOSITORY_ID,
      commitSha: COLD_COMMIT,
      generatedAt: "2026-01-01T00:00:00.000Z",
      fileCount: 4,
      symbolCount: 2,
      languages: [],
      frameworks: [],
    };
    const rootLevel: CodeGraphLevelPayload = {
      parentId: null,
      nodes: [node("sub1")],
      edges: [],
      crumbs: [{ id: null, name: "System" }],
    };
    const handle: AnalysisHandle = {
      meta,
      root: rootLevel,
      loadLevel: async () => null,
      loadSearchIndex: async () => [],
      readSource: async () => null,
    };
    vi.mocked(openExistingAnalysis).mockResolvedValue(handle);

    renderWithProviders(<KtGraph />);

    expect(
      await screen.findByTestId("codegraph-breadcrumbs"),
    ).toHaveTextContent("CODEGRAPH$SYSTEM_ROOT");

    expect(findRepositoryUuid).toHaveBeenCalledWith(
      "org-1",
      "acme",
      "docs",
      undefined,
    );
    expect(
      codegraphPersistenceRepository.findSnapshotWorkspaceId,
    ).toHaveBeenCalledWith("repo-uuid-1", COLD_COMMIT);
    expect(openExistingAnalysis).toHaveBeenCalledWith(
      expect.objectContaining({
        storageIds: {
          workspaceId: "real-workspace-1",
          repositoryUuid: "repo-uuid-1",
        },
      }),
    );
  });

  it('falls back to the empty "Build code graph" state instead of getting stuck on "analyzing" when openExistingAnalysis throws', async () => {
    // `openExistingAnalysis` can throw synchronously (no live backend/session
    // and the Storage fast path missed) instead of resolving null. Before
    // this was guarded, the auto-check effect's unhandled rejection left the
    // store on "analyzing" forever instead of falling through to the guard
    // below it.
    vi.mocked(resolveOrgIdWithStatus).mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    vi.mocked(findRepositoryUuid).mockResolvedValue("repo-uuid-1");
    vi.mocked(
      codegraphPersistenceRepository.findSnapshotWorkspaceId,
    ).mockResolvedValue("real-workspace-1");
    vi.mocked(openExistingAnalysis).mockRejectedValue(
      new Error("No backend is configured."),
    );

    renderWithProviders(<KtGraph />);

    // A `codegraph_snapshots` row exists for this commit (that's why the
    // cold-load probe fired at all), but its Storage mirror is unreadable
    // (e.g. an orphaned pointer to artifacts that were never uploaded) and
    // there is no live session to fall back to. This is a silent background
    // probe, not a user action, so it must not land on the dead-end "needs a
    // live workspace session" error -- it should look exactly like a commit
    // that was never analyzed, offering "Build code graph" again.
    await waitFor(() => expect(openExistingAnalysis).toHaveBeenCalled());
    expect(await screen.findByTestId("codegraph-generate")).toBeInTheDocument();
    expect(
      screen.queryByText("CODEGRAPH$NEEDS_CONVERSATION"),
    ).not.toBeInTheDocument();
  });

  it("keeps showing the empty state, not an error, when no prior snapshot exists for this commit", async () => {
    vi.mocked(resolveOrgIdWithStatus).mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    vi.mocked(findRepositoryUuid).mockResolvedValue("repo-uuid-1");
    vi.mocked(
      codegraphPersistenceRepository.findSnapshotWorkspaceId,
    ).mockResolvedValue(null);

    renderWithProviders(<KtGraph />);

    expect(await screen.findByTestId("codegraph-generate")).toBeInTheDocument();
    expect(openExistingAnalysis).not.toHaveBeenCalled();
  });

  it("shows an honest error instead of the empty 'no graph yet' state when the org lookup itself fails (INC-8)", async () => {
    // `resolveOrgIdWithStatus` reports `hadError: true` for a real lookup
    // failure (e.g. INC-8's transient PostgREST rejection), as opposed to a
    // legitimate "no org yet" `null`. Before this was distinguished, a
    // failure here looked byte-for-byte identical to "no graph has ever been
    // built for this commit" -- even when one actually exists in Storage.
    vi.mocked(resolveOrgIdWithStatus).mockResolvedValue({
      orgId: null,
      hadError: true,
    });

    renderWithProviders(<KtGraph />);

    expect(
      await screen.findByText(I18nKey.CODEGRAPH$COLD_LOAD_ERROR),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("codegraph-generate")).not.toBeInTheDocument();
    expect(findRepositoryUuid).not.toHaveBeenCalled();
  });

  it("retries the org lookup and proceeds normally once the transient error clears", async () => {
    vi.mocked(resolveOrgIdWithStatus).mockResolvedValueOnce({
      orgId: null,
      hadError: true,
    });
    vi.mocked(findRepositoryUuid).mockResolvedValue("repo-uuid-1");
    vi.mocked(
      codegraphPersistenceRepository.findSnapshotWorkspaceId,
    ).mockResolvedValue(null);

    renderWithProviders(<KtGraph />);

    await screen.findByText(I18nKey.CODEGRAPH$COLD_LOAD_ERROR);

    vi.mocked(resolveOrgIdWithStatus).mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    await userEvent.click(screen.getByTestId("codegraph-cold-load-retry"));

    expect(await screen.findByTestId("codegraph-generate")).toBeInTheDocument();
    expect(
      screen.queryByText(I18nKey.CODEGRAPH$COLD_LOAD_ERROR),
    ).not.toBeInTheDocument();
    expect(
      vi.mocked(resolveOrgIdWithStatus).mock.calls.length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("does not fire a second concurrent cold-load lookup when the knowledge store emits a new object reference for the same repo before the first lookup settles", async () => {
    vi.mocked(resolveOrgIdWithStatus).mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    vi.mocked(findRepositoryUuid).mockResolvedValue("repo-uuid-1");
    let releaseSnapshotLookup: ((value: string | null) => void) | undefined;
    vi.mocked(
      codegraphPersistenceRepository.findSnapshotWorkspaceId,
    ).mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseSnapshotLookup = resolve;
        }),
    );

    renderWithProviders(<KtGraph />);

    // Let the first two (already-mocked-immediate) lookups in the async
    // chain settle, landing it on the still-pending `findSnapshotWorkspaceId`
    // call — the in-flight window this cold-load effect spends before it
    // ever touches the CodeGraph store.
    await waitFor(() => expect(findRepositoryUuid).toHaveBeenCalled());

    // A knowledge store update unrelated to anything this effect reads (e.g.
    // the polling metadata every other consumer of this same entry churns)
    // hands the selector a brand-new object for the same repository, while
    // the CodeGraph store still has no entry for this key.
    act(() => {
      useKnowledgeStore.setState((current) => ({
        byRepositoryId: {
          ...current.byRepositoryId,
          [COLD_REPOSITORY_ID]: {
            ...current.byRepositoryId[COLD_REPOSITORY_ID],
          },
        },
      }));
    });

    act(() => {
      releaseSnapshotLookup?.(null);
    });

    await screen.findByTestId("codegraph-generate");
    // Give any duplicate in-flight chain a chance to also call through.
    await new Promise((resolve) => setTimeout(resolve, 0));

    // This effect always calls `findRepositoryUuid` with 4 arguments
    // (orgId, owner, repo, localPath-or-undefined). `findRepositoryUuid` is
    // not asserted on by raw call count: it is also called, independently of
    // this effect and with a different argument shape, by
    // `useKnowledgeRehydration`'s own (unrelated) cold-rehydration path.
    // Filtering by this effect's own call shape keeps the assertion specific
    // to it regardless of what else legitimately calls the same mocked
    // function.
    const callsFromThisEffect = vi
      .mocked(findRepositoryUuid)
      .mock.calls.filter((call) => call.length === 4);
    expect(callsFromThisEffect).toHaveLength(1);
    expect(
      codegraphPersistenceRepository.findSnapshotWorkspaceId,
    ).toHaveBeenCalledTimes(1);
  });
});

describe("KtGraph deep link on a cold store", () => {
  const COLD_REPOSITORY_ID = "acme/docs@main";
  const COLD_COMMIT = "1122334455667788";

  beforeEach(() => {
    useParamsMock.mockReturnValue({
      repositoryId: encodeURIComponent(COLD_REPOSITORY_ID),
    } as never);
    // A reload / bookmark of the CodeGraph tab: nothing in memory yet, but
    // the repository has a completed generation persisted in Supabase.
    useKnowledgeStore.setState({ byRepositoryId: {} });
    useCodeGraphStore.setState({
      byKey: {},
      handles: {},
      pinnedCommitByWorkspaceRepo: {},
    });
  });

  afterEach(() => {
    useKnowledgeStore.setState({ byRepositoryId: {} });
    useCodeGraphStore.setState({
      byKey: {},
      handles: {},
      pinnedCommitByWorkspaceRepo: {},
    });
    vi.clearAllMocks();
  });

  it("rehydrates the persisted knowledge instead of asking to generate docs first", async () => {
    // `useKnowledgeRehydration`'s own cold-rehydration path and this page's
    // own cold-load effect both now go through `resolveOrgIdWithStatus` --
    // a real org id here lets `tryColdRehydration` reach
    // `getLatestGenerationForRepository` at all.
    vi.mocked(resolveOrgIdWithStatus).mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    vi.mocked(findRepositoryUuid).mockResolvedValue("repo-uuid-1");
    vi.mocked(
      knowledgePersistenceRepository.getLatestGenerationForRepository,
    ).mockResolvedValue({
      ...knowledge,
      repositoryId: COLD_REPOSITORY_ID,
      commitSha: COLD_COMMIT,
    });
    vi.mocked(
      codegraphPersistenceRepository.findSnapshotWorkspaceId,
    ).mockResolvedValue(null);

    renderWithProviders(<KtGraph />);

    // Loading, not the "generate docs first" empty state, while the lookup
    // is in flight — that state used to be committed on the first render.
    expect(screen.getByText(I18nKey.KT$STARTING)).toBeInTheDocument();
    expect(
      screen.queryByText(I18nKey.CODEGRAPH$NO_KNOWLEDGE),
    ).not.toBeInTheDocument();

    // Once hydrated the graph page itself renders (here: its own "no graph
    // for this commit yet" state, since no snapshot is stored).
    expect(await screen.findByTestId("codegraph-generate")).toBeInTheDocument();
    expect(
      screen.queryByText(I18nKey.CODEGRAPH$NO_KNOWLEDGE),
    ).not.toBeInTheDocument();
    expect(
      useKnowledgeStore.getState().byRepositoryId[COLD_REPOSITORY_ID]?.knowledge
        ?.commitSha,
    ).toBe(COLD_COMMIT);
  });

  it("falls back to the empty state only after the lookup found nothing", async () => {
    vi.mocked(resolveOrgIdWithStatus).mockResolvedValue({
      orgId: "org-1",
      hadError: false,
    });
    vi.mocked(findRepositoryUuid).mockResolvedValue(null);

    renderWithProviders(<KtGraph />);

    expect(
      await screen.findByText(I18nKey.CODEGRAPH$NO_KNOWLEDGE),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("codegraph-generate")).not.toBeInTheDocument();
  });
});
