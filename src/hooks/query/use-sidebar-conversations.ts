import React from "react";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { isSupabaseConfigured } from "#/lib/data-platform/client";
import {
  getConversationListRevision,
  readConversationListCache,
  subscribeConversationListEdits,
  writeConversationListCache,
  type ConversationListScope,
} from "#/lib/conversation-list-cache";
import {
  DEFAULT_CONVERSATIONS_PAGE_SIZE,
  usePaginatedConversations,
} from "./use-paginated-conversations";
import { useSupabaseSession } from "./use-supabase-session";

/** Owner of the remembered list on installs without sign-in. */
const NO_SIGN_IN_OWNER = "local";

/**
 * The sidebar's conversation list: `usePaginatedConversations`, plus the list
 * this user last saw on this backend as placeholder data until the server
 * answers. Only the sidebar gets the placeholder; code that acts on the list
 * (archiving, knowledge) keeps waiting for the real one.
 */
export function useSidebarConversations() {
  const { backend, orgId } = useActiveBackend();
  const { user } = useSupabaseSession();
  // Null until the session is known: no list before we know whose it is.
  const owner = isSupabaseConfigured ? (user?.id ?? null) : NO_SIGN_IN_OWNER;

  const scope = React.useMemo<ConversationListScope | null>(
    () => (owner ? { backendId: backend.id, orgId, owner } : null),
    [backend.id, orgId, owner],
  );
  // The user's own rename or delete shows before the server answers.
  const revision = React.useSyncExternalStore(
    subscribeConversationListEdits,
    getConversationListRevision,
  );
  const placeholder = React.useMemo(
    () => (scope ? readConversationListCache(scope) : undefined),
    // `revision` stands for the stored list, which is read from storage.
    [scope, revision],
  );

  const query = usePaginatedConversations(
    DEFAULT_CONVERSATIONS_PAGE_SIZE,
    placeholder,
  );
  const { data, dataUpdatedAt, isPlaceholderData } = query;

  // When the current scope took effect. Declared before the effect using it.
  const scopeSince = React.useRef(0);
  React.useEffect(() => {
    scopeSince.current = Date.now();
  }, [scope]);

  React.useEffect(() => {
    // The query cache is not keyed by user: a list fetched before this scope
    // applied may be the previous user's.
    if (
      !scope ||
      !data ||
      isPlaceholderData ||
      dataUpdatedAt < scopeSince.current
    )
      return;
    writeConversationListCache(scope, data.pages[0]?.items ?? []);
  }, [scope, data, isPlaceholderData, dataUpdatedAt]);

  return query;
}
