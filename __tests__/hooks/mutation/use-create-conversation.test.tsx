import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import SettingsService from "#/api/settings-service/settings-service.api";
import { useCreateConversation } from "#/hooks/mutation/use-create-conversation";
import { SuggestedTask } from "#/utils/types";
import {
  getStoredConversationMetadata,
  removeStoredConversationMetadata,
} from "#/api/conversation-metadata-store";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";
import {
  readConversationListCache,
  writeConversationListCache,
} from "#/lib/conversation-list-cache";
import type { Settings } from "#/types/settings";

vi.mock("#/hooks/use-tracking", () => ({
  useTracking: () => ({
    trackConversationCreated: vi.fn(),
  }),
}));

// Repo launches resolve a stable per-repo folder against the agent-server's
// home dir and register it as a workspace; mock both service boundaries.
vi.mock("#/api/agent-server-home", () => ({
  resolveAbsoluteAgentServerPath: async (path: string) => `/home/u/${path}`,
}));
const { listWorkspacesMock, addWorkspacesMock } = vi.hoisted(() => ({
  listWorkspacesMock: vi.fn(),
  addWorkspacesMock: vi.fn(),
}));
vi.mock("#/api/workspaces-service/workspaces-service.api", () => ({
  __esModule: true,
  default: {
    listWorkspaces: (...args: unknown[]) => listWorkspacesMock(...args),
    addWorkspaces: (...args: unknown[]) => addWorkspacesMock(...args),
  },
}));
listWorkspacesMock.mockResolvedValue({ workspaces: [], workspaceParents: [] });
addWorkspacesMock.mockResolvedValue({ workspaces: [], workspaceParents: [] });

// The default→agent_settings downgrade is local-only (#1571 review); default
// to local so the existing (pre-review) assertions below are unaffected, and
// override per-test to exercise the cloud path.
interface MockActiveBackend {
  backend: { id: string; kind: "local" | "cloud" };
  orgId: string | null;
}
const mockUseActiveBackend = vi.fn<() => MockActiveBackend>(() => ({
  backend: { id: "local-1", kind: "local" },
  orgId: null,
}));
vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => mockUseActiveBackend(),
}));

// The hook stamps the active LLM profile onto the conversation (#1082).
// Mock it so the captured value is deterministic — the real hook fires a
// query the global MSW layer would answer non-deterministically under test
// timing.
const { useLlmProfilesMock } = vi.hoisted(() => ({
  useLlmProfilesMock: vi.fn(() => ({
    data: { active_profile: null as string | null },
  })),
}));
vi.mock("#/hooks/query/use-llm-profiles", () => ({
  useLlmProfiles: () => useLlmProfilesMock(),
}));

// The hook warms the agent-profiles cache; the launch path itself awaits the
// list via ensureQueryData (so it can't race a cold cache). Mock the hook to a
// no-op and drive launches through the service mock below.
vi.mock("#/hooks/query/use-agent-profiles", () => ({
  useAgentProfiles: () => ({ data: undefined }),
}));

// The launch path resolves the active AgentProfile by awaiting
// `AgentProfilesService.listProfiles` through the query cache (#3727).
// Default: no active profile, so a plain create stays on the legacy path.
const { listAgentProfilesMock } = vi.hoisted(() => ({
  listAgentProfilesMock: vi.fn(),
}));
vi.mock("#/api/agent-profiles-service/agent-profiles-service.api", () => ({
  __esModule: true,
  default: { listProfiles: listAgentProfilesMock },
  WELL_KNOWN_DEFAULT_AGENT_PROFILE_NAME: "default",
}));
listAgentProfilesMock.mockResolvedValue({
  profiles: [],
  active_agent_profile_id: null,
});

// LLM-profile service: real listProfiles calls (the llmProfileExists
// validation — see use-create-conversation.ts) so it can be asserted per-test.
// getProfile backs the subscription-detail fetch the same validation makes
// when a matched profile's `api_key_set` flag is not `true`.
const listLlmProfilesMock = vi.fn();
const getLlmProfileMock = vi.fn();
vi.mock("#/api/profiles-service/profiles-service.api", () => ({
  __esModule: true,
  default: {
    listProfiles: (...args: unknown[]) => listLlmProfilesMock(...args),
    getProfile: (...args: unknown[]) => getLlmProfileMock(...args),
  },
}));
listLlmProfilesMock.mockResolvedValue({ profiles: [], active_profile: null });
getLlmProfileMock.mockResolvedValue({ config: {} });

// The seeded `default` profile's agent_settings launch path (see
// use-create-conversation.ts) validates the account's global LLM the same
// way the named llm_profile_ref path already did (ed89a005) -- default to a
// usable LLM so tests that don't care about this specifically stay on their
// existing launch behavior, and override per-test to exercise the guard.
const getSettingsSpy = vi.spyOn(SettingsService, "getSettings");
getSettingsSpy.mockResolvedValue({
  llm_api_key_set: true,
  agent_settings: { llm: {} },
} as unknown as Settings);

describe("useCreateConversation", () => {
  afterEach(() => {
    // Restore the default (no active AgentProfile) so the overrides below
    // don't leak into the other create-call assertions.
    mockUseActiveBackend.mockReturnValue({
      backend: { id: "local-1", kind: "local" as const },
      orgId: null,
    });
    listAgentProfilesMock.mockReset();
    listAgentProfilesMock.mockResolvedValue({
      profiles: [],
      active_agent_profile_id: null,
    });
    listLlmProfilesMock.mockReset();
    listLlmProfilesMock.mockResolvedValue({
      profiles: [],
      active_profile: null,
    });
    getLlmProfileMock.mockReset();
    getLlmProfileMock.mockResolvedValue({ config: {} });
    useLlmProfilesMock.mockReturnValue({ data: { active_profile: null } });
    getSettingsSpy.mockReset();
    getSettingsSpy.mockResolvedValue({
      llm_api_key_set: true,
      agent_settings: { llm: {} },
    } as unknown as Settings);
    removeStoredConversationMetadata("conv-with-plugins");
    removeStoredConversationMetadata("conv-ref-stamp");
  });

  it("puts the new conversation at the top of this backend's list at once", async () => {
    const created = { id: "new", title: "Chat new" } as AppConversation;
    vi.spyOn(
      AgentServerConversationService,
      "createConversation",
    ).mockResolvedValue({
      id: "new",
      created_by_user_id: null,
      status: "READY",
      detail: null,
      app_conversation_id: "new",
      agent_server_url: "http://agent-server.local",
      request: {},
      created_at: "2026-12-21T10:00:00Z",
      updated_at: "2026-12-21T10:00:00Z",
      conversation: created,
    });
    const listKey = (backendId: string) => [
      "user",
      "conversations",
      "paginated",
      20,
      backendId,
      null,
    ];
    const old = { id: "old" } as AppConversation;
    const queryClient = new QueryClient();
    for (const backendId of ["local-1", "local-2"]) {
      queryClient.setQueryData(listKey(backendId), {
        pages: [
          { items: [old], next_page_id: "p2" },
          { items: [], next_page_id: null },
        ],
        pageParams: [undefined, "p2"],
      });
    }
    const scope = { backendId: "local-1", orgId: null, owner: "alice" };
    writeConversationListCache(scope, [old]);
    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({});

    const ids = (backendId: string) =>
      queryClient
        .getQueryData<{
          pages: { items: AppConversation[] }[];
        }>(listKey(backendId))
        ?.pages.map((page) => page.items.map((item) => item.id));
    expect(ids("local-1")).toEqual([["new", "old"], []]);
    expect(ids("local-2")).toEqual([["old"], []]);
    expect(
      readConversationListCache(scope)?.pages[0].items.map((item) => item.id),
    ).toEqual(["new", "old"]);
  });

  it("passes suggested tasks to the V1 create conversation API", async () => {
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        created_by_user_id: null,
        status: "READY",
        detail: null,
        app_conversation_id: null,
        agent_server_url: "http://agent-server.local",
        request: {
          initial_message: {
            role: "user",
            content: [{ type: "text", text: "Please address the comments" }],
          },
          processors: [],
          llm_model: null,
          selected_repository: null,
          selected_branch: null,
          git_provider: "github",
          suggested_task: null,
          title: null,
          trigger: null,
          pr_number: [],
          parent_conversation_id: null,
          agent_type: "default",
        },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    const suggestedTask: SuggestedTask = {
      git_provider: "github",
      issue_number: 42,
      repo: "owner/repo",
      title: "Resolve comments",
      task_type: "UNRESOLVED_COMMENTS",
    };

    await result.current.mutateAsync({
      query: "Please address the comments",
      repository: {
        name: "owner/repo",
        gitProvider: "github",
        branch: "main",
      },
      conversationInstructions: "Focus on review comments",
      suggestedTask,
    });

    await waitFor(() => {
      expect(createConversationSpy).toHaveBeenCalledWith({
        initialUserMsg: "Please address the comments",
        conversationInstructions: "Focus on review comments",
        plugins: undefined,
        metadata: {
          selected_repository: "owner/repo",
          selected_branch: "main",
          git_provider: "github",
        },
        workingDirOverride: "/home/u/workspace/project/repos/owner/repo",
        workspaceMode: "local_repo",
        parentConversationId: undefined,
        agentType: undefined,
      });
    });
  });

  it("saves a launched repo as a workspace named after the repo", async () => {
    // Arrange
    vi.spyOn(
      AgentServerConversationService,
      "createConversation",
    ).mockResolvedValue({
      id: "task-id",
      app_conversation_id: "conv-repo-ws",
      agent_server_url: "http://agent-server.local",
    } as never);
    addWorkspacesMock.mockClear();
    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    // Act
    await result.current.mutateAsync({
      query: "hi",
      repository: { name: "acme/app", gitProvider: "github" },
    });

    // Assert
    const path = "/home/u/workspace/project/repos/acme/app";
    expect(addWorkspacesMock).toHaveBeenCalledWith([
      { id: path, name: "app", path },
    ]);
  });

  it("launches a studio project in its own folder without saving it as a workspace", async () => {
    // @spec BF-409 — two Neo ME projects on one repository never share a checkout
    // Arrange
    const createSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-studio",
        agent_server_url: "http://agent-server.local",
      } as never);
    addWorkspacesMock.mockClear();
    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    // Act
    await result.current.mutateAsync({
      query: "hi",
      repository: { name: "acme/app", gitProvider: "github" },
      repositoryWorkspaceKey: "me_123",
    });

    // Assert
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        workingDirOverride: "/home/u/workspace/project/projects/me_123/acme/app",
        workspaceMode: "local_repo",
      }),
    );
    expect(addWorkspacesMock).not.toHaveBeenCalled();
  });

  it("warns when a GitHub repo is attached to a local conversation but no clone instruction could be built", async () => {
    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});
    vi.spyOn(
      AgentServerConversationService,
      "createConversation",
    ).mockResolvedValue({
      id: "task-id",
      app_conversation_id: "conv-1",
      agent_server_url: "http://agent-server.local",
    } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    // No local GitHub connection is configured in this test environment, so
    // `buildLocalGithubCloneInstructions` resolves to null (same as a real
    // session with a dead/disconnected GitHub OAuth per the standing
    // incident) -- the repo is attached via metadata but nothing will clone
    // it, and that gap must not stay silent.
    await result.current.mutateAsync({
      query: "hi",
      repository: {
        name: "owner/repo",
        gitProvider: "github",
        branch: "main",
      },
    });

    await waitFor(() => {
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        "[create-conversation] no clone instruction was sent for attached repository",
        "owner/repo",
        "-- local GitHub connection may be missing or its credential mint failed",
      );
    });

    consoleWarnSpy.mockRestore();
  });

  it("launches new local conversations from the active AgentProfile (#3727)", async () => {
    listAgentProfilesMock.mockResolvedValue({
      profiles: [],
      active_agent_profile_id: "profile-abc",
    });
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ query: "hello" });

    await waitFor(() => {
      // sandboxId is never passed; the active profile id rides as agentProfileId.
      const call = createConversationSpy.mock.lastCall;
      expect(call?.[0]?.sandboxId).toBeUndefined();
      expect(call?.[0]?.agentProfileId).toBe("profile-abc");
    });
  });

  it("awaits the profiles fetch so an early send still launches from the active profile", async () => {
    // A send fired before the home profiles query resolves must block on the
    // fetch, not fall through to the agent_settings path (#1571 review F2).
    let resolveList: (value: unknown) => void = () => {};
    listAgentProfilesMock.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);
    // Spies persist across tests in this file; drop earlier calls so the
    // not-yet-called assertion below sees only this launch.
    createConversationSpy.mockClear();

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    const pending = result.current.mutateAsync({ query: "hello" });
    expect(createConversationSpy).not.toHaveBeenCalled();

    resolveList({ profiles: [], active_agent_profile_id: "profile-late" });
    await pending;

    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBe("profile-late");
  });

  it("falls back to the agent_settings launch when the profiles fetch fails", async () => {
    listAgentProfilesMock.mockRejectedValue(new Error("not supported"));
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    // Resolves without stalling: the launch-path fetch is retry: false.
    await result.current.mutateAsync({ query: "hello" });

    // No profile tail — the create stays on the legacy agent_settings path.
    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBeUndefined();
  });

  it("invalidates the conversation list and start-tasks queries on success", async () => {
    vi.spyOn(
      AgentServerConversationService,
      "createConversation",
    ).mockResolvedValue({
      id: "task-id",
      created_by_user_id: null,
      status: "READY",
      detail: null,
      app_conversation_id: "conv-1",
      agent_server_url: "http://agent-server.local",
      request: {
        initial_message: null,
        processors: [],
        llm_model: null,
        selected_repository: null,
        selected_branch: null,
        git_provider: "github",
        suggested_task: null,
        title: null,
        trigger: null,
        pr_number: [],
        parent_conversation_id: null,
        agent_type: "default",
      },
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({});

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["user", "conversations"],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["start-tasks"],
      });
    });
  });

  it("persists explicitly-attached plugins (coordinates only) to conversation metadata at creation", async () => {
    vi.spyOn(
      AgentServerConversationService,
      "createConversation",
    ).mockResolvedValue({
      id: "task-id",
      created_by_user_id: null,
      status: "READY",
      detail: null,
      app_conversation_id: "conv-with-plugins",
      agent_server_url: "http://agent-server.local",
      request: {
        initial_message: null,
        processors: [],
        llm_model: null,
        selected_repository: null,
        selected_branch: null,
        git_provider: "github",
        suggested_task: null,
        title: null,
        trigger: null,
        pr_number: [],
        parent_conversation_id: null,
        agent_type: "default",
      },
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({
      plugins: [
        {
          source: "github:o/a",
          ref: null,
          repo_path: "plugins/a",
          parameters: { token: "secret" },
        },
      ],
    });

    await waitFor(() =>
      expect(
        getStoredConversationMetadata("conv-with-plugins")?.plugins,
      ).toEqual([{ source: "github:o/a", ref: null, repo_path: "plugins/a" }]),
    );
  });

  it("launches the seeded `default` profile via agent_settings so canvas enrichments survive", async () => {
    // The active profile IS the well-known default → it's the enriched baseline
    // (mirrors agent_settings), not a deliberate profile pick, so the launch
    // stays on the agent_settings path (no profile tail) even though its
    // llm_profile_ref resolves. Keeps <RUNTIME_SERVICES> and project skills,
    // which the profile-resolution path drops.
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-default",
          name: "default",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "gpt",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-default",
    });
    listLlmProfilesMock.mockResolvedValue({
      profiles: [{ name: "gpt" }],
      active_profile: "gpt",
    });
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ query: "hello" });

    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBeUndefined();
  });

  it("fails loudly instead of silently launching gpt-5.5/no-key when the seeded `default` profile's agent_settings has no usable LLM", async () => {
    // Regression: the seeded `default` profile launches via agent_settings
    // (see the test above), but unlike the named llm_profile_ref branch
    // (hardened by ed89a005) this path had no guard at all -- a conversation
    // could launch blind with the agent-server SDK's own bare default
    // (gpt-5.5, no key) and fail every turn with no visible error (TODO.txt
    // 2026-09 report).
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-default",
          name: "default",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "gpt",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-default",
    });
    getSettingsSpy.mockResolvedValue({
      llm_api_key_set: false,
      agent_settings: { llm: {} },
    } as unknown as Settings);
    const createConversationSpy = vi.spyOn(
      AgentServerConversationService,
      "createConversation",
    );
    createConversationSpy.mockClear();

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await expect(
      result.current.mutateAsync({ query: "hello" }),
    ).rejects.toThrow(/No LLM is configured/);
    expect(createConversationSpy).not.toHaveBeenCalled();
  });

  it("still launches the seeded `default` profile when its agent_settings LLM is subscription-backed (no key by design)", async () => {
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-default",
          name: "default",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "gpt",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-default",
    });
    getSettingsSpy.mockResolvedValue({
      llm_api_key_set: false,
      agent_settings: { llm: { auth_type: "subscription" } },
    } as unknown as Settings);
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ query: "hello" });

    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBeUndefined();
  });

  it("retries the LLM-profile fetch once before downgrading to agent_settings (transient network blip)", async () => {
    // A one-off failure on this fetch must not permanently strand the launch
    // on agent_settings, which has no API key at all for an account that only
    // ever configured an LLM via named profiles (TODO.txt 2026-09 report).
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-gemini",
          name: "Gemini launcher",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "gemini-default",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-gemini",
    });
    listLlmProfilesMock
      .mockRejectedValueOnce(new Error("network blip"))
      .mockResolvedValueOnce({
        profiles: [{ name: "gemini-default", api_key_set: true }],
        active_profile: "gemini-default",
      });
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })
          }
        >
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ query: "hello" });

    expect(listLlmProfilesMock).toHaveBeenCalledTimes(2);
    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBe("profile-gemini");
  });

  it("fails loudly instead of silently launching when no LLM is configured anywhere", async () => {
    // If the list genuinely loads and shows no profile with a key configured,
    // agent_settings has nothing to fall back to either -- launching would
    // silently create a conversation that fails every message with an opaque
    // litellm auth error instead of a clear, actionable message now.
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-gemini",
          name: "Gemini launcher",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "missing-ref",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-gemini",
    });
    listLlmProfilesMock.mockResolvedValue({
      profiles: [],
      active_profile: null,
    });
    const createConversationSpy = vi.spyOn(
      AgentServerConversationService,
      "createConversation",
    );
    // Spies persist across tests in this file; drop earlier calls so the
    // not-called assertion below sees only this launch attempt.
    createConversationSpy.mockClear();

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await expect(
      result.current.mutateAsync({ query: "hello" }),
    ).rejects.toThrow(/No LLM is configured/);
    expect(createConversationSpy).not.toHaveBeenCalled();
  });

  it("downgrades to agent_settings when the matched LLM profile has no key and isn't subscription-backed", async () => {
    // The ref existing in the list isn't enough -- a matched profile with
    // `api_key_set: false` and no subscription auth would otherwise launch
    // blind and fail its first turn with an opaque litellm auth error
    // (TODO.txt 2026-09 report).
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-gemini",
          name: "Gemini launcher",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "gemini-default",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-gemini",
    });
    listLlmProfilesMock.mockResolvedValue({
      profiles: [
        { name: "gemini-default", api_key_set: false },
        { name: "other-profile", api_key_set: true },
      ],
      active_profile: "other-profile",
    });
    getLlmProfileMock.mockResolvedValue({
      config: { auth_type: "api_key" },
    });
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ query: "hello" });

    expect(getLlmProfileMock).toHaveBeenCalledWith("gemini-default");
    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBeUndefined();
  });

  it("still launches from a matched LLM profile that is subscription-backed instead of key-backed", async () => {
    // A subscription profile has no `api_key_set` by design -- the fallback
    // above must not treat it as unusable just because the list flag reads
    // false.
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-chatgpt",
          name: "ChatGPT launcher",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "chatgpt-subscription",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-chatgpt",
    });
    listLlmProfilesMock.mockResolvedValue({
      profiles: [{ name: "chatgpt-subscription", api_key_set: false }],
      active_profile: "chatgpt-subscription",
    });
    getLlmProfileMock.mockResolvedValue({
      config: { auth_type: "subscription" },
    });
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ query: "hello" });

    expect(getLlmProfileMock).toHaveBeenCalledWith("chatgpt-subscription");
    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBe("profile-chatgpt");
  });

  it("keeps the profile path for an ACP `default` profile (agent_settings can't carry ACP config)", async () => {
    // The default→agent_settings shortcut is OpenHands-only: activation is
    // pointer-only, so global agent_settings is stale (still OpenHands) for an
    // active ACP profile — routing it via agent_settings would launch the wrong
    // agent. An ACP `default` must resolve server-side via agent_profile_id.
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-acp-default",
          name: "default",
          agent_kind: "acp",
          revision: 1,
          llm_profile_ref: null,
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-acp-default",
    });
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ query: "hello" });

    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBe("profile-acp-default");
    expect(call?.[0]?.agentProfileKind).toBe("acp");
  });

  it("launches the seeded `default` profile from its resolved id on cloud (no agent_settings fallback exists there) (#1571)", async () => {
    // The local-only downgrade exists to preserve canvas-only enrichments that
    // only ride the agent_settings path; cloud has no such payload, so the
    // seeded `default` must always launch via agent_profile_id there — a
    // downgrade there would send agent_profile_id: null and the conversation
    // would never get `launched_agent_profile` stamped.
    mockUseActiveBackend.mockReturnValue({
      backend: { id: "cloud-1", kind: "cloud" },
      orgId: null,
    });
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-default",
          name: "default",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "gpt",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-default",
    });
    listLlmProfilesMock.mockResolvedValue({
      profiles: [{ name: "gpt" }],
      active_profile: "gpt",
    });
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-1",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ query: "hello" });

    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBe("profile-default");
  });

  it("stamps the launched openhands profile's llm_profile_ref into conversation metadata (#1082)", async () => {
    // A named (non-default) profile launches via the profile path and runs its
    // own llm_profile_ref — which differs from the standalone active LLM
    // profile — so the switcher pill must name the ref, not the active profile.
    useLlmProfilesMock.mockReturnValue({
      data: { active_profile: "standalone-active" },
    });
    listAgentProfilesMock.mockResolvedValue({
      profiles: [
        {
          id: "profile-custom",
          name: "My Profile",
          agent_kind: "openhands",
          revision: 2,
          llm_profile_ref: "claude",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "profile-custom",
    });
    listLlmProfilesMock.mockResolvedValue({
      profiles: [{ name: "claude", api_key_set: true }],
      active_profile: "standalone-active",
    });
    const createConversationSpy = vi
      .spyOn(AgentServerConversationService, "createConversation")
      .mockResolvedValue({
        id: "task-id",
        app_conversation_id: "conv-ref-stamp",
        agent_server_url: "http://agent-server.local",
      } as never);

    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ query: "hello" });

    const call = createConversationSpy.mock.lastCall;
    expect(call?.[0]?.agentProfileId).toBe("profile-custom");
    await waitFor(() =>
      expect(
        getStoredConversationMetadata("conv-ref-stamp")?.active_profile,
      ).toBe("claude"),
    );
  });

  it("labels a conversation with the model chosen for it, not the account's", async () => {
    useLlmProfilesMock.mockReturnValue({
      data: { active_profile: "account-default" },
    });
    vi.spyOn(
      AgentServerConversationService,
      "createConversation",
    ).mockResolvedValue({
      id: "task-own-model",
      app_conversation_id: "conv-own-model",
      agent_server_url: "http://agent-server.local",
    } as never);
    const { result } = renderHook(() => useCreateConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({
      query: "hello",
      model: { mode: "manual", profile: "claude-haiku" },
    });

    await waitFor(() =>
      expect(
        getStoredConversationMetadata("conv-own-model")?.active_profile,
      ).toBe("claude-haiku"),
    );
  });
});
