import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "test-utils";

import { useActiveBackend } from "#/contexts/active-backend-context";
import { useActiveConversation } from "#/hooks/query/use-active-conversation";
import { useTaskPolling } from "#/hooks/query/use-task-polling";
import { useLocalGitInfo } from "#/hooks/query/use-local-git-info";
import { useUnifiedWebSocketStatus } from "#/hooks/use-unified-websocket-status";
import { useConversationWebSocket } from "#/contexts/conversation-websocket-context";
import { useSendMessage } from "#/hooks/use-send-message";
import { useUpdateConversationRepository } from "#/hooks/mutation/use-update-conversation-repository";
import { useHomeStore } from "#/stores/home-store";
import { useOptimisticUserMessageStore } from "#/stores/optimistic-user-message-store";
import { getStoredConversationMetadata } from "#/api/conversation-metadata-store";
import { mintLocalGithubCloneCredential } from "#/api/git-service/mint-local-github-clone-credential";
import { GitControlBar } from "#/components/features/chat/git-control-bar";
import { ScrollProvider } from "#/context/scroll-context";

// Holder so the OpenRepositoryModal mock can hand its `onLaunch` prop back
// to the test — the modal renders null but the parent's launch flow is the
// only way to drive handleLaunchRepository.
const mocks = vi.hoisted(() => ({
  modalLaunchHandler: {
    current: null as ((repo: unknown, branch: unknown) => void) | null,
  },
  useUserProviders: vi.fn(() => ({
    providers: [] as string[],
    isLoadingSettings: false,
    isGithubDisconnected: false,
  })),
  useConversationId: vi.fn(() => ({ conversationId: "test-conversation-id" })),
}));

vi.mock("#/hooks/use-user-providers", () => ({
  useUserProviders: () => mocks.useUserProviders(),
}));

vi.mock("#/hooks/use-conversation-id", () => ({
  useOptionalConversationId: () => ({ conversationId: "test-conversation-id" }),
  useConversationId: () => mocks.useConversationId(),
}));
vi.mock("#/contexts/active-backend-context");
vi.mock("#/hooks/query/use-active-conversation");
vi.mock("#/hooks/query/use-task-polling");
vi.mock("#/hooks/query/use-local-git-info");
vi.mock("#/hooks/use-unified-websocket-status");
vi.mock("#/contexts/conversation-websocket-context");
vi.mock("#/hooks/use-send-message");
vi.mock("#/hooks/mutation/use-update-conversation-repository");
vi.mock("#/stores/home-store");
vi.mock("#/stores/optimistic-user-message-store");
vi.mock("#/api/conversation-metadata-store");
vi.mock("#/api/git-service/mint-local-github-clone-credential");

vi.mock("#/components/features/chat/git-control-bar-repo-button", () => ({
  GitControlBarRepoButton: ({
    disabled,
    onClick,
  }: {
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button
      data-testid="git-control-bar-repo-button"
      type="button"
      data-disabled={String(!!disabled)}
      onClick={onClick}
    />
  ),
}));
vi.mock("#/components/features/chat/git-control-bar-branch-button", () => ({
  GitControlBarBranchButton: () => null,
}));
vi.mock("#/components/features/chat/git-control-bar-pull-button", () => ({
  GitControlBarPullButton: () => null,
}));
vi.mock("#/components/features/chat/git-control-bar-push-button", () => ({
  GitControlBarPushButton: () => null,
}));
vi.mock("#/components/features/chat/git-control-bar-pr-button", () => ({
  GitControlBarPrButton: () => null,
}));
vi.mock("#/components/features/chat/git-control-bar-tooltip-wrapper", () => ({
  GitControlBarTooltipWrapper: ({
    children,
    shouldShowTooltip,
    testId,
  }: {
    children: React.ReactNode;
    shouldShowTooltip?: boolean;
    testId?: string;
  }) => (
    <div
      data-testid={testId}
      data-should-show-tooltip={String(!!shouldShowTooltip)}
    >
      {children}
    </div>
  ),
}));
vi.mock("#/components/features/chat/open-repository-modal", () => ({
  OpenRepositoryModal: (props: {
    isOpen?: boolean;
    onLaunch?: (repo: unknown, branch: unknown) => void;
  }) => {
    mocks.modalLaunchHandler.current = props.onLaunch ?? null;
    return (
      <div
        data-testid="open-repository-modal"
        data-is-open={String(!!props.isOpen)}
      />
    );
  },
}));

const makeBackend = (kind: "local" | "cloud") => ({
  backend: {
    id: "backend-id",
    name: kind === "local" ? "Local" : "Cloud",
    host: "http://example.test",
    apiKey: "test-key",
    kind,
  },
  orgId: null,
});

describe("GitControlBar clone prompt format", () => {
  // Helper function that mirrors the logic in git-control-bar.tsx
  const generateClonePrompt = (
    fullName: string,
    gitProvider: string,
    branchName: string,
  ) => {
    const providerName =
      gitProvider.charAt(0).toUpperCase() + gitProvider.slice(1);
    return `Clone ${fullName} from ${providerName} and checkout branch ${branchName}.`;
  };

  it("should include GitHub in clone prompt for github provider", () => {
    const prompt = generateClonePrompt("user/repo", "github", "main");
    expect(prompt).toBe(
      "Clone user/repo from Github and checkout branch main.",
    );
  });

  it("should include GitLab in clone prompt for gitlab provider", () => {
    const prompt = generateClonePrompt("group/project", "gitlab", "develop");
    expect(prompt).toBe(
      "Clone group/project from Gitlab and checkout branch develop.",
    );
  });

  it("should handle different branch names", () => {
    const prompt = generateClonePrompt(
      "hieptl.developer-group/hieptl.developer-project",
      "gitlab",
      "add-batman-microagent",
    );
    expect(prompt).toBe(
      "Clone hieptl.developer-group/hieptl.developer-project from Gitlab and checkout branch add-batman-microagent.",
    );
  });

  it("should capitalize first letter of provider name", () => {
    const githubPrompt = generateClonePrompt("a/b", "github", "main");
    const gitlabPrompt = generateClonePrompt("a/b", "gitlab", "main");

    expect(githubPrompt).toContain("from Github");
    expect(gitlabPrompt).toContain("from Gitlab");
  });
});

describe("GitControlBar repo button visibility", () => {
  beforeEach(() => {
    vi.mocked(useActiveConversation).mockReturnValue({
      data: { id: "test-conversation-id" },
    } as ReturnType<typeof useActiveConversation>);
    vi.mocked(useTaskPolling).mockReturnValue({
      repositoryInfo: null,
    } as unknown as ReturnType<typeof useTaskPolling>);
    vi.mocked(useLocalGitInfo).mockReturnValue({
      data: null,
    } as unknown as ReturnType<typeof useLocalGitInfo>);
    vi.mocked(useUnifiedWebSocketStatus).mockReturnValue("OPEN");
    vi.mocked(useConversationWebSocket).mockReturnValue({
      isLoadingHistory: false,
    } as ReturnType<typeof useConversationWebSocket>);
    vi.mocked(useSendMessage).mockReturnValue({
      send: vi.fn(),
    } as unknown as ReturnType<typeof useSendMessage>);
    vi.mocked(useUpdateConversationRepository).mockReturnValue({
      mutate: vi.fn(),
    } as unknown as ReturnType<typeof useUpdateConversationRepository>);
    vi.mocked(useHomeStore).mockReturnValue({
      addRecentRepository: vi.fn(),
    } as unknown as ReturnType<typeof useHomeStore>);
    vi.mocked(useOptimisticUserMessageStore).mockImplementation(((
      selector: (s: unknown) => unknown,
    ) =>
      selector({
        enqueuePendingMessage: vi.fn(),
        markPendingMessageError: vi.fn(),
      })) as unknown as typeof useOptimisticUserMessageStore);
    vi.mocked(getStoredConversationMetadata).mockReturnValue(null);
  });

  it("hides the repo button on a local backend with no repository or workspace name", () => {
    vi.mocked(useActiveBackend).mockReturnValue(makeBackend("local"));

    renderWithProviders(<GitControlBar onSuggestionsClick={vi.fn()} />);

    expect(
      screen.queryByTestId("git-control-bar-repo-button"),
    ).not.toBeInTheDocument();
  });

  it("shows the repo button on a cloud backend with no repository connected", () => {
    vi.mocked(useActiveBackend).mockReturnValue(makeBackend("cloud"));

    renderWithProviders(<GitControlBar onSuggestionsClick={vi.fn()} />);

    expect(
      screen.getByTestId("git-control-bar-repo-button"),
    ).toBeInTheDocument();
  });

  it("renders the repo button as disabled on a local backend when only a workspace name is available", () => {
    vi.mocked(useActiveBackend).mockReturnValue(makeBackend("local"));
    vi.mocked(getStoredConversationMetadata).mockReturnValue({
      selected_workspace: "/projects/my-app",
    } as ReturnType<typeof getStoredConversationMetadata>);

    renderWithProviders(<GitControlBar onSuggestionsClick={vi.fn()} />);

    const button = screen.getByTestId("git-control-bar-repo-button");
    expect(button).toHaveAttribute("data-disabled", "true");
  });

  it("renders the repo button as disabled while conversation history is loading", () => {
    vi.mocked(useActiveBackend).mockReturnValue(makeBackend("cloud"));
    vi.mocked(useConversationWebSocket).mockReturnValue({
      isLoadingHistory: true,
    } as ReturnType<typeof useConversationWebSocket>);

    renderWithProviders(<GitControlBar onSuggestionsClick={vi.fn()} />);

    const button = screen.getByTestId("git-control-bar-repo-button");
    expect(button).toHaveAttribute("data-disabled", "true");
  });
});

describe("GitControlBar git-tools-disabled tooltip", () => {
  beforeEach(() => {
    vi.mocked(useActiveBackend).mockReturnValue(makeBackend("cloud"));
    vi.mocked(useActiveConversation).mockReturnValue({
      data: { id: "test-conversation-id" },
    } as ReturnType<typeof useActiveConversation>);
    vi.mocked(useTaskPolling).mockReturnValue({
      repositoryInfo: null,
    } as unknown as ReturnType<typeof useTaskPolling>);
    // A repository+provider resolved locally is enough to make
    // `hasRepository` true regardless of provider-token readiness.
    vi.mocked(useLocalGitInfo).mockReturnValue({
      data: {
        repository: { full_name: "user/repo" },
        provider: "github",
        branch: "main",
      },
    } as unknown as ReturnType<typeof useLocalGitInfo>);
    vi.mocked(useUnifiedWebSocketStatus).mockReturnValue("OPEN");
    vi.mocked(useConversationWebSocket).mockReturnValue({
      isLoadingHistory: false,
    } as ReturnType<typeof useConversationWebSocket>);
    vi.mocked(useSendMessage).mockReturnValue({
      send: vi.fn(),
    } as unknown as ReturnType<typeof useSendMessage>);
    vi.mocked(useUpdateConversationRepository).mockReturnValue({
      mutate: vi.fn(),
    } as unknown as ReturnType<typeof useUpdateConversationRepository>);
    vi.mocked(useHomeStore).mockReturnValue({
      addRecentRepository: vi.fn(),
    } as unknown as ReturnType<typeof useHomeStore>);
    vi.mocked(useOptimisticUserMessageStore).mockImplementation(((
      selector: (s: unknown) => unknown,
    ) =>
      selector({
        enqueuePendingMessage: vi.fn(),
        markPendingMessageError: vi.fn(),
      })) as unknown as typeof useOptimisticUserMessageStore);
    vi.mocked(getStoredConversationMetadata).mockReturnValue(null);
  });

  it("shows the disabled tooltip when a repository is attached but provider tokens aren't ready", () => {
    mocks.useUserProviders.mockReturnValue({
      providers: [],
      isLoadingSettings: false,
      isGithubDisconnected: true,
    });

    renderWithProviders(<GitControlBar onSuggestionsClick={vi.fn()} />);

    expect(
      screen.getByTestId("git-control-bar-pull-button-tooltip"),
    ).toHaveAttribute("data-should-show-tooltip", "true");
    expect(
      screen.getByTestId("git-control-bar-push-button-tooltip"),
    ).toHaveAttribute("data-should-show-tooltip", "true");
    expect(
      screen.getByTestId("git-control-bar-pr-button-tooltip"),
    ).toHaveAttribute("data-should-show-tooltip", "true");
  });

  it("hides the disabled tooltip once a repository is attached and provider tokens are ready", () => {
    mocks.useUserProviders.mockReturnValue({
      providers: ["github"],
      isLoadingSettings: false,
      isGithubDisconnected: false,
    });

    renderWithProviders(<GitControlBar onSuggestionsClick={vi.fn()} />);

    expect(
      screen.getByTestId("git-control-bar-pull-button-tooltip"),
    ).toHaveAttribute("data-should-show-tooltip", "false");
    expect(
      screen.getByTestId("git-control-bar-push-button-tooltip"),
    ).toHaveAttribute("data-should-show-tooltip", "false");
    expect(
      screen.getByTestId("git-control-bar-pr-button-tooltip"),
    ).toHaveAttribute("data-should-show-tooltip", "false");
  });
});

describe("GitControlBar - Auto-scroll on clone (issue #817)", () => {
  beforeEach(() => {
    mocks.modalLaunchHandler.current = null;
    vi.mocked(useActiveBackend).mockReturnValue(makeBackend("cloud"));
    vi.mocked(useActiveConversation).mockReturnValue({
      data: { id: "test-conversation-id" },
    } as ReturnType<typeof useActiveConversation>);
    vi.mocked(useTaskPolling).mockReturnValue({
      repositoryInfo: null,
    } as unknown as ReturnType<typeof useTaskPolling>);
    vi.mocked(useLocalGitInfo).mockReturnValue({
      data: null,
    } as unknown as ReturnType<typeof useLocalGitInfo>);
    vi.mocked(useUnifiedWebSocketStatus).mockReturnValue("OPEN");
    vi.mocked(useSendMessage).mockReturnValue({
      send: vi.fn().mockResolvedValue(undefined),
    } as unknown as ReturnType<typeof useSendMessage>);
    // updateRepository mocked to invoke onSuccess synchronously so the
    // post-update branch (where the scroll now lives) runs deterministically.
    vi.mocked(useUpdateConversationRepository).mockReturnValue({
      mutate: (_args: unknown, options: { onSuccess?: () => void }) => {
        options?.onSuccess?.();
      },
    } as unknown as ReturnType<typeof useUpdateConversationRepository>);
    vi.mocked(useHomeStore).mockReturnValue({
      addRecentRepository: vi.fn(),
    } as unknown as ReturnType<typeof useHomeStore>);
    vi.mocked(useOptimisticUserMessageStore).mockImplementation(((
      selector: (s: unknown) => unknown,
    ) =>
      selector({
        enqueuePendingMessage: vi.fn().mockReturnValue("pending-id"),
        markPendingMessageError: vi.fn(),
      })) as unknown as typeof useOptimisticUserMessageStore);
    vi.mocked(getStoredConversationMetadata).mockReturnValue(null);
    vi.mocked(mintLocalGithubCloneCredential).mockResolvedValue("github.com");
  });

  it("scrolls the chat to bottom after a successful clone is enqueued", async () => {
    // Arrange: provide a spy via ScrollProvider so we can observe the
    // scroll callback the bar pulls out of useOptionalScrollContext.
    const scrollDomToBottom = vi.fn();
    const scrollValue = {
      scrollRef: { current: null },
      autoScroll: true,
      setAutoScroll: vi.fn(),
      scrollDomToBottom,
      hitBottom: true,
      setHitBottom: vi.fn(),
      onChatBodyScroll: vi.fn(),
    };

    renderWithProviders(
      <ScrollProvider value={scrollValue}>
        <GitControlBar onSuggestionsClick={vi.fn()} />
      </ScrollProvider>,
    );

    expect(typeof mocks.modalLaunchHandler.current).toBe("function");

    // Act: drive handleLaunchRepository the same way the modal does.
    mocks.modalLaunchHandler.current?.(
      { full_name: "user/repo", git_provider: "github" },
      { name: "main" },
    );

    // Assert: the optimistic clone bubble must pull the chat back to the
    // bottom even if the user had scrolled up. The credential mint now runs
    // (and is awaited) before this, so the scroll lands after a microtask.
    await waitFor(() => expect(scrollDomToBottom).toHaveBeenCalledTimes(1));
  });

  it("mints a local GitHub clone credential before sending the clone command", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useSendMessage).mockReturnValue({
      send,
    } as unknown as ReturnType<typeof useSendMessage>);

    renderWithProviders(
      <ScrollProvider
        value={{
          scrollRef: { current: null },
          autoScroll: true,
          setAutoScroll: vi.fn(),
          scrollDomToBottom: vi.fn(),
          hitBottom: true,
          setHitBottom: vi.fn(),
          onChatBodyScroll: vi.fn(),
        }}
      >
        <GitControlBar onSuggestionsClick={vi.fn()} />
      </ScrollProvider>,
    );

    mocks.modalLaunchHandler.current?.(
      { full_name: "user/private-repo", git_provider: "github" },
      { name: "main" },
    );

    await waitFor(() => expect(send).toHaveBeenCalled());

    expect(mintLocalGithubCloneCredential).toHaveBeenCalledWith("github");
    // The credential must be minted (and awaited) before the clone command
    // is sent, otherwise the sandbox has no GITHUB_TOKEN when the agent
    // attempts to clone a private repo.
    const mintOrder = vi.mocked(mintLocalGithubCloneCredential).mock
      .invocationCallOrder[0];
    const sendOrder = send.mock.invocationCallOrder[0];
    expect(mintOrder).toBeLessThan(sendOrder);
  });

  it.each([
    ["feat/login-2", "feat/login-2"],
    ["x;touch${IFS}pwned", "'x;touch${IFS}pwned'"],
  ])("hands branch %s to the agent as one shell word", async (name, word) => {
    const send = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useSendMessage).mockReturnValue({
      send,
    } as unknown as ReturnType<typeof useSendMessage>);
    renderWithProviders(<GitControlBar onSuggestionsClick={vi.fn()} />);

    mocks.modalLaunchHandler.current?.(
      { full_name: "user/repo", git_provider: "github" },
      { name },
    );

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0].args.content).toBe(
      `Clone user/repo from Github and checkout branch ${word}.`,
    );
  });
});

describe("GitControlBar - modal state reset across a conversation switch", () => {
  beforeEach(() => {
    mocks.useConversationId.mockReturnValue({
      conversationId: "conversation-a",
    });
    vi.mocked(useActiveBackend).mockReturnValue(makeBackend("cloud"));
    vi.mocked(useActiveConversation).mockReturnValue({
      data: { id: "conversation-a" },
    } as ReturnType<typeof useActiveConversation>);
    vi.mocked(useTaskPolling).mockReturnValue({
      repositoryInfo: null,
    } as unknown as ReturnType<typeof useTaskPolling>);
    vi.mocked(useLocalGitInfo).mockReturnValue({
      data: null,
    } as unknown as ReturnType<typeof useLocalGitInfo>);
    vi.mocked(useUnifiedWebSocketStatus).mockReturnValue("OPEN");
    vi.mocked(useConversationWebSocket).mockReturnValue({
      isLoadingHistory: false,
    } as ReturnType<typeof useConversationWebSocket>);
    vi.mocked(useSendMessage).mockReturnValue({
      send: vi.fn(),
    } as unknown as ReturnType<typeof useSendMessage>);
    vi.mocked(useUpdateConversationRepository).mockReturnValue({
      mutate: vi.fn(),
    } as unknown as ReturnType<typeof useUpdateConversationRepository>);
    vi.mocked(useHomeStore).mockReturnValue({
      addRecentRepository: vi.fn(),
    } as unknown as ReturnType<typeof useHomeStore>);
    vi.mocked(useOptimisticUserMessageStore).mockImplementation(((
      selector: (s: unknown) => unknown,
    ) =>
      selector({
        enqueuePendingMessage: vi.fn(),
        markPendingMessageError: vi.fn(),
      })) as unknown as typeof useOptimisticUserMessageStore);
    vi.mocked(getStoredConversationMetadata).mockReturnValue(null);
  });

  afterEach(() => {
    mocks.useConversationId.mockReturnValue({
      conversationId: "test-conversation-id",
    });
  });

  it("closes an open 'Open Repository' modal when the active conversation changes", () => {
    // GitControlBar stays mounted across a conversation switch (no route
    // remount). handleLaunchRepository closes over the current (reactive)
    // conversationId, so an "Open Repository" modal left open from
    // conversation A must not survive into conversation B — a repo picked
    // from it afterward would otherwise launch a clone against the wrong
    // conversation with no indication anything changed.
    const { rerender } = renderWithProviders(
      <GitControlBar onSuggestionsClick={vi.fn()} />,
    );

    fireEvent.click(screen.getByTestId("git-control-bar-repo-button"));
    expect(screen.getByTestId("open-repository-modal")).toHaveAttribute(
      "data-is-open",
      "true",
    );

    mocks.useConversationId.mockReturnValue({
      conversationId: "conversation-b",
    });
    rerender(<GitControlBar onSuggestionsClick={vi.fn()} />);

    expect(screen.getByTestId("open-repository-modal")).toHaveAttribute(
      "data-is-open",
      "false",
    );
  });
});
