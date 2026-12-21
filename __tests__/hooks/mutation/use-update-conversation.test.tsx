import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";
import {
  readConversationListCache,
  writeConversationListCache,
} from "#/lib/conversation-list-cache";
import { useUpdateConversation } from "#/hooks/mutation/use-update-conversation";

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: { updateConversationTitle: vi.fn() } }),
);

const LIST_KEY = ["user", "conversations", "paginated", 20, "cloud-1", "org-1"];
const DETAIL_KEY = ["user", "conversation", "conv-1", "cloud-1", "org-1"];

const SCOPE = { backendId: "cloud-1", orgId: "org-1", owner: "alice" };

describe("useUpdateConversation", () => {
  let queryClient: QueryClient;
  const titles = () => [
    queryClient.getQueryData<{ pages: { items: { title: string }[] }[] }>(
      LIST_KEY,
    )?.pages[0].items[0].title,
    queryClient.getQueryData<{ title: string }>(DETAIL_KEY)?.title,
    // What a reload shows until the server answers.
    readConversationListCache(SCOPE)?.pages[0].items[0].title,
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient();
    const conversation = { id: "conv-1", title: "Old title" };
    queryClient.setQueryData(LIST_KEY, {
      pages: [{ items: [conversation], next_page_id: null }],
    });
    queryClient.setQueryData(DETAIL_KEY, conversation);
    writeConversationListCache(SCOPE, [conversation as AppConversation]);
  });

  it("shows the new title at once and puts the old one back when renaming fails", async () => {
    let fail: (error: Error) => void = () => {};
    vi.mocked(
      AgentServerConversationService.updateConversationTitle,
    ).mockReturnValue(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    const { result } = renderHook(() => useUpdateConversation(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    act(() =>
      result.current.mutate({
        conversationId: "conv-1",
        newTitle: "New title",
      }),
    );
    await waitFor(() => expect(titles()).toEqual(Array(3).fill("New title")));

    act(() => fail(new Error("offline")));
    await waitFor(() => expect(titles()).toEqual(Array(3).fill("Old title")));
  });
});
