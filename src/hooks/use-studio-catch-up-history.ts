import React from "react";
import EventService from "#/api/event-service/event-service.api";
import type { OpenHandsEvent } from "#/types/agent-server/core";
import {
  CATCH_UP_HISTORY_PAGE_SIZE,
  createCatchUpHistoryLoader,
} from "#/services/studio-catch-up-history";

/**
 * The history a studio catch-up should look at: the loaded events plus the
 * conversation's recent history back to the last receipt the page posted
 * (BF-570, BF-573). One walk per page and conversation; see
 * studio-catch-up-history.ts.
 */
export function useStudioCatchUpHistory(
  conversationId: string,
  conversationUrl: string | null,
  sessionApiKey: string | null,
  receiptPrefix: string,
): (events: readonly OpenHandsEvent[]) => Promise<OpenHandsEvent[]> {
  return React.useMemo(
    () =>
      createCatchUpHistoryLoader(receiptPrefix, async (pageId) => {
        const page = await EventService.searchEvents(
          conversationId,
          conversationUrl,
          sessionApiKey,
          {
            limit: CATCH_UP_HISTORY_PAGE_SIZE,
            sortOrder: "TIMESTAMP_DESC",
            ...(pageId ? { pageId } : {}),
          },
        );
        const items = Array.isArray(page.items) ? [...page.items] : [];
        return {
          items: items.reverse(),
          nextPageId: page.next_page_id ?? null,
        };
      }),
    [conversationId, conversationUrl, sessionApiKey, receiptPrefix],
  );
}
