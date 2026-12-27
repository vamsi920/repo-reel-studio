import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import KtList from "#/routes/kt-list";
import { useKnowledgeStore } from "#/stores/knowledge-store";
import { generateKnowledge } from "#/lib/knowledge/generate-knowledge";
import { markGenerationStarted } from "#/lib/knowledge/in-flight-generation";
import type { RepoCandidate } from "#/lib/knowledge/connected-repositories";

const connected: RepoCandidate[] = [];
let connectedLoading = false;
let connectedError = false;
const connectedRefetch = vi.fn();
const listGeneratedRepositories = vi.fn();

vi.mock("#/lib/knowledge/connected-repositories", () => ({
  useConnectedRepositories: () => ({
    repositories: connected,
    isLoading: connectedLoading,
    isError: connectedError,
    refetch: connectedRefetch,
  }),
  resolveCommitSha: vi.fn(),
}));

vi.mock("#/lib/knowledge/generate-knowledge", () => ({
  generateKnowledge: vi.fn(),
}));

vi.mock("#/lib/knowledge/conversation-provisioning", () => ({
  waitForWorkspaceReady: vi.fn(),
}));

vi.mock("#/lib/data-platform/repositories/knowledge-repository", () => ({
  knowledgePersistenceRepository: {
    listGeneratedRepositories: () => listGeneratedRepositories(),
  },
}));

vi.mock("#/hooks/mutation/use-create-conversation", () => ({
  useCreateConversation: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("#/contexts/active-backend-context", () => ({
  useActiveBackend: () => ({ backend: { id: "local" }, orgId: null }),
}));

vi.mock("#/components/features/home/open-repository-dialog", () => ({
  OpenRepositoryDialog: () => null,
}));

vi.mock("#/utils/custom-toast-handlers", () => ({
  displayErrorToast: vi.fn(),
}));

function setConnected(...candidates: RepoCandidate[]) {
  connected.splice(0, connected.length, ...candidates);
}

const UNPROVISIONED: RepoCandidate = {
  repositoryId: "acme/api@main",
  owner: "acme",
  repo: "api",
  branch: "main",
  conversationUrl: null,
  sessionApiKey: null,
  workingDir: null,
};

describe("KtList", () => {
  beforeEach(() => {
    setConnected();
    connectedLoading = false;
    connectedError = false;
    useKnowledgeStore.setState({
      byRepositoryId: {},
      provisioningByRepositoryId: {},
    });
    listGeneratedRepositories.mockResolvedValue({
      summaries: [],
      error: false,
    });
  });

  afterEach(() => {
    // First, so a page that is still open does not pick the mark up again.
    cleanup();
    sessionStorage.clear();
    localStorage.clear();
    useKnowledgeStore.setState({
      byRepositoryId: {},
      provisioningByRepositoryId: {},
    });
    vi.clearAllMocks();
  });

  // @spec BF-510 — a reload forgot the job, and its result was never saved
  it("picks a running generation up again after a reload", async () => {
    const candidate = { ...UNPROVISIONED, workingDir: "/workspace/api" };
    setConnected(candidate);
    markGenerationStarted("local", candidate.repositoryId);

    renderWithProviders(<KtList />);

    await waitFor(() => expect(generateKnowledge).toHaveBeenCalledTimes(1));
    expect(vi.mocked(generateKnowledge).mock.calls[0][0].repositoryId).toBe(
      candidate.repositoryId,
    );
  });

  // @spec BF-600 — a tab closed mid-generation came back showing plain "Generate"
  it("picks a running generation up again in a tab opened after the first was closed", async () => {
    // Arrange
    const candidate = { ...UNPROVISIONED, workingDir: "/workspace/api" };
    setConnected(candidate);
    markGenerationStarted("local", candidate.repositoryId);
    sessionStorage.clear(); // a new tab starts with its own, empty session

    // Act
    renderWithProviders(<KtList />);

    // Assert
    await waitFor(() => expect(generateKnowledge).toHaveBeenCalledTimes(1));
  });

  it("starts nothing by itself for a repository nobody generated", async () => {
    setConnected({ ...UNPROVISIONED, workingDir: "/workspace/api" });

    renderWithProviders(<KtList />);

    await screen.findByTestId("kt-generate-button");
    expect(generateKnowledge).not.toHaveBeenCalled();
  });

  // @spec BF-509 — the button read "determining_structure…"
  it("names the step instead of showing its internal code", async () => {
    const candidate = { ...UNPROVISIONED, workingDir: "/workspace/api" };
    setConnected(candidate);
    const store = useKnowledgeStore.getState();
    store.startGenerating(
      {
        repositoryId: candidate.repositoryId,
        owner: "acme",
        repo: "api",
        branch: "main",
        commitSha: "abc123",
        localPath: "/workspace/api",
      },
      null,
      null,
    );
    store.setProgress(candidate.repositoryId, {
      status: "determining_structure",
    } as never);

    renderWithProviders(<KtList />);

    const button = await screen.findByTestId("kt-generate-button");
    expect(button).toHaveTextContent("KT$PROVISIONING_STEP_STRUCTURE");
    expect(button).not.toHaveTextContent("determining_structure");
  });

  it("keeps a failed generation visible on the card", async () => {
    setConnected(UNPROVISIONED);
    const user = userEvent.setup();

    renderWithProviders(<KtList />);
    await user.click(await screen.findByTestId("kt-generate-button"));

    // The knowledge store has no entry for this repository yet, so the
    // store's own error state can't hold this message.
    expect(await screen.findByTestId("kt-generate-error")).toHaveTextContent(
      /hasn't finished provisioning yet/,
    );
  });

  // Regression: the knowledge store deliberately keeps a prior `knowledge`
  // payload intact when a regeneration fails (see `startGenerating` in
  // knowledge-store.ts), so kt-repository.tsx and kt-page.tsx both treat
  // `state.knowledge` (not `state.status`) as "there's real content to show".
  // This card checked only `status === "ready"`, so a repo whose last
  // regeneration attempt failed rendered "Generate" instead of "View
  // Knowledge", hiding a working Docs/Graph/Video entry.
  it("still offers View Knowledge for a repo whose last regeneration failed", async () => {
    setConnected(UNPROVISIONED);
    useKnowledgeStore.setState({
      byRepositoryId: {
        [UNPROVISIONED.repositoryId]: {
          snapshot: {
            repositoryId: UNPROVISIONED.repositoryId,
            owner: "acme",
            repo: "api",
            branch: "main",
            commitSha: "abc123",
            localPath: "/workspace/api",
          },
          conversationUrl: null,
          sessionApiKey: null,
          status: "error",
          progress: null,
          lastNonTerminalStatus: null,
          knowledge: {
            repositoryId: UNPROVISIONED.repositoryId,
            commitSha: "abc123",
            title: "API",
            summary: "",
            sections: [],
            pages: [],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
          error: "DeepWiki failed",
          qualityFlags: [],
          refreshCadence: "manual",
        },
      },
      provisioningByRepositoryId: {},
    });

    renderWithProviders(<KtList />);

    expect(await screen.findByText("KT$VIEW_KNOWLEDGE")).toBeInTheDocument();
    expect(screen.queryByTestId("kt-generate-button")).toBeNull();
    expect(screen.getByText("DeepWiki failed")).toBeInTheDocument();
  });

  it("still lists connected repositories when the persisted lookup fails", async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onUnhandled);
    setConnected(UNPROVISIONED);
    listGeneratedRepositories.mockRejectedValue(new Error("no supabase"));

    try {
      renderWithProviders(<KtList />);

      expect(await screen.findByTestId("kt-repo-card")).toBeInTheDocument();
      await waitFor(() => expect(rejections).toHaveLength(0));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("shows a loading placeholder, not the empty state, until the persisted lookup settles", async () => {
    let resolveList: (value: {
      summaries: never[];
      error: boolean;
    }) => void = () => {};
    listGeneratedRepositories.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );

    renderWithProviders(<KtList />);

    // The Supabase round trip is still in flight: the "no repositories"
    // copy must not be committed even for a frame.
    expect(screen.getByTestId("kt-list-loading")).toBeInTheDocument();
    expect(screen.queryByText("KT$EMPTY")).toBeNull();

    resolveList({ summaries: [], error: false });

    expect(await screen.findByText("KT$EMPTY")).toBeInTheDocument();
    expect(screen.queryByTestId("kt-list-loading")).toBeNull();
  });

  // Accessibility: the loading and error states next to this one both
  // announce themselves (role="status"/role="alert") — the plain "nothing
  // here yet" state rendered with no role at all, so a screen reader user
  // got no indication the page had finished loading with zero repositories.
  it("marks the empty state as an accessible status region", async () => {
    renderWithProviders(<KtList />);

    expect(await screen.findByText("KT$EMPTY")).toHaveAttribute(
      "role",
      "status",
    );
  });

  // Accessibility: the generating status text updates in place (e.g.
  // "starting" -> "indexing" -> "generating") with nothing announcing the
  // change to a screen reader user watching a card they can't see re-render.
  it("marks the generating status as an accessible live region", async () => {
    setConnected(UNPROVISIONED);
    useKnowledgeStore.setState({
      byRepositoryId: {
        [UNPROVISIONED.repositoryId]: {
          snapshot: {
            repositoryId: UNPROVISIONED.repositoryId,
            owner: "acme",
            repo: "api",
            branch: "main",
            commitSha: "abc123",
            localPath: "/workspace/api",
          },
          conversationUrl: null,
          sessionApiKey: null,
          status: "generating",
          progress: null,
          lastNonTerminalStatus: null,
          knowledge: null,
          error: null,
          qualityFlags: [],
          refreshCadence: "manual",
        },
      },
      provisioningByRepositoryId: {},
    });

    renderWithProviders(<KtList />);

    const status = await screen.findByText("KT$STARTING");
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveAttribute("aria-live", "polite");
  });

  it("keeps the loading placeholder while conversation history is still loading", async () => {
    connectedLoading = true;
    listGeneratedRepositories.mockResolvedValue({
      summaries: [],
      error: false,
    });

    renderWithProviders(<KtList />);

    await waitFor(() =>
      expect(listGeneratedRepositories).toHaveBeenCalledTimes(1),
    );
    expect(screen.getByTestId("kt-list-loading")).toBeInTheDocument();
    expect(screen.queryByText("KT$EMPTY")).toBeNull();
  });

  it("falls through to the empty state when the persisted lookup rejects and nothing is connected", async () => {
    listGeneratedRepositories.mockRejectedValue(new Error("no supabase"));

    renderWithProviders(<KtList />);

    expect(await screen.findByTestId("kt-list-error")).toHaveTextContent(
      "KT$LOAD_ERROR",
    );
    expect(screen.queryByTestId("kt-list-loading")).toBeNull();
    expect(screen.queryByText("KT$EMPTY")).toBeNull();
  });

  // Regression: a genuine Supabase query error (auth/session failure, RLS
  // denial) resolved to the same empty array as "nothing generated yet",
  // so a user whose data really exists but couldn't be read saw the
  // misleading "No connected repositories yet" copy with no indication
  // anything had gone wrong (INC-2).
  it("shows a load-error state, not the generic empty state, when the persisted lookup reports an error", async () => {
    listGeneratedRepositories.mockResolvedValue({ summaries: [], error: true });

    renderWithProviders(<KtList />);

    expect(await screen.findByTestId("kt-list-error")).toHaveTextContent(
      "KT$LOAD_ERROR",
    );
    expect(screen.queryByTestId("kt-list-loading")).toBeNull();
    expect(screen.queryByText("KT$EMPTY")).toBeNull();
  });

  it("still lists connected repositories when the persisted lookup reports an error", async () => {
    setConnected(UNPROVISIONED);
    listGeneratedRepositories.mockResolvedValue({ summaries: [], error: true });

    renderWithProviders(<KtList />);

    expect(await screen.findByTestId("kt-repo-card")).toBeInTheDocument();
    expect(screen.queryByTestId("kt-list-error")).toBeNull();
  });

  // Regression: the same misleading-empty-state bug fixed above for the
  // persisted Supabase lookup (INC-2) also applied to the OTHER data source
  // this page reads -- a real conversation-history fetch failure (backend
  // unreachable, auth error) resolved to the same empty `connected` array as
  // "no live conversations", so with nothing persisted either the page showed
  // the plain "nothing generated yet" empty state instead of an error.
  it("shows a load-error state, not the generic empty state, when the connected-repositories lookup errors", async () => {
    connectedError = true;
    listGeneratedRepositories.mockResolvedValue({
      summaries: [],
      error: false,
    });

    renderWithProviders(<KtList />);

    expect(await screen.findByTestId("kt-list-error")).toHaveTextContent(
      "KT$LOAD_ERROR",
    );
    expect(screen.queryByTestId("kt-list-loading")).toBeNull();
    expect(screen.queryByText("KT$EMPTY")).toBeNull();
  });

  it("retries both data sources when the retry button on the load-error state is clicked", async () => {
    connectedError = true;
    listGeneratedRepositories.mockRejectedValueOnce(new Error("no supabase"));
    const user = userEvent.setup();

    renderWithProviders(<KtList />);

    expect(await screen.findByTestId("kt-list-error")).toHaveTextContent(
      "KT$LOAD_ERROR",
    );
    expect(listGeneratedRepositories).toHaveBeenCalledTimes(1);

    listGeneratedRepositories.mockResolvedValue({
      summaries: [],
      error: false,
    });
    await user.click(screen.getByTestId("kt-list-retry"));

    expect(connectedRefetch).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(listGeneratedRepositories).toHaveBeenCalledTimes(2),
    );
  });

  it("still lists persisted repositories when the connected-repositories lookup errors", async () => {
    connectedError = true;
    listGeneratedRepositories.mockResolvedValue({
      summaries: [{ owner: "vamsi920", repo: "layman", branch: "main" }],
      error: false,
    });

    renderWithProviders(<KtList />);

    expect(await screen.findByTestId("kt-repo-card")).toHaveTextContent(
      "vamsi920/layman",
    );
    expect(screen.queryByTestId("kt-list-error")).toBeNull();
  });

  it("renders persisted repositories as View Knowledge cards without an empty-state flash", async () => {
    listGeneratedRepositories.mockResolvedValue({
      summaries: [{ owner: "vamsi920", repo: "layman", branch: "main" }],
      error: false,
    });

    renderWithProviders(<KtList />);

    expect(screen.queryByText("KT$EMPTY")).toBeNull();
    expect(await screen.findByTestId("kt-repo-card")).toHaveTextContent(
      "vamsi920/layman",
    );
    expect(screen.getByText("KT$VIEW_KNOWLEDGE")).toBeInTheDocument();
    expect(screen.queryByText("KT$EMPTY")).toBeNull();
  });

  // Regression: a repository generating via its own RepoCard's "Generate"
  // button (an already-connected repo with no Knowledge yet) was ALSO
  // rendered as a second, duplicate ProvisioningCard the moment its
  // conversation showed up in the connected-repositories list — the same
  // progress/error shown twice for one repository.
  it("does not render a duplicate provisioning card for a repository already shown as a RepoCard", async () => {
    setConnected(UNPROVISIONED);
    useKnowledgeStore.setState({
      byRepositoryId: {
        [UNPROVISIONED.repositoryId]: {
          status: "generating",
          snapshot: {
            repositoryId: UNPROVISIONED.repositoryId,
            owner: UNPROVISIONED.owner,
            repo: UNPROVISIONED.repo,
            branch: UNPROVISIONED.branch,
            commitSha: "abc123",
            localPath: "/workspace",
          },
          conversationUrl: null,
          sessionApiKey: null,
          progress: null,
          lastNonTerminalStatus: null,
          knowledge: null,
          qualityFlags: [],
          error: null,
          refreshCadence: "manual",
        },
      },
      provisioningByRepositoryId: {},
    });

    renderWithProviders(<KtList />);

    expect(await screen.findByTestId("kt-repo-card")).toBeInTheDocument();
    expect(screen.queryAllByTestId("kt-provisioning-card")).toHaveLength(0);
  });

  // Regression: re-running "Add Repository" for a repo/branch that already
  // has its own RepoCard (already connected or previously generated) left
  // its provisioning entry unfiltered, so the ProvisioningCard rendered
  // alongside the RepoCard for the same repository during the
  // creating/provisioning/resolving-commit phase, before the entry moved
  // into `byRepositoryId` (which the generating-duplicate filter above
  // already covers).
  it("does not render a duplicate provisioning card for a repository already shown as a RepoCard", async () => {
    setConnected(UNPROVISIONED);
    useKnowledgeStore.setState({
      byRepositoryId: {},
      provisioningByRepositoryId: {
        [UNPROVISIONED.repositoryId]: {
          owner: UNPROVISIONED.owner,
          repo: UNPROVISIONED.repo,
          branch: UNPROVISIONED.branch,
          stage: "provisioning_workspace",
          error: null,
        },
      },
    });

    renderWithProviders(<KtList />);

    expect(await screen.findByTestId("kt-repo-card")).toBeInTheDocument();
    expect(screen.queryAllByTestId("kt-provisioning-card")).toHaveLength(0);
  });

  // Regression: a provisioning failure that happens before any conversation
  // is ever created (e.g. createConversation itself rejects) never becomes
  // "known" via useConnectedRepositories, so nothing ever filtered this card
  // out — it sat on the page forever with no way for the user to clear it
  // short of a full page reload. The card's own dismiss control must clear
  // the store entry so the ghost card actually goes away.
  it("clears a stuck, failed provisioning card when its dismiss control is clicked", async () => {
    const user = userEvent.setup();
    useKnowledgeStore.setState({
      byRepositoryId: {},
      provisioningByRepositoryId: {
        [UNPROVISIONED.repositoryId]: {
          owner: UNPROVISIONED.owner,
          repo: UNPROVISIONED.repo,
          branch: UNPROVISIONED.branch,
          stage: "creating_conversation",
          error: "Failed to start a conversation",
        },
      },
    });

    renderWithProviders(<KtList />);

    const card = await screen.findByTestId("kt-provisioning-card");
    expect(card).toHaveTextContent("Failed to start a conversation");

    await user.click(screen.getByTestId("kt-provisioning-dismiss"));

    expect(screen.queryByTestId("kt-provisioning-card")).toBeNull();
    expect(
      useKnowledgeStore.getState().provisioningByRepositoryId[
        UNPROVISIONED.repositoryId
      ],
    ).toBeUndefined();
  });

  // Regression: a search query matching zero repositories rendered a
  // completely empty grid with no feedback, indistinguishable from a
  // loading or broken state.
  it("shows a no-results message instead of an empty grid when the search matches nothing", async () => {
    listGeneratedRepositories.mockResolvedValue({
      summaries: [{ owner: "vamsi920", repo: "layman", branch: "main" }],
      error: false,
    });
    const user = userEvent.setup();

    renderWithProviders(<KtList />);
    await screen.findByTestId("kt-repo-card");

    await user.type(screen.getByTestId("kt-search-input"), "zzz-no-match");

    expect(await screen.findByTestId("kt-search-no-results")).toHaveTextContent(
      "KT$SEARCH_NO_RESULTS",
    );
    expect(screen.queryByTestId("kt-repo-card")).toBeNull();
  });

  // A typed search query previously had no way to clear it besides manually
  // deleting the text -- the clear button restores the full list in one click.
  it("clears the search query and restores the full list via the clear button", async () => {
    listGeneratedRepositories.mockResolvedValue({
      summaries: [{ owner: "vamsi920", repo: "layman", branch: "main" }],
      error: false,
    });
    const user = userEvent.setup();

    renderWithProviders(<KtList />);
    await screen.findByTestId("kt-repo-card");

    expect(screen.queryByTestId("kt-search-clear")).toBeNull();

    await user.type(screen.getByTestId("kt-search-input"), "zzz-no-match");
    expect(await screen.findByTestId("kt-search-no-results")).toBeVisible();

    await user.click(screen.getByTestId("kt-search-clear"));

    expect(screen.getByTestId("kt-search-input")).toHaveValue("");
    expect(await screen.findByTestId("kt-repo-card")).toBeVisible();
    expect(screen.queryByTestId("kt-search-clear")).toBeNull();
  });

  // Regression: with many repositories, filtering required a mouse click
  // into the search box first -- "/" should jump straight to it, matching
  // the shortcut hint rendered next to the field.
  it("focuses the search input when the user presses / outside any text field", async () => {
    listGeneratedRepositories.mockResolvedValue({
      summaries: [{ owner: "vamsi920", repo: "layman", branch: "main" }],
      error: false,
    });
    const user = userEvent.setup();

    renderWithProviders(<KtList />);
    await screen.findByTestId("kt-repo-card");

    expect(screen.getByTestId("kt-search-shortcut-hint")).toBeVisible();
    expect(screen.getByTestId("kt-search-input")).not.toHaveFocus();

    await user.keyboard("/");

    expect(screen.getByTestId("kt-search-input")).toHaveFocus();
  });

  // "/" is a normal character everywhere else -- typing it while already
  // inside the search field must add it to the query, not re-trigger focus
  // (which would be a no-op) or eat the keystroke.
  it("types a literal / into the search field instead of treating it as the shortcut while already focused", async () => {
    listGeneratedRepositories.mockResolvedValue({
      summaries: [{ owner: "vamsi920", repo: "layman", branch: "main" }],
      error: false,
    });
    const user = userEvent.setup();

    renderWithProviders(<KtList />);
    await screen.findByTestId("kt-repo-card");

    await user.click(screen.getByTestId("kt-search-input"));
    await user.keyboard("/");

    expect(screen.getByTestId("kt-search-input")).toHaveValue("/");
  });
});
