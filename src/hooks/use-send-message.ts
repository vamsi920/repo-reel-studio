import { useCallback } from "react";
import { useConversationWebSocket } from "#/contexts/conversation-websocket-context";
import { useOptionalConversationId } from "#/hooks/use-conversation-id";
import { MessageContent } from "#/api/conversation-service/agent-server-conversation-service.types";
import { containsMemoryBlock } from "#/lib/workspace-memory";
import { KT_DOCS_BLOCK_START } from "#/lib/knowledge/kt-format";
import { useWorkspaceMemoryContext } from "#/hooks/use-workspace-memory-context";
import { useAutoModelRouting } from "#/hooks/use-auto-model-routing";
import { syncSavedSecretsToChat } from "#/services/chat-secret-sync";

interface SendResult {
  queued: boolean; // true if message was queued for later delivery
}

/**
 * Sends user messages through the active conversation WebSocket.
 *
 * This is the one choke point every send site funnels through, so it is also
 * where workspace memory is attached. Injection is invisible: the user sees
 * their own message, the agent sees the memory block above it.
 */
export function useSendMessage() {
  // Optional: this hook is reachable from the home-page chat input shell.
  // Outside a conversation route, `conversationContext` is null anyway so
  // `send` is a no-op that returns `{ queued: false }`.
  const { conversationId } = useOptionalConversationId();

  // Get agent-server context (null outside a conversation provider)
  const conversationContext = useConversationWebSocket();
  const buildMemoryContext = useWorkspaceMemoryContext();
  const routeTurn = useAutoModelRouting();

  const send = useCallback(
    async (event: Record<string, unknown>): Promise<SendResult> => {
      if (conversationContext) {
        // Convert chat input payloads to agent-server message content.
        const { action, args } = event as {
          action: string;
          args?: {
            content?: string;
            image_urls?: string[];
            file_urls?: string[];
            timestamp?: string;
          };
        };

        const text = args?.content ?? "";
        const imageUrls = args?.image_urls ?? [];

        // An image on its own is a message too.
        if (action === "message" && (text || imageUrls.length > 0)) {
          // Workspace memory rides above the user's text. Resends already
          // carry a block, so never stack a second one.
          const memory =
            containsMemoryBlock(text) || text.includes(KT_DOCS_BLOCK_START)
              ? ""
              : buildMemoryContext(text);

          // Auto mode: pick the model for this turn (and switch to it) before
          // sending. Scored on the user's own text, never the memory block.
          // Never blocks the send: on any failure the turn uses the current
          // model.
          if (conversationId) {
            // A secret saved after this chat started reaches it now.
            await syncSavedSecretsToChat(conversationId);
            await routeTurn({
              conversationId,
              text,
              hasImages: imageUrls.length > 0,
            });
          }

          // Build agent-server message content array
          const content: Array<MessageContent> = [];
          const fullText = memory ? `${memory}\n\n${text}` : text;
          // Model providers refuse an empty text part.
          if (fullText) content.push({ type: "text", text: fullText });

          // Add images if present - using SDK's ImageContent format
          if (imageUrls.length > 0) {
            content.push({ type: "image", image_urls: imageUrls });
          }

          // Send via WebSocket context (uses correct host/port)
          const result = await conversationContext.sendMessage({
            role: "user",
            content,
          });
          return result;
        }
        return { queued: false };
      }
      return { queued: false };
    },
    [conversationContext, conversationId, buildMemoryContext, routeTurn],
  );

  return { send };
}
