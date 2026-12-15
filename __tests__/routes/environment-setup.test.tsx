import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useNavigate, useSearchParams } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EnvironmentSetupScreen from "#/routes/environment-setup";
import { ONBOARDING_RESULT_PREFIX } from "#/constants/onboarding-control";
import { resetOAuthReceiptGuardForTests } from "#/lib/environment/oauth-receipt-guard";
import { useOnboardingStudioStore } from "#/stores/onboarding-studio-store";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import type { Backend } from "#/api/backend-registry/types";

const localBackend: Backend = {
  id: "local-1",
  name: "Local 1",
  host: "http://localhost:8000",
  apiKey: "session-key",
  kind: "local",
};

const cloudBackend: Backend = {
  id: "cloud-1",
  name: "Production",
  host: "https://app.all-hands.dev",
  apiKey: "bearer-key",
  kind: "cloud",
};

const state = vi.hoisted(() => ({
  session: null as { id: string; conversationId: string } | null,
  sessionLoading: true,
  posted: [] as string[],
  startSession: vi.fn(),
  endSession: vi.fn(),
  createConversation: vi.fn(),
  deleteConversation: vi.fn().mockResolvedValue(undefined),
  updateConversationTitle: vi.fn().mockResolvedValue(undefined),
  activeConversation: undefined as { id: string } | null | undefined,
  activeConversationFetched: false,
  activeConversationError: null as Error | null,
}));

vi.mock("#/lib/data-platform/client", () => ({
  isSupabaseConfigured: true,
  supabase: null,
}));

vi.mock("#/hooks/query/use-onboarding-session", () => ({
  ONBOARDING_ORG_UNRESOLVED_ERROR:
    "onboarding session organization not resolved",
  useOnboardingSession: () => ({
    data: state.session,
    isLoading: state.sessionLoading,
  }),
  useStartOnboardingSession: () => ({ mutate: state.startSession }),
  useEndOnboardingSession: () => ({ mutate: state.endSession }),
}));

vi.mock("#/hooks/query/use-user-conversation", () => ({
  useUserConversation: () => ({
    data: state.activeConversation,
    isFetched: state.activeConversationFetched,
    error: state.activeConversationError,
  }),
}));

vi.mock("#/hooks/mutation/use-create-conversation", () => ({
  useCreateConversation: () => ({
    mutate: state.createConversation,
    isPending: false,
  }),
}));

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({
    default: {
      deleteConversation: state.deleteConversation,
      updateConversationTitle: state.updateConversationTitle,
    },
  }),
);

vi.mock("#/utils/custom-toast-handlers", () => ({
  displayErrorToast: vi.fn(),
  displaySuccessToast: vi.fn(),
}));

vi.mock("#/hooks/query/use-environment-profile", () => ({
  useEnvironmentProfile: () => ({ data: null }),
}));

vi.mock("#/hooks/query/use-environment-readiness", () => ({
  useEnvironmentReadiness: () => ({ byCapability: { llm: "ok" } }),
}));

vi.mock("#/lib/environment/invalidate-connection-caches", () => ({
  invalidateConnectionCaches: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("#/services/onboarding-control", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createConversationResultPoster: () => (message: string) => {
    state.posted.push(message);
  },
}));

// The studio shell mounts a live conversation socket; none of that is what
// this test is about.
vi.mock("#/contexts/websocket-provider-wrapper", () => ({
  WebSocketProviderWrapper: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("#/wrapper/event-handler", () => ({
  EventHandler: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("#/components/features/chat/chat-interface", () => ({
  ChatInterface: () => <div data-testid="chat-stub" />,
}));
vi.mock(
  "#/components/features/environment/studio/onboarding-workbench",
  () => ({
    OnboardingWorkbench: () => <div data-testid="workbench-stub" />,
  }),
);

// Navigates within the same mounted `MemoryRouter`, so refs on
// `EnvironmentSetupScreen` survive the URL change the way they would for a
// real in-app navigation -- re-rendering with a brand new `MemoryRouter`
// instance would instead re-initialize its history from `initialEntries` on
// every render, which never simulates a second URL landing on one mount.
function SeedNavigator({ seed }: { seed: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      data-testid="test-navigate-seed"
      onClick={() =>
        navigate(`/environment/setup?seed=${encodeURIComponent(seed)}`)
      }
    >
      navigate
    </button>
  );
}

// Reads the live URL search string alongside `EnvironmentSetupScreen` in the
// same mounted `MemoryRouter`, so a test can assert on a param being stripped
// without needing its own direct access to router internals.
function LocationSearchDisplay() {
  const [searchParams] = useSearchParams();
  return <div data-testid="location-search">{searchParams.toString()}</div>;
}

function renderScreen(entry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <EnvironmentSetupScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.session = null;
  state.sessionLoading = true;
  state.posted = [];
  state.startSession.mockReset();
  state.endSession.mockReset();
  state.createConversation.mockReset();
  state.deleteConversation.mockClear();
  // Default: the active-conversation lookup for whatever `conversationId`
  // this screen lands on hasn't settled yet -- most tests below don't care
  // about the runtime-staleness check at all, so they should never trip the
  // "confirmed missing" fallback by default.
  state.activeConversation = undefined;
  state.activeConversationFetched = false;
  state.activeConversationError = null;
  vi.mocked(displayErrorToast).mockReset();
  resetOAuthReceiptGuardForTests();
  useOnboardingStudioStore.getState().reset();
  __resetActiveStoreForTests();
  setRegisteredBackends([localBackend, cloudBackend]);
  setActiveSelection({ backendId: localBackend.id });
});

afterEach(() => {
  __resetActiveStoreForTests();
});

describe("Environment setup OAuth receipt", () => {
  it("waits for the session lookup before consuming the receipt", async () => {
    // Returning from OAuth is a cold page load: the session query is still in
    // flight on the first render. Consuming the params there threw the receipt
    // away and left the agent waiting for a tool result forever.
    const { rerender } = renderScreen(
      "/environment/setup?connected=github&mirror=ok",
    );
    await screen.findByTestId("environment-setup-loading");
    expect(state.posted).toEqual([]);

    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter
          initialEntries={["/environment/setup?connected=github&mirror=ok"]}
        >
          <EnvironmentSetupScreen />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(state.posted).toHaveLength(1));
    expect(state.posted[0]).toContain(ONBOARDING_RESULT_PREFIX);
    expect(state.posted[0]).toContain('"status":"connected"');
    expect(state.posted[0]).toContain('"provider":"github"');
    expect(state.posted[0]).toContain('"legacy_mirror":"ok"');
  });

  it("posts a failed connection so the agent can recover from it", async () => {
    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };
    renderScreen("/environment/setup?error=access_denied");

    await waitFor(() => expect(state.posted).toHaveLength(1));
    expect(state.posted[0]).toContain('"status":"error"');
    expect(state.posted[0]).toContain('"reason":"access_denied"');
  });

  it("still posts a second, later connection for the same provider in a fresh page load", async () => {
    // The guard exists to survive StrictMode's double-invoked effect within
    // one page load, not to block a genuine second OAuth round trip. A real
    // second connect is always a fresh page load, which is what resetting
    // the guard here simulates.
    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };
    renderScreen("/environment/setup?connected=github&mirror=ok");
    await waitFor(() => expect(state.posted).toHaveLength(1));

    resetOAuthReceiptGuardForTests();
    state.posted = [];
    renderScreen("/environment/setup?connected=github&mirror=ok");

    await waitFor(() => expect(state.posted).toHaveLength(1));
    expect(state.posted[0]).toContain('"status":"connected"');
  });
});

describe("Environment setup studio workbench reset", () => {
  it("wipes the previous conversation's cards when a new session starts", async () => {
    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };
    const { rerender } = renderScreen("/environment/setup");

    await waitFor(() =>
      expect(useOnboardingStudioStore.getState().conversationId).toBe("conv-1"),
    );
    useOnboardingStudioStore.getState().pushCard({
      id: "discovery-1",
      kind: "discovery",
    });
    expect(useOnboardingStudioStore.getState().cards).toHaveLength(1);

    // A different conversation id resolving on this same mounted screen (a
    // new session after the first completed, or a different org) must not
    // leave the first session's singleton discovery/plan cards behind --
    // they would otherwise block a fresh discovery card from ever rendering.
    state.session = { id: "session-2", conversationId: "conv-2" };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/environment/setup"]}>
          <EnvironmentSetupScreen />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(useOnboardingStudioStore.getState().conversationId).toBe("conv-2"),
    );
    expect(useOnboardingStudioStore.getState().cards).toHaveLength(0);
  });

  it("stays on the studio when the session query is invalidated out from under it (complete_setup race)", async () => {
    // `complete_setup` flips the session row to "completed", and the summary
    // card it triggers then invalidates the whole `["environment"]` prefix --
    // including this same session query -- as part of its own cache refresh.
    // That refetch resolves to `null` (no more "active" row) while the studio
    // is still mounted showing that very summary. It must not be torn down.
    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };
    const { rerender } = renderScreen("/environment/setup");

    await waitFor(() =>
      expect(useOnboardingStudioStore.getState().conversationId).toBe("conv-1"),
    );
    expect(screen.getByTestId("chat-stub")).toBeInTheDocument();

    state.session = null;
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/environment/setup"]}>
          <EnvironmentSetupScreen />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("chat-stub")).toBeInTheDocument();
    expect(
      screen.queryByTestId("environment-setup-start"),
    ).not.toBeInTheDocument();
    expect(useOnboardingStudioStore.getState().conversationId).toBe("conv-1");
  });
});

describe("Environment setup stale session fallback", () => {
  // Regression: the agent-server has no persistent storage and wipes every
  // conversation on a restart (INC-3). Left alone, a session row pointing at
  // a since-wiped conversation left this screen permanently rendering the
  // studio shell with nothing behind it -- no recoverable state, no way for
  // the user to start over.
  it("abandons the stale session and falls back to start when its conversation no longer exists", async () => {
    state.sessionLoading = false;
    state.session = { id: "session-stale", conversationId: "conv-gone" };
    // The batch lookup for "conv-gone" has cleanly settled with nothing
    // found -- not still loading, not a network/auth error.
    state.activeConversation = null;
    state.activeConversationFetched = true;
    state.activeConversationError = null;

    renderScreen("/environment/setup");

    await screen.findByTestId("environment-setup-start");
    expect(state.endSession).toHaveBeenCalledWith({
      id: "session-stale",
      status: "abandoned",
    });
    expect(screen.queryByTestId("chat-stub")).not.toBeInTheDocument();
  });

  it("does not abandon the session while the conversation lookup is still loading", async () => {
    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };
    state.activeConversation = undefined;
    state.activeConversationFetched = false;
    state.activeConversationError = null;

    renderScreen("/environment/setup");

    await screen.findByTestId("chat-stub");
    expect(state.endSession).not.toHaveBeenCalled();
  });

  it("does not abandon the session on a real network/auth failure looking up the conversation", async () => {
    // A transient outage or auth failure must not be mistaken for "this
    // conversation doesn't exist" -- that would throw away a perfectly
    // good, still-active onboarding session over a blip.
    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };
    state.activeConversation = undefined;
    state.activeConversationFetched = true;
    state.activeConversationError = new Error("network error");

    renderScreen("/environment/setup");

    await screen.findByTestId("chat-stub");
    expect(state.endSession).not.toHaveBeenCalled();
  });
});

describe("Environment setup seed forwarding", () => {
  it("posts a `?seed=` fix-with-agent request into an already-active conversation", async () => {
    // The dock's Launch button always encodes the seed into this URL,
    // whether or not a session is already running. `handleStart` (which
    // otherwise consumes the seed as a new conversation's first message)
    // never fires once a session is already active, so without this the
    // seed text just vanished with no feedback.
    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };
    renderScreen("/environment/setup?seed=fix+my+thing");

    await waitFor(() => expect(state.posted).toEqual(["fix my thing"]));
  });

  it("leaves the seed alone while there is no active session yet, so `handleStart` can still consume it", async () => {
    state.sessionLoading = false;
    state.session = null;
    renderScreen("/environment/setup?seed=fix+my+thing");

    await screen.findByTestId("environment-setup-start");
    expect(state.posted).toEqual([]);
  });

  it("still posts a second, distinct `?seed=` that arrives on the same already-mounted screen", async () => {
    // A one-shot "already consumed a seed" flag stayed true forever after
    // the first seed, so a second "Fix with agent" deep link opened while
    // this screen was already mounted (e.g. via back/forward, or a second
    // seeded link clicked while the studio tab was already open here) was
    // silently dropped instead of being posted to the running conversation.
    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/environment/setup?seed=fix+my+thing"]}>
          <EnvironmentSetupScreen />
          <SeedNavigator seed="fix a different thing" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(state.posted).toEqual(["fix my thing"]));

    await user.click(screen.getByTestId("test-navigate-seed"));

    await waitFor(() =>
      expect(state.posted).toEqual(["fix my thing", "fix a different thing"]),
    );
  });

  // Regression: `handleStart` folded the seed into the new conversation's
  // initial query but never removed it from the URL, unlike the follow-up
  // effect above which explicitly promises to. Left in place, a reload of
  // that same `?seed=` URL (a fresh mount, so `consumedSeedRef` resets to
  // null) found the session already active and silently replayed the seed
  // as a duplicate follow-up message into the running conversation.
  it("strips `?seed=` from the URL once `handleStart` consumes it, so a reload can't replay it", async () => {
    state.sessionLoading = false;
    state.session = null;
    state.createConversation.mockImplementation((_input, options) => {
      options.onSuccess({ conversation_id: "conv-1" });
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/environment/setup?seed=fix+my+thing"]}>
          <EnvironmentSetupScreen />
          <LocationSearchDisplay />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("location-search").textContent).toContain("seed");

    await user.click(await screen.findByTestId("environment-setup-begin"));

    expect(state.createConversation).toHaveBeenCalledWith(
      expect.objectContaining({ query: "fix my thing" }),
      expect.anything(),
    );
    await waitFor(() =>
      expect(screen.getByTestId("location-search").textContent).not.toContain(
        "seed",
      ),
    );
  });

  // Regression: `handleStart` stripped `?seed=` from the URL before knowing
  // whether `createConversation` would succeed. The seed text only ever
  // lived in that URL param, so a failure left nowhere for it to come back
  // from -- clicking "Begin" again launched a generic-prompt conversation
  // instead of retrying with the context the user (or a "Fix with agent"
  // deep link) originally provided.
  it("restores `?seed=` when starting the conversation fails, so retrying still uses it", async () => {
    state.sessionLoading = false;
    state.session = null;
    state.createConversation.mockImplementation((_input, options) => {
      options.onError(new Error("network blip"));
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/environment/setup?seed=fix+my+thing"]}>
          <EnvironmentSetupScreen />
          <LocationSearchDisplay />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByTestId("environment-setup-begin"));

    expect(state.createConversation).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ query: "fix my thing" }),
      expect.anything(),
    );
    await waitFor(() =>
      expect(screen.getByTestId("location-search").textContent).toContain(
        "seed",
      ),
    );

    await user.click(await screen.findByTestId("environment-setup-begin"));

    expect(state.createConversation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ query: "fix my thing" }),
      expect.anything(),
    );
  });
});

describe("Environment setup backend-change guard", () => {
  it("stops rendering the studio once the active backend changes mid-mount, with no accompanying navigation", async () => {
    // Arrange — mounts under the local backend with an active session; the
    // BackendSelector's own redirect (@spec BM-002) lands on the next tick,
    // but `ManageBackendsModal` calls `setActive` directly with no
    // navigation, same as the already-fixed `automation-detail.tsx` case.
    state.sessionLoading = false;
    state.session = { id: "session-1", conversationId: "conv-1" };

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <ActiveBackendProvider>
          <MemoryRouter initialEntries={["/environment/setup"]}>
            <EnvironmentSetupScreen />
          </MemoryRouter>
        </ActiveBackendProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId("chat-stub")).toBeInTheDocument();

    // Act — flip the active backend with no accompanying navigation.
    setActiveSelection({ backendId: cloudBackend.id });

    // Assert — the studio (still holding the previous backend's
    // conversation id) is gone instead of continuing to post/render
    // against the newly-active backend.
    await waitFor(() => {
      expect(screen.queryByTestId("environment-setup")).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId("chat-stub")).not.toBeInTheDocument();
  });
});

describe("Environment setup session start failure", () => {
  it("surfaces an error instead of stranding the user when starting the session fails", async () => {
    // The conversation itself was created successfully -- only the session
    // row failed to save. Without an `onError` here, `conversationId` never
    // gets set and the screen silently sits on "start a new session" forever
    // with no indication that anything went wrong.
    state.sessionLoading = false;
    state.session = null;
    state.createConversation.mockImplementation((_input, options) => {
      options.onSuccess({ conversation_id: "conv-1" });
    });
    state.startSession.mockImplementation((_conversationId, options) => {
      options.onError(new Error("insert failed"));
    });

    renderScreen("/environment/setup");
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("environment-setup-begin"));

    await waitFor(() => expect(displayErrorToast).toHaveBeenCalledTimes(1));
    expect(displayErrorToast).toHaveBeenCalledWith(
      "ENVIRONMENT$STUDIO_START_ERROR",
    );
    expect(screen.getByTestId("environment-setup-start")).toBeInTheDocument();
  });

  // Regression: a failed `startSession` left a real, orphaned agent-server
  // conversation behind every time (the conversation itself had already been
  // created successfully before the session row failed to save), since
  // nothing ever cleaned it up on that path.
  it("deletes the just-created conversation when starting its session fails", async () => {
    state.sessionLoading = false;
    state.session = null;
    state.createConversation.mockImplementation((_input, options) => {
      options.onSuccess({ conversation_id: "conv-orphan" });
    });
    state.startSession.mockImplementation((_conversationId, options) => {
      options.onError(new Error("insert failed"));
    });

    renderScreen("/environment/setup");
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("environment-setup-begin"));

    await waitFor(() =>
      expect(state.deleteConversation).toHaveBeenCalledWith("conv-orphan"),
    );
  });

  // Case study (case-studies/onboarding): the setup conversation was titled
  // by the backend from a later "[onboarding result]" receipt.
  it("names the setup conversation when it starts", async () => {
    state.sessionLoading = false;
    state.session = null;
    state.createConversation.mockImplementation((_input, options) => {
      options.onSuccess({ conversation_id: "conv-setup" });
    });

    renderScreen("/environment/setup");
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("environment-setup-begin"));

    await waitFor(() =>
      expect(state.updateConversationTitle).toHaveBeenCalledWith(
        "conv-setup",
        "ENVIRONMENT$STUDIO_TITLE",
      ),
    );
  });

  // Regression: this failure used to always show the generic, unrelated
  // "Could not load the environment profile." copy, and a genuine transient
  // org-lookup failure (the standing Supabase/PostgREST incident) was
  // indistinguishable from real Supabase misconfiguration -- both surfaced
  // as "onboarding session storage is not configured" verbatim.
  it("shows an org-specific message when the session fails because the org could not be resolved", async () => {
    state.sessionLoading = false;
    state.session = null;
    state.createConversation.mockImplementation((_input, options) => {
      options.onSuccess({ conversation_id: "conv-1" });
    });
    state.startSession.mockImplementation((_conversationId, options) => {
      options.onError(
        new Error("onboarding session organization not resolved"),
      );
    });

    renderScreen("/environment/setup");
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("environment-setup-begin"));

    await waitFor(() =>
      expect(displayErrorToast).toHaveBeenCalledWith(
        "ENVIRONMENT$STUDIO_START_ERROR_ORG",
      ),
    );
  });
});

describe("Environment setup on a Cloud backend", () => {
  it("explains the studio needs a local backend instead of starting a session it cannot drive", async () => {
    // Arrange
    state.sessionLoading = false;
    state.session = null;
    setActiveSelection({ backendId: cloudBackend.id });

    // Act
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ActiveBackendProvider>
          <MemoryRouter initialEntries={["/environment/setup"]}>
            <EnvironmentSetupScreen />
          </MemoryRouter>
        </ActiveBackendProvider>
      </QueryClientProvider>,
    );

    // Assert
    expect(
      await screen.findByTestId("environment-setup-cloud-unsupported"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("environment-setup-begin"),
    ).not.toBeInTheDocument();
    expect(state.createConversation).not.toHaveBeenCalled();
  });
});
