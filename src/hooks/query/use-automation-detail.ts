import { keepPreviousData, useQuery } from "@tanstack/react-query";
import AutomationService from "#/api/automation-service/automation-service.api";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { getErrorStatus } from "#/hooks/query/use-settings";
import {
  AutomationRunStatus,
  type AutomationRunsResponse,
} from "#/types/automation";

export const AUTOMATION_DETAIL_QUERY_KEY = ["automation-detail"] as const;
export const AUTOMATION_RUNS_QUERY_KEY = ["automation-runs"] as const;

/** React Query's default retry count, kept for transient (non-404) errors. */
const MAX_DETAIL_RETRIES = 3;

interface UseAutomationDetailOptions {
  id: string;
  enabled?: boolean;
}

export function useAutomationDetail(options: UseAutomationDetailOptions) {
  const { id, enabled = true } = options;
  const active = useActiveBackend();
  return useQuery({
    // Include connectionRevision (bumped on an in-place host/apiKey edit to
    // the same backend.id, see active-backend-context.tsx) so correcting a
    // local backend's connection details doesn't keep serving the previous
    // agent-server's automation until staleTime lapses.
    queryKey: [
      ...AUTOMATION_DETAIL_QUERY_KEY,
      id,
      active.backend.id,
      active.orgId,
      active.backend.connectionRevision ?? 0,
    ],
    queryFn: () => AutomationService.getAutomation(id),
    staleTime: 5 * 60 * 1000,
    enabled: !!id && enabled,
    // A 404 is an answer, not a transient failure: retrying it kept a deep
    // link to a missing automation on a skeleton for 10-18 s.
    retry: (failureCount, error) =>
      getErrorStatus(error) !== 404 && failureCount < MAX_DETAIL_RETRIES,
    // The detail page renders its own not-found and error states.
    meta: { disableToast: true },
  });
}

interface UseAutomationRunsOptions {
  id: string;
  limit?: number;
  offset?: number;
  enabled?: boolean;
}

export function useAutomationRuns(options: UseAutomationRunsOptions) {
  const { id, limit = 20, offset = 0, enabled = true } = options;
  const active = useActiveBackend();
  return useQuery({
    // Include connectionRevision, same reasoning as useAutomationDetail above.
    queryKey: [
      ...AUTOMATION_RUNS_QUERY_KEY,
      id,
      { limit, offset },
      active.backend.id,
      active.orgId,
      active.backend.connectionRevision ?? 0,
    ],
    queryFn: () => AutomationService.getAutomationRuns(id, limit, offset),
    staleTime: 60 * 1000,
    enabled: !!id && enabled,
    // "Load more" grows `limit`, which is a new key; keep the page that is
    // already on screen instead of swapping it for a skeleton until the
    // larger page arrives.
    placeholderData: keepPreviousData,
    // Poll while any run is non-terminal so status and conversation_id
    // transitions appear without a manual refresh.
    refetchInterval: (query) => {
      const data = query.state.data as AutomationRunsResponse | undefined;
      if (!data) return false;
      const hasInFlightRun = data.runs.some(
        (run) =>
          run.status === AutomationRunStatus.PENDING ||
          run.status === AutomationRunStatus.RUNNING,
      );
      return hasInFlightRun ? 3000 : false;
    },
  });
}
