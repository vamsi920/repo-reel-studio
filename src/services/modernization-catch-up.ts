import EventService from "#/api/event-service/event-service.api";
import { createWorkspaceRunner } from "#/lib/modernization/replay-harness";
import {
  createModernizationResultPoster,
  findProjectForConversation,
  replayMissedModernizationCommands,
} from "#/services/modernization-control";
import { useEventStore } from "#/stores/use-event-store";
import type { OpenHandsEvent } from "#/types/agent-server/core";

const PAGE_SIZE = 100;
const MAX_PAGES = 10;

/**
 * Runs the studio commands the agent sent while nobody had the project open.
 * The page loads only the newest events, so older pages are read until the
 * last command this studio did run turns up. Never throws.
 */
export async function catchUpOnMissedCommands({
  conversationId,
  conversationUrl,
  sessionApiKey,
}: {
  conversationId: string;
  conversationUrl: string | null | undefined;
  sessionApiKey: string | null | undefined;
}): Promise<void> {
  const last = findProjectForConversation(conversationId, {
    allowActiveFallback: false,
  })?.handledActionIds?.at(-1);
  let events: OpenHandsEvent[] = [...useEventStore.getState().events];
  try {
    for (
      let page = 0;
      last !== undefined &&
      page < MAX_PAGES &&
      !events.some((e) => String(e.id) === last);
      page += 1
    ) {
      const oldest = events[0]?.timestamp;
      if (!oldest) break;
      const older = await EventService.searchEvents(
        conversationId,
        conversationUrl,
        sessionApiKey,
        { limit: PAGE_SIZE, sortOrder: "TIMESTAMP_DESC", timestampLt: oldest },
      );
      if (!older.items?.length) break;
      events = [...[...older.items].reverse(), ...events];
    }
  } catch {
    // What is loaded still holds the newest commands.
  }
  await replayMissedModernizationCommands(events, {
    conversationId,
    postResult: createModernizationResultPoster(conversationId),
    runInWorkspace: createWorkspaceRunner(
      conversationId,
      conversationUrl,
      sessionApiKey,
    ),
  }).catch(() => {});
}
