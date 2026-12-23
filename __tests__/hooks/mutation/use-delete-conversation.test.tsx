import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HttpError } from "@openhands/typescript-client";
import { describe, expect, it, vi } from "vitest";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";
import {
  readConversationListCache,
  writeConversationListCache,
} from "#/lib/conversation-list-cache";
import { useDeleteConversation } from "#/hooks/mutation/use-delete-conversation";
import { useEventStore } from "#/stores/use-event-store";
import type { TeamWorkspace } from "#/lib/teams/types";

const teams = vi.hoisted(() => ({
  listWorkspaces: vi.fn(async (): Promise<unknown[]> => []),
  deleteWorkspace: vi.fn(async (_id: string) => undefined),
  resolveActiveTeam: vi.fn(async (): Promise<unknown> => null),
}));

vi.mock("#/lib/data-platform/repositories/team-repository", () => ({
  teamRepository: {
    listWorkspaces: teams.listWorkspaces,
    deleteWorkspace: teams.deleteWorkspace,
  },
}));

vi.mock(
  "#/lib/data-platform/repositories/repository-identity",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    resolveActiveTeam: teams.resolveActiveTeam,
  }),
);

function teamWorkspace(id: string, path: string): TeamWorkspace {
  return {
    id,
    name: null,
    path,
    backendId: "backend",
    visibility: "team",
    myRole: "owner",
    memberCount: 1,
    createdByEmail: null,
    createdAt: "",
    updatedAt: "",
  };
}

describe("useDeleteConversation", () => {
  it("invalidates the conversation list and start-tasks queries on settle", async () => {
    vi.spyOn(
      AgentServerConversationService,
      "deleteConversation",
    ).mockResolvedValue(undefined);

    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useDeleteConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ conversationId: "conv-1" });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["user", "conversations"],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["start-tasks"],
      });
    });
  });

  it("still invalidates both queries when the delete request fails", async () => {
    vi.spyOn(
      AgentServerConversationService,
      "deleteConversation",
    ).mockRejectedValue(new Error("boom"));

    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useDeleteConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    await expect(
      result.current.mutateAsync({ conversationId: "conv-1" }),
    ).rejects.toThrow("boom");

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["user", "conversations"],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["start-tasks"],
      });
    });
  });

  const renderDelete = () =>
    renderHook(() => useDeleteConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    });

  it("sends one request when the delete is confirmed twice", async () => {
    let finish: () => void = () => {};
    const remove = vi
      .spyOn(AgentServerConversationService, "deleteConversation")
      .mockReset()
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    const { result } = renderDelete();

    const first = result.current.mutateAsync({ conversationId: "twice" });
    const second = result.current.mutateAsync({ conversationId: "twice" });
    await waitFor(() => expect(remove).toHaveBeenCalled());
    finish();
    await Promise.all([first, second]);

    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("drops what the tab cached of the deleted chat, and nothing of other chats", async () => {
    vi.spyOn(
      AgentServerConversationService,
      "deleteConversation",
    ).mockResolvedValue(undefined);
    const queryClient = new QueryClient();
    const chatKey = (id: string) => ["user", "conversation", id, "local", null];
    const historyKey = (id: string) => ["conversation-history", id, null, null];
    for (const id of ["cached", "other"]) {
      queryClient.setQueryData(chatKey(id), { id });
      queryClient.setQueryData(historyKey(id), { events: [] });
    }
    useEventStore.getState().clearEventsForConversation("cached");
    const { result } = renderHook(() => useDeleteConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current.mutateAsync({ conversationId: "cached" });

    // null is what the server answers for a chat that is gone, so a studio
    // shows its "start again" screen at once.
    expect(queryClient.getQueryData(chatKey("cached"))).toBeNull();
    expect(queryClient.getQueryData(historyKey("cached"))).toBeUndefined();
    expect(useEventStore.getState().loadedConversationId).toBeNull();
    expect(queryClient.getQueryData(chatKey("other"))).toEqual({ id: "other" });
    expect(queryClient.getQueryData(historyKey("other"))).toBeDefined();

    useEventStore.getState().clearEventsForConversation("other");
    await result.current.mutateAsync({ conversationId: "cached" });
    expect(useEventStore.getState().loadedConversationId).toBe("other");
  });

  it.each([
    { outcome: "leaves the lists once deleted", fails: false, left: ["other"] },
    {
      outcome: "stays in the lists when the delete fails",
      fails: true,
      left: ["row", "other"],
    },
  ])("a conversation $outcome", async ({ fails, left }) => {
    const remove = vi.spyOn(
      AgentServerConversationService,
      "deleteConversation",
    );
    if (fails) remove.mockRejectedValue(new Error("boom"));
    else remove.mockResolvedValue(undefined);
    const listKey = ["user", "conversations", "paginated", 20, "local", null];
    const scope = { backendId: "local", orgId: null, owner: "alice" };
    const items = [{ id: "row" }, { id: "other" }] as AppConversation[];
    const queryClient = new QueryClient();
    queryClient.setQueryData(listKey, {
      pages: [{ items, next_page_id: null }],
      pageParams: [undefined],
    });
    writeConversationListCache(scope, items);
    const { result } = renderHook(() => useDeleteConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    await result.current
      .mutateAsync({ conversationId: "row" })
      .catch(() => undefined);

    const shown = queryClient.getQueryData<{
      pages: { items: AppConversation[] }[];
    }>(listKey);
    expect(shown?.pages[0].items.map((item) => item.id)).toEqual(left);
    expect(
      readConversationListCache(scope)?.pages[0].items.map((item) => item.id),
    ).toEqual(left);
  });

  // BF-406: the server answers a delete only once a running chat's current
  // step ends, and the row stayed listed until then.
  it("hides the row at once while the server is still deleting it", async () => {
    let finish: () => void = () => undefined;
    vi.spyOn(
      AgentServerConversationService,
      "deleteConversation",
    ).mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const listKey = ["user", "conversations", "paginated", 20, "local", null];
    const scope = { backendId: "local", orgId: null, owner: "alice" };
    const items = [{ id: "row" }, { id: "other" }] as AppConversation[];
    const queryClient = new QueryClient();
    queryClient.setQueryData(listKey, {
      pages: [{ items, next_page_id: null }],
      pageParams: [undefined],
    });
    writeConversationListCache(scope, items);
    const { result } = renderHook(() => useDeleteConversation(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    const deletion = result.current.mutateAsync({ conversationId: "row" });

    await waitFor(() => {
      const shown = queryClient.getQueryData<{
        pages: { items: AppConversation[] }[];
      }>(listKey);
      expect(shown?.pages[0].items.map((item) => item.id)).toEqual(["other"]);
    });
    expect(
      readConversationListCache(scope)?.pages[0].items.map((item) => item.id),
    ).toEqual(["other"]);
    finish();
    await deletion;
  });

  it("puts the row back when a delete confirmed twice fails", async () => {
    let fail: (error: Error) => void = () => undefined;
    vi.spyOn(
      AgentServerConversationService,
      "deleteConversation",
    ).mockReturnValue(
      new Promise<void>((_resolve, reject) => {
        fail = reject;
      }),
    );
    const listKey = ["user", "conversations", "paginated", 20, "local", null];
    const items = [{ id: "row" }, { id: "other" }] as AppConversation[];
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    queryClient.setQueryData(listKey, {
      pages: [{ items, next_page_id: null }],
      pageParams: [undefined],
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const first = renderHook(() => useDeleteConversation(), { wrapper });
    const second = renderHook(() => useDeleteConversation(), { wrapper });

    const one = first.result.current
      .mutateAsync({ conversationId: "row" })
      .catch(() => undefined);
    await waitFor(() =>
      expect(
        AgentServerConversationService.deleteConversation,
      ).toHaveBeenCalled(),
    );
    const two = second.result.current
      .mutateAsync({ conversationId: "row" })
      .catch(() => undefined);
    fail(new Error("boom"));
    await Promise.all([one, two]);

    const shown = queryClient.getQueryData<{
      pages: { items: AppConversation[] }[];
    }>(listKey);
    expect(shown?.pages[0].items.map((item) => item.id)).toEqual([
      "row",
      "other",
    ]);
  });

  it("counts a 400 for a conversation that is already gone as deleted", async () => {
    vi.spyOn(
      AgentServerConversationService,
      "deleteConversation",
    ).mockRejectedValue(new HttpError(400, "Bad Request"));
    vi.spyOn(
      AgentServerConversationService,
      "batchGetAppConversations",
    ).mockResolvedValue([null]);
    const { result } = renderDelete();

    await expect(
      result.current.mutateAsync({ conversationId: "gone" }),
    ).resolves.toBeUndefined();
  });

  it("still fails on a 400 while the conversation exists", async () => {
    vi.spyOn(
      AgentServerConversationService,
      "deleteConversation",
    ).mockRejectedValue(new HttpError(400, "Bad Request"));
    vi.spyOn(
      AgentServerConversationService,
      "batchGetAppConversations",
    ).mockResolvedValue([{ id: "here" } as AppConversation]);
    const { result } = renderDelete();

    await expect(
      result.current.mutateAsync({ conversationId: "here" }),
    ).rejects.toThrow("Bad Request");
  });

  // @spec BF-290 — a chat without a project leaves no team workspace behind
  it("removes the per-chat workspace rows of a deleted chat, and never a chosen folder", async () => {
    const conversationId = "ab3909ca-1111-4222-8333-444455556666";
    const hex = conversationId.replace(/-/g, "");
    vi.spyOn(
      AgentServerConversationService,
      "deleteConversation",
    ).mockResolvedValue(undefined);
    teams.resolveActiveTeam.mockResolvedValue({
      id: "team-1",
      name: "Personal",
      isPersonal: true,
      role: "owner",
    });
    teams.listWorkspaces.mockResolvedValue([
      // The same folder registered under two backends.
      teamWorkspace("ws-a", `/home/openhands/workspace/project/${hex}`),
      teamWorkspace("ws-b", `/home/openhands/workspace/project/${hex}/`),
      teamWorkspace(
        "ws-other-chat",
        "/home/openhands/workspace/project/dbf3b74a000000000000000000000000",
      ),
      teamWorkspace("ws-repo", "/Users/me/code/shop"),
    ]);
    const { result } = renderDelete();

    await result.current.mutateAsync({ conversationId });

    await waitFor(() =>
      expect(teams.deleteWorkspace.mock.calls.map(([id]) => id)).toEqual([
        "ws-a",
        "ws-b",
      ]),
    );
  });
});
