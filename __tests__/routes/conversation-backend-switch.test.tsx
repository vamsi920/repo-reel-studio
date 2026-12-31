import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import {
  __resetActiveStoreForTests,
  setActiveSelection,
  setRegisteredBackends,
} from "#/api/backend-registry/active-store";
import { ActiveBackendProvider } from "#/contexts/active-backend-context";
import { NavigationProvider } from "#/context/navigation-context";
import ConversationView from "#/routes/conversation";
import type { Backend } from "#/api/backend-registry/types";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";

// Mock the underlying service the conversation queries depend on.
vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({
    default: { batchGetAppConversations: vi.fn() },
  }),
);

// Stub the heavy presentational subtree so the test focuses on the route's
// teardown behaviour, not the conversation UI.
vi.mock(
  "#/components/features/conversation/conversation-main/conversation-main",
  () => ({
    ConversationMain: () => <div data-testid="conversation-main" />,
  }),
);
vi.mock(
  "#/components/features/conversation/conversation-main/conversation-mobile-panel-page",
  () => ({
    ConversationMobilePanelPage: () => <div data-testid="conversation-panel" />,
  }),
);
vi.mock("#/wrapper/event-handler", () => ({
  EventHandler: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("#/contexts/websocket-provider-wrapper", () => ({
  WebSocketProviderWrapper: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("#/hooks/query/use-task-polling", () => ({
  useTaskPollingController: () => ({
    isTask: false,
    taskStatus: null,
    taskDetail: null,
  }),
}));
vi.mock("#/hooks/query/use-is-authed", () => ({
  useIsAuthed: () => ({ data: true }),
}));
vi.mock("#/api/cloud/conversation-service.api", () => ({
  resumeCloudSandbox: vi.fn(),
}));

const archive = vi.hoisted(() => ({
  getArchivedConversation: vi.fn(),
  isConversationDeleted: vi.fn(() => false),
}));
vi.mock("#/lib/data-platform/conversation-archive", () => archive);

function CurrentPath() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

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

const CLOUD_CONVERSATION_ID = "conv-cloud";

function makeConversation(id: string): AppConversation {
  return {
    id,
    created_by_user_id: null,
    selected_repository: null,
    selected_branch: null,
    git_provider: null,
    title: "Test",
    trigger: null,
    pr_number: [],
    llm_model: null,
    metrics: null,
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
    execution_status: null,
    sandbox_status: null,
    conversation_url: "https://sandbox.example.com/api",
    session_api_key: null,
    sandbox_id: null,
    sub_conversation_ids: [],
  };
}

function renderConversation() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <MemoryRouter initialEntries={[`/conversations/${CLOUD_CONVERSATION_ID}`]}>
      <QueryClientProvider client={queryClient}>
        <ActiveBackendProvider>
          <NavigationProvider
            value={{
              currentPath: `/conversations/${CLOUD_CONVERSATION_ID}`,
              conversationId: CLOUD_CONVERSATION_ID,
              isNavigating: false,
              navigate: vi.fn(),
            }}
          >
            <Routes>
              <Route
                path="/conversations/:conversationId"
                element={<ConversationView />}
              />
              <Route path="*" element={null} />
            </Routes>
            <CurrentPath />
          </NavigationProvider>
        </ActiveBackendProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  __resetActiveStoreForTests();
  vi.mocked(
    AgentServerConversationService.batchGetAppConversations,
  ).mockReset();
  vi.mocked(
    AgentServerConversationService.batchGetAppConversations,
  ).mockResolvedValue([makeConversation(CLOUD_CONVERSATION_ID)]);
  setRegisteredBackends([localBackend, cloudBackend]);
});

afterEach(() => {
  window.localStorage.clear();
  __resetActiveStoreForTests();
});

describe("conversation route — backend switch", () => {
  it("tears down the conversation view when the active backend changes mid-conversation", async () => {
    // Arrange — the cloud conversation renders while the cloud backend is active.
    setActiveSelection({ backendId: cloudBackend.id });
    renderConversation();
    expect(await screen.findByTestId("conversation-main")).toBeInTheDocument();

    // Act — switch to the local backend without leaving the conversation.
    setActiveSelection({ backendId: localBackend.id });

    // Assert — the subtree unmounts instead of rendering the cloud
    // conversation under the local backend, so its per-conversation queries
    // cannot fire against a backend the id is foreign to.
    await waitFor(() => {
      expect(screen.queryByTestId("conversation-main")).not.toBeInTheDocument();
    });
  });
});

describe("conversation route — missing chat", () => {
  it.each([
    ["opens the saved transcript of a chat from another environment", false],
    ["returns to the list when the user deleted the chat", true],
  ])("%s", async (_case, deleted) => {
    setActiveSelection({ backendId: localBackend.id });
    vi.mocked(
      AgentServerConversationService.batchGetAppConversations,
    ).mockResolvedValue([null]);
    archive.getArchivedConversation.mockResolvedValue({
      conversation_id: CLOUD_CONVERSATION_ID,
    });
    archive.isConversationDeleted.mockReturnValue(deleted);

    renderConversation();

    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent(
        deleted
          ? /^\/conversations$/
          : `/conversations/archived/${CLOUD_CONVERSATION_ID}`,
      ),
    );
  });
});

describe("conversation route — lookup failed", () => {
  // Seen live 2026-12-31: a chat running a 90 s command jumped by itself to
  // "This chat ran in your other environment ... No saved messages yet"
  // because a failed lookup was read as "this chat does not exist here".
  it("stays on the chat and tries again when the lookup fails instead of calling it missing", async () => {
    // Arrange — the first lookup fails (network or a busy server), the next works.
    setActiveSelection({ backendId: localBackend.id });
    archive.getArchivedConversation.mockClear();
    archive.getArchivedConversation.mockResolvedValue({
      conversation_id: CLOUD_CONVERSATION_ID,
    });
    archive.isConversationDeleted.mockReturnValue(false);
    vi.mocked(
      AgentServerConversationService.batchGetAppConversations,
    ).mockRejectedValue(new Error("Network Error"));

    // Act — the server cannot be reached for a while, then answers.
    renderConversation();
    await new Promise((resolve) => {
      setTimeout(resolve, 1_000);
    });
    expect(archive.getArchivedConversation).not.toHaveBeenCalled();
    expect(screen.getByTestId("path")).toHaveTextContent(
      `/conversations/${CLOUD_CONVERSATION_ID}`,
    );
    vi.mocked(
      AgentServerConversationService.batchGetAppConversations,
    ).mockResolvedValue([makeConversation(CLOUD_CONVERSATION_ID)]);

    // Assert — the chat opens once the server answers; it never left the route.
    expect(
      await screen.findByTestId("conversation-main", {}, { timeout: 8_000 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("path")).toHaveTextContent(
      `/conversations/${CLOUD_CONVERSATION_ID}`,
    );
    expect(archive.getArchivedConversation).not.toHaveBeenCalled();
  }, 15_000);
});
