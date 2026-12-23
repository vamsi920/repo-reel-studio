import { useMutation, useQueryClient } from "@tanstack/react-query";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { deleteConversationAndArchive } from "#/lib/data-platform/conversation-archive";
import { removeConversationScratchWorkspaces } from "#/lib/teams/scratch-workspaces";
import { useEventStore } from "#/stores/use-event-store";
import { getHttpResponseStatus } from "#/utils/api-error-message";
import { clearConversationLocalStorage } from "#/utils/conversation-local-storage";
import { editConversationListCache } from "#/lib/conversation-list-cache";
import { removeConversationFromLists } from "./conversation-mutation-utils";

/** Deletes under way, so a second confirm joins the first one's request. */
const deletionsInFlight = new Map<string, Promise<void>>();

/**
 * The agent-server answers 400 (cloud: 404) when the conversation is already
 * gone. That is what was asked for, so only a conversation that still exists
 * makes it an error.
 */
async function deleteUnlessGone(conversationId: string): Promise<void> {
  try {
    await AgentServerConversationService.deleteConversation(conversationId);
  } catch (error) {
    const status = getHttpResponseStatus(error);
    if (status !== 400 && status !== 404) throw error;
    const [conversation] =
      await AgentServerConversationService.batchGetAppConversations([
        conversationId,
      ]).catch(() => {
        throw error;
      });
    if (conversation) throw error;
  }
}

function deleteOnce(conversationId: string): Promise<void> {
  const running = deletionsInFlight.get(conversationId);
  if (running) return running;
  const deletion = deleteConversationAndArchive(conversationId, () =>
    deleteUnlessGone(conversationId),
  )
    .then(() => {
      // A chat without a project leaves its own folder registered as a team
      // workspace; it goes with the chat. Not awaited: the chat is gone either way.
      removeConversationScratchWorkspaces(conversationId);
    })
    .finally(() => deletionsInFlight.delete(conversationId));
  deletionsInFlight.set(conversationId, deletion);
  return deletion;
}

export const useDeleteConversation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (variables: { conversationId: string }) =>
      deleteOnce(variables.conversationId),
    // The server answers only once a running chat's current step ends, which
    // can take minutes (BF-406). The row goes at once; a failed delete puts
    // the lists back as they were.
    onMutate: async ({ conversationId }) => {
      // A second confirm joins the first delete; only the first one may
      // restore the lists, or it would restore them without the row.
      if (deletionsInFlight.has(conversationId)) return undefined;
      const lists = { queryKey: ["user", "conversations"] };
      await queryClient.cancelQueries(lists);
      const shown = queryClient.getQueriesData(lists);
      let remembered: Parameters<
        Parameters<typeof editConversationListCache>[0]
      >[0] = [];
      editConversationListCache((items) => {
        remembered = items;
        return items;
      });
      removeConversationFromLists(queryClient, conversationId);
      return { shown, remembered };
    },
    onError: (_error, _variables, context) => {
      if (!context) return;
      context.shown.forEach(([key, data]) =>
        queryClient.setQueryData(key, data),
      );
      const { remembered } = context;
      if (remembered.length > 0) editConversationListCache(() => remembered);
    },
    onSuccess: async (_, { conversationId }) => {
      clearConversationLocalStorage(conversationId);
      // A studio reads its chat from these caches and would go on showing the
      // deleted one with live controls. null is the server's answer for a
      // chat that is gone; a refetch under way must not put it back.
      const chat = { queryKey: ["user", "conversation", conversationId] };
      await queryClient.cancelQueries(chat);
      queryClient.setQueriesData(chat, null);
      await queryClient.cancelQueries({ queryKey: ["user", "conversations"] });
      removeConversationFromLists(queryClient, conversationId);
      queryClient.removeQueries({
        queryKey: ["conversation-history", conversationId],
      });
      const eventStore = useEventStore.getState();
      if (eventStore.loadedConversationId === conversationId) {
        eventStore.clearEvents();
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["user", "conversations"] });
      // Mirror useCreateConversation: cloud surfaces in-flight
      // conversations via useStartTasks, so invalidate that key too so the
      // panel refreshes regardless of whether the deleted item was a ready
      // conversation or a still-provisioning start task.
      queryClient.invalidateQueries({ queryKey: ["start-tasks"] });
    },
  });
};
