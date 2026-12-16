import { useEffect } from "react";

import { registeredWorkspaceIdFor, usageRepository } from "#/lib/data-platform";
import { usageEventFromRow } from "#/lib/real-usage/usage-event-row";
import useRealUsageStore from "#/stores/real-usage-store";

/**
 * The "real time" half of the Supabase leg: any session with this workspace
 * open -- including another browser tab -- shows up here live, via
 * Postgres's own replication stream rather than polling. A no-op when
 * Supabase is unconfigured (`usageRepository.subscribe` returns a no-op
 * unsubscribe in that case) or when there is no resolved workspace.
 *
 * Upserts by id into the same local store `useTrackRealUsage` writes to, so
 * this tab's own writes and their Realtime echo collapse into one entry
 * instead of doubling the count.
 *
 * Takes an explicit `workspaceId` rather than resolving one internally --
 * this is mounted from both a live conversation (`useWorkspaceId()`) and the
 * Usage route, which has no active conversation and resolves its own
 * workspace from the page's selector instead.
 */
export function useRealUsageRealtime(workspaceId: string | null): void {
  useEffect(() => {
    if (!workspaceId) return undefined;

    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    // Rows are filed under the team-scoped id; the local store is not.
    void registeredWorkspaceIdFor(workspaceId).then((registeredId) => {
      if (cancelled || !registeredId) return;
      unsubscribe = usageRepository.subscribe(registeredId, (row) =>
        useRealUsageStore
          .getState()
          .recordUsageEvent(usageEventFromRow(row, workspaceId)),
      );
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [workspaceId]);
}
