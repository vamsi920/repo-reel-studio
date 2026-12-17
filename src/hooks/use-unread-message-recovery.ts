import React from "react";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { UNREAD_MESSAGE_PROMPT } from "#/constants/unread-message";
import { unreadUserMessageId } from "#/lib/agent/unread-message";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { useEventStore } from "#/stores/use-event-store";
import { isStudioPlumbingEvent } from "#/utils/studio-plumbing-event";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";

/** Long enough for the server to start a run for the message on its own. */
const SETTLE_MS = 2_000;
/** Spreads tabs showing the same chat, so the first prompt cancels the rest. */
const TAB_SPREAD_MS = 1_500;

/**
 * Asks the agent to act on a message it finished without reading. Without it
 * the message stays in the chat unanswered and the agent shows as done.
 */
export function useUnreadMessageRecovery(conversationId: string | null): void {
  const isFinished = useConversationStateStore(
    (state) => state.execution_status === ExecutionStatus.FINISHED,
  );
  const eventCount = useEventStore((state) => state.events.length);
  const promptedForRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!conversationId || !isFinished) return undefined;
    const { events } = useEventStore.getState();
    const unreadId = unreadUserMessageId(events, Date.now());
    if (!unreadId || promptedForRef.current === unreadId) return undefined;
    // A studio's receipt is not something the user said. Its own page decides
    // whether the agent must react; here it only cost a confused extra answer.
    const unread = events.find((event) => String(event.id) === unreadId);
    if (unread && isStudioPlumbingEvent(unread)) return undefined;
    const timer = setTimeout(
      () => {
        promptedForRef.current = unreadId;
        // Best effort: the message itself is safe, and the user can resend it.
        void AgentServerConversationService.sendMessage(conversationId, {
          role: "user",
          content: [{ type: "text", text: UNREAD_MESSAGE_PROMPT }],
        }).catch(() => {});
      },
      SETTLE_MS + Math.random() * TAB_SPREAD_MS,
    );
    return () => clearTimeout(timer);
  }, [conversationId, isFinished, eventCount]);
}
