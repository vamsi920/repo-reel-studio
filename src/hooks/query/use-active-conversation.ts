import { useEffect } from "react";
import { useOptionalConversationId } from "#/hooks/use-conversation-id";
import { useUserConversation } from "./use-user-conversation";
import ConversationService from "#/api/conversation-service/conversation-service.api";
import { isExecutionActive } from "#/utils/status";
import { ExecutionStatus } from "#/types/agent-server/core";
import { getDefaultConversationTitle } from "#/api/agent-server-adapter";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";

/**
 * How long after creation a conversation without a real title keeps
 * fast-polling for it even when the agent has already stopped: a short task
 * (`echo hi`) finishes before the title is generated.
 */
const TITLE_GRACE_MS = 3 * 60 * 1000;

/**
 * True while the conversation still waits for its generated title. Local
 * backends never return an empty title: the adapter fills in the
 * "Conversation <id>" placeholder, which counts as no title here.
 */
function isTitlePending(data: AppConversation): boolean {
  if (!data.title) return isExecutionActive(data.execution_status);
  if (data.title !== getDefaultConversationTitle(data.id)) return false;
  // The placeholder: poll while the agent works or the conversation is new,
  // but not forever for an old conversation that simply never got a title.
  if (data.execution_status === ExecutionStatus.RUNNING) return true;
  const createdAt = Date.parse(data.created_at ?? "");
  return Number.isFinite(createdAt) && Date.now() - createdAt < TITLE_GRACE_MS;
}

export const useActiveConversation = () => {
  // Optional: the chat input renders on the home page too (no conversation
  // route yet). The user-conversation query is gated on a real id below.
  const { conversationId } = useOptionalConversationId();

  // Task polling is handled by useTaskPolling hook
  const isTaskId = !!conversationId && conversationId.startsWith("task-");
  const actualConversationId =
    !conversationId || isTaskId ? null : conversationId;

  const userConversation = useUserConversation(
    actualConversationId,
    // Fast-poll (3 s) while: the sandbox URL is absent; the sandbox is PAUSED
    // (it keeps the stale conversation_url, so a missing-URL check alone misses
    // the wake-up); or the title is still pending (it lands asynchronously
    // after conversation_url is already set, sometimes after the run ends).
    (query) => {
      // A failed lookup is tried again soon: the chat page waits for a real
      // answer before it decides the chat is missing.
      if (query.state.status === "error") return 3000;
      const data = query.state.data;
      if (
        data &&
        (!data.conversation_url ||
          data.sandbox_status === "PAUSED" ||
          isTitlePending(data))
      ) {
        return 3000;
      }
      return 30000;
    },
  );

  useEffect(() => {
    const conversation = userConversation.data;
    ConversationService.setCurrentConversation(conversation || null);
    // Depend on the actual data object, not a narrower subset of its fields:
    // this fast-polls every 3s specifically because conversation_url/
    // session_api_key/title can populate on a later tick without
    // execution_status changing, and callers that read the cached singleton
    // (uploadFiles, getVSCodeUrl) need that later, complete snapshot.
  }, [conversationId, userConversation.data]);
  return userConversation;
};
