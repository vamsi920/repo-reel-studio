import React from "react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import {
  setPendingConversationBusy,
  useOptimisticUserMessageStore,
} from "#/stores/optimistic-user-message-store";
import { useAgentState } from "#/hooks/use-agent-state";
import { useConversationWebSocket } from "#/contexts/conversation-websocket-context";
import { AgentState } from "#/types/agent-state";
import { useConversationStore } from "#/stores/conversation-store";
import { useSendMessage } from "#/hooks/use-send-message";
import { createChatMessage } from "#/services/chat-service";
import { useOptionalConversationId } from "#/hooks/use-conversation-id";
import { matchesPendingConversationId } from "#/utils/pending-task-message-link";
import { ImageCarousel } from "#/components/features/images/image-carousel";
import { ChatMessage } from "./chat-message";

/**
 * Renders the queue of locally-tracked user messages that have been submitted
 * but not yet echoed back through the WebSocket. Each message shows a faded
 * "sending" treatment until the server echoes a real `UserMessageEvent`
 * (which removes it via `consumeMatchingPendingMessage`). If the API rejects the
 * send, the message switches to an "error" state with a retry button.
 *
 * The queue is global but each entry is tagged with the conversation id it
 * was enqueued from; this component filters to only entries belonging to the
 * active conversation, so switching conversations never carries pending
 * bubbles over.
 */
export function PendingUserMessages() {
  const { t } = useTranslation("openhands");
  const { conversationId } = useOptionalConversationId();
  const pendingMessages = useOptimisticUserMessageStore(
    (state) => state.pendingMessages,
  );
  const markPendingMessageError = useOptimisticUserMessageStore(
    (state) => state.markPendingMessageError,
  );
  const markPendingMessageSending = useOptimisticUserMessageStore(
    (state) => state.markPendingMessageSending,
  );
  const markPendingMessageDispatched = useOptimisticUserMessageStore(
    (state) => state.markPendingMessageDispatched,
  );
  const removePendingMessage = useOptimisticUserMessageStore(
    (state) => state.removePendingMessage,
  );
  const restoreMessageToInputIfEmpty = useConversationStore(
    (state) => state.restoreMessageToInputIfEmpty,
  );
  const { send } = useSendMessage();
  const { curAgentState } = useAgentState();
  const connectionState = useConversationWebSocket()?.connectionState;
  // With the socket down the "running" state may be stale and the message
  // may never have arrived: then the watchdog must still offer a Retry.
  const agentBusy =
    curAgentState === AgentState.RUNNING && connectionState !== "CLOSED";

  // While the agent is inside a step the runtime holds the conversation, so
  // a message handed to it now is echoed only when that step ends, which
  // can be minutes for a long command. The watchdog must not call it failed.
  React.useEffect(() => {
    if (!conversationId) return undefined;
    setPendingConversationBusy(conversationId, agentBusy);
    return () => setPendingConversationBusy(conversationId, false);
  }, [conversationId, agentBusy]);

  const visibleMessages = React.useMemo(
    () =>
      conversationId
        ? pendingMessages.filter((message) =>
            matchesPendingConversationId(
              conversationId,
              message.conversationId,
            ),
          )
        : [],
    [pendingMessages, conversationId],
  );

  const handleRetry = React.useCallback(
    async (id: string) => {
      const message = useOptimisticUserMessageStore
        .getState()
        .pendingMessages.find((entry) => entry.id === id);
      if (!message) return;

      markPendingMessageSending(id);

      try {
        // Resend `content`, not `text`: `content` is what the first attempt
        // handed to the server (it carries the appended "Files uploaded: …"
        // block when there were attachments) and is what the echo is matched
        // against. Resending the bare bubble text silently dropped the
        // uploaded files from the agent's view.
        await send(
          createChatMessage(
            message.content,
            message.imageUrls,
            message.fileUrls,
            message.timestamp,
          ),
        );
        // The retry has actually reached the server now — Stop can no
        // longer prevent it, so stop offering it (see `dispatched` doc).
        markPendingMessageDispatched(id);
      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : t(I18nKey.CHAT_INTERFACE$FAILED_TO_SEND_MESSAGE);
        markPendingMessageError(id, errorMessage);
      }
    },
    [
      send,
      markPendingMessageError,
      markPendingMessageSending,
      markPendingMessageDispatched,
      t,
    ],
  );

  const handleStop = React.useCallback(
    (id: string, text: string) => {
      restoreMessageToInputIfEmpty(text);
      removePendingMessage(id);
    },
    [restoreMessageToInputIfEmpty, removePendingMessage],
  );

  const handleDismiss = React.useCallback(
    (id: string) => {
      removePendingMessage(id);
    },
    [removePendingMessage],
  );

  if (visibleMessages.length === 0) {
    return null;
  }

  return (
    <>
      {visibleMessages.map((message) => (
        <ChatMessage
          key={message.id}
          type="user"
          message={message.text}
          pendingStatus={message.status}
          onRetry={
            message.status === "error"
              ? () => handleRetry(message.id)
              : undefined
          }
          onDismiss={
            message.status === "error"
              ? () => handleDismiss(message.id)
              : undefined
          }
          onStop={
            message.status === "sending" && !message.dispatched
              ? () => handleStop(message.id, message.text)
              : undefined
          }
          sendingLabel={
            message.status === "sending" && message.dispatched && agentBusy
              ? t(I18nKey.CHAT_INTERFACE$MESSAGE_WAITING_FOR_STEP)
              : undefined
          }
        >
          {message.imageUrls.length > 0 && (
            <ImageCarousel size="small" images={message.imageUrls} />
          )}
        </ChatMessage>
      ))}
    </>
  );
}
