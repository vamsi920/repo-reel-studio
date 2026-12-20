import { useMutation, useQueryClient } from "@tanstack/react-query";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { deleteConversationAndArchive } from "#/lib/data-platform/conversation-archive";
import { removeConversationScratchWorkspaces } from "#/lib/teams/scratch-workspaces";
import { useEventStore } from "#/stores/use-event-store";
import { getHttpResponseStatus } from "#/utils/api-error-message";
import { clearConversationLocalStorage } from "#/utils/conversation-local-storage";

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
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["user", "conversations"] });
      const previousConversations = queryClient.getQueryData([
        "user",
        "conversations",
      ]);

      queryClient.setQueryData(
        ["user", "conversations"],
        (old: { conversation_id: string }[] | undefined) =>
          old?.filter(
            (conv) => conv.conversation_id !== variables.conversationId,
          ),
      );

      return { previousConversations };
    },

    onSuccess: async (_, { conversationId }) => {
      clearConversationLocalStorage(conversationId);
      // A studio reads its chat from these caches and would go on showing the
      // deleted one with live controls. null is the server's answer for a
      // chat that is gone; a refetch under way must not put it back.
      const chat = { queryKey: ["user", "conversation", conversationId] };
      await queryClient.cancelQueries(chat);
      queryClient.setQueriesData(chat, null);
      queryClient.removeQueries({
        queryKey: ["conversation-history", conversationId],
      });
      const eventStore = useEventStore.getState();
      if (eventStore.loadedConversationId === conversationId) {
        eventStore.clearEvents();
      }
    },

    onError: (err, variables, context) => {
      if (context?.previousConversations) {
        queryClient.setQueryData(
          ["user", "conversations"],
          context.previousConversations,
        );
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
