import { useQuery } from "@tanstack/react-query";
import { MessageSquare } from "lucide-react";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { isNoBackend } from "#/api/backend-registry/active-store";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useIsAuthed } from "#/hooks/query/use-is-authed";
import { I18nKey } from "#/i18n/declaration";
import type { CommandMenuItemDefinition } from "./command-menu-items";

/** The server's largest page: the most recent chats, whatever their folder. */
const SEARCHED_CHATS = 100;
const MIN_QUERY_LENGTH = 2;

/**
 * Chats for the command menu, fetched once somebody types: the sidebar only
 * loads them as it is scrolled, so an older chat could not be found by name.
 */
export function useChatItems(query: string): CommandMenuItemDefinition[] {
  const { data: isAuthed } = useIsAuthed();
  const active = useActiveBackend();
  const enabled =
    query.trim().length >= MIN_QUERY_LENGTH &&
    !!isAuthed &&
    !isNoBackend(active.backend);

  const { data } = useQuery({
    queryKey: [
      "user",
      "conversations",
      "command-menu",
      active.backend.id,
      active.orgId,
    ],
    queryFn: () =>
      AgentServerConversationService.searchConversations(SEARCHED_CHATS),
    enabled,
    staleTime: 15_000,
    meta: { disableToast: true },
  });

  if (!enabled || !data) return [];
  return data.items.flatMap((chat) =>
    chat.title
      ? [
          {
            id: `chat-${chat.id}` as const,
            group: "chats" as const,
            titleKey: I18nKey.COMMAND_MENU$GROUP_CHATS,
            descriptionKey: I18nKey.COMMAND_MENU$GROUP_CHATS,
            keywordsKey: I18nKey.COMMAND_MENU$GROUP_CHATS,
            title: chat.title,
            description:
              chat.selected_repository ??
              new Date(chat.updated_at).toLocaleString(),
            keywords: "",
            icon: <MessageSquare size={18} />,
            to: `/conversations/${chat.id}`,
          },
        ]
      : [],
  );
}
