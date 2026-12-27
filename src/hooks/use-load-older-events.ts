import React from "react";
import EventService from "#/api/event-service/event-service.api";
import { useUserConversation } from "#/hooks/query/use-user-conversation";
import { useEventStore } from "#/stores/use-event-store";
import {
  INITIAL_HISTORY_PAGE_SIZE,
  useConversationHistory,
} from "#/hooks/query/use-conversation-history";
import { isTaskConversationId } from "#/utils/conversation-local-storage";
import { seedModelSwitchesFromHistory } from "#/hooks/chat/record-model-switch-message";
import type { OpenHandsEvent } from "#/types/agent-server/core";

const getEventTimestamp = (event: OpenHandsEvent): string | undefined =>
  "timestamp" in event ? event.timestamp : undefined;

interface UseLoadOlderEventsResult {
  /** True while a "load older" request is in flight. */
  isLoading: boolean;
  /**
   * Whether the server may have more events older than what we currently
   * have in the store. Starts `true` and flips to `false` after the server
   * returns a short page (i.e. it ran out of older events).
   */
  hasMore: boolean;
  /** Trigger one more older-events page. Resolves when the page is merged. */
  loadOlder: () => Promise<void>;
}

/**
 * REST-side companion to `useConversationHistory`: paginates older events
 * (`timestamp < oldest known`) into the event store on demand. Used by the
 * chat scroll handler to lazily backfill history when the user scrolls up.
 *
 * Server dependency: cloud pagination requires the timestamp comparison
 * fix from OpenHands/OpenHands#14399. The `EventService.searchEvents`
 * cloud path includes a fallback that returns an empty page to stop
 * pagination if the full request fails, so older-event pages will
 * gracefully degrade to a no-op on unpatched backends rather than
 * surfacing errors.
 */
export const useLoadOlderEvents = (
  conversationId?: string | null,
): UseLoadOlderEventsResult => {
  const isTaskConversation =
    !!conversationId && isTaskConversationId(conversationId);
  const realConversationId = isTaskConversation ? undefined : conversationId;

  const { data: conversation } = useUserConversation(conversationId ?? null);
  const { data: initialHistory, isFetched: isInitialHistoryFetched } =
    useConversationHistory(realConversationId ?? undefined);
  const addEvents = useEventStore((state) => state.addEvents);

  const [isLoading, setIsLoading] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(true);
  const isLoadingRef = React.useRef(false);
  const hasMoreRef = React.useRef(true);
  // The server's own cursor for the next older page. Paging by "timestamp
  // older than the oldest event shown" skips events (BF-573): the runtime
  // stamps the state update written after a client-tool call a fraction of a
  // millisecond BEFORE the call, so when a page ends on that update the call
  // is in neither page. Timestamps are only the fallback for servers that
  // give no cursor.
  const cursorRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    isLoadingRef.current = false;
    setIsLoading(false);
    cursorRef.current = null;

    if (isTaskConversation) {
      hasMoreRef.current = false;
      setHasMore(false);
      return;
    }

    hasMoreRef.current = true;
    setHasMore(true);
  }, [conversationId, isTaskConversation]);

  // Mirror the initial REST page: if the tail fetch already returned
  // everything, don't auto-trigger an older-events request on short chats.
  React.useEffect(() => {
    if (isTaskConversation || !isInitialHistoryFetched || !initialHistory) {
      return;
    }
    // A fresh tail page (first load or a refetch on return) is where older
    // paging starts again; events already in the store are deduplicated.
    cursorRef.current = initialHistory.nextPageId ?? null;
    if (!initialHistory.hasMore) {
      hasMoreRef.current = false;
      setHasMore(false);
    }
  }, [
    isTaskConversation,
    isInitialHistoryFetched,
    initialHistory,
    initialHistory?.hasMore,
    realConversationId,
  ]);

  const loadOlder = React.useCallback(async () => {
    if (
      !conversationId ||
      isTaskConversationId(conversationId) ||
      isLoadingRef.current ||
      !hasMoreRef.current
    ) {
      return;
    }

    // Cloud/local metadata (runtime URL, session key) isn't available on
    // start-task placeholder routes and may still be loading right after
    // redirect from `/conversations/task-{uuid}`.
    if (!conversation) {
      return;
    }

    const { events } = useEventStore.getState();
    const oldest = events[0];

    // No anchor yet — defer until the initial REST load has populated the
    // store (avoids fetching twice with the same `TIMESTAMP_DESC` window).
    if (!oldest) return;

    const oldestTimestamp = getEventTimestamp(oldest);
    if (!oldestTimestamp) {
      // Nothing paginate-able — treat as exhausted rather than surfacing an
      // error banner on brand-new conversations.
      hasMoreRef.current = false;
      setHasMore(false);
      return;
    }

    isLoadingRef.current = true;
    setIsLoading(true);
    const cursor = cursorRef.current;
    try {
      const page = await EventService.searchEvents(
        conversationId,
        conversation?.conversation_url ?? null,
        conversation?.session_api_key ?? null,
        {
          limit: INITIAL_HISTORY_PAGE_SIZE,
          sortOrder: "TIMESTAMP_DESC",
          ...(cursor ? { pageId: cursor } : { timestampLt: oldestTimestamp }),
        },
      );

      if (!Array.isArray(page.items)) {
        throw new Error(
          "Invalid older-events response: expected page.items to be an array.",
        );
      }

      // The user may have switched to a different conversation while this
      // request was in flight — the chat-panel tree (and this hook instance)
      // stays mounted across a conversation switch, so nothing else stops a
      // stale response from landing. `loadedConversationId` reflects whichever
      // conversation `clearEventsForConversation` last claimed the store for;
      // if it no longer matches, these events belong to a conversation the
      // store has already moved on from and must not be merged in.
      const stillActiveConversation =
        useEventStore.getState().loadedConversationId === conversationId;
      if (stillActiveConversation) {
        // A cursor that points at itself would load the same page forever.
        const next = page.next_page_id ?? null;
        cursorRef.current = next && next !== cursor ? next : null;
      }

      const older = [...page.items].reverse();
      if (older.length > 0 && stillActiveConversation) {
        addEvents(older);
        // The initial preload only seeds switches from the tail page; a switch
        // in an older page is hidden as a card but never seeded — silently lost.
        // Reseed over the merged `uiEvents` (idempotent) so it still surfaces.
        seedModelSwitchesFromHistory(
          conversationId,
          useEventStore.getState().uiEvents,
        );
      }
      // Stop only when the server gives no `next_page_id` AND the page is
      // short. Servers that don't fill in `next_page_id` for filtered queries
      // still return a full page while older history remains, so a full page
      // means "maybe more" (same rule as useConversationHistory). Skipped for a stale response: the
      // conversation-id-keyed effect above already reset this hook's
      // `hasMore` for whichever conversation is actually active now.
      const exhausted =
        !page.next_page_id && page.items.length < INITIAL_HISTORY_PAGE_SIZE;
      if (exhausted && stillActiveConversation) {
        hasMoreRef.current = false;
        setHasMore(false);
      }
    } finally {
      isLoadingRef.current = false;
      setIsLoading(false);
    }
  }, [
    conversationId,
    conversation,
    conversation?.conversation_url,
    conversation?.session_api_key,
    addEvents,
  ]);

  return { isLoading, hasMore, loadOlder };
};
