import type { UsageEventRow } from "#/lib/data-platform";

import type { RealUsageEvent } from "./types";

/**
 * A database row as a local event. The database files it under the team-scoped
 * workspace id; everything in the browser (Usage page, memory, this store) is
 * keyed by the local one, so the caller says which workspace it belongs to.
 */
export function usageEventFromRow(
  row: UsageEventRow,
  localWorkspaceId: string,
): RealUsageEvent {
  const tokens = (row.tokens ?? {}) as Partial<RealUsageEvent["usage"]> & {
    model?: string | null;
  };
  return {
    id: row.id,
    workspaceId: localWorkspaceId,
    conversationId: row.runId ?? null,
    at: row.occurredAt,
    costUsd: row.costUsd ?? null,
    usage: {
      promptTokens: tokens.promptTokens ?? 0,
      completionTokens: tokens.completionTokens ?? 0,
      cacheReadTokens: tokens.cacheReadTokens ?? 0,
      cacheWriteTokens: tokens.cacheWriteTokens ?? 0,
    },
    model: tokens.model ?? null,
  };
}
