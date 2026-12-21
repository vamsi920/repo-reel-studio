import { useMutation, useQueryClient } from "@tanstack/react-query";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { renameConversationInCache } from "./conversation-mutation-utils";

export const useUpdateConversation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (variables: { conversationId: string; newTitle: string }) =>
      AgentServerConversationService.updateConversationTitle(
        variables.conversationId,
        variables.newTitle,
      ),
    onMutate: async ({ conversationId, newTitle }) => {
      // A read under way would bring the old title back.
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ["user", "conversations"] }),
        queryClient.cancelQueries({
          queryKey: ["user", "conversation", conversationId],
        }),
      ]);
      return {
        previousTitle: renameConversationInCache(
          queryClient,
          conversationId,
          newTitle,
        ),
      };
    },
    onError: (_error, { conversationId }, context) => {
      if (context?.previousTitle === undefined) return;
      renameConversationInCache(
        queryClient,
        conversationId,
        context.previousTitle,
      );
    },
    onSettled: (data, error, variables) => {
      // Invalidate and refetch the conversation list to show the updated title
      queryClient.invalidateQueries({
        queryKey: ["user", "conversations"],
      });

      // Also invalidate the specific conversation query
      queryClient.invalidateQueries({
        queryKey: ["user", "conversation", variables.conversationId],
      });
    },
  });
};
