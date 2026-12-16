import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HttpError } from "@openhands/typescript-client";
import { describe, expect, it, vi } from "vitest";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";
import { useDeleteConversation } from "#/hooks/mutation/use-delete-conversation";
import { useEventStore } from "#/stores/use-event-store";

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
});
