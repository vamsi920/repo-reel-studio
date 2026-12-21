import { keepPreviousData, useQuery } from "@tanstack/react-query";
import AutomationService from "#/api/automation-service/automation-service.api";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { getErrorStatus } from "#/hooks/query/use-settings";
import { readRunsSince } from "#/utils/automation-guard-policy";
import {
  AutomationRunStatus,
  type AutomationRunsResponse,
} from "#/types/automation";

export const AUTOMATION_DETAIL_QUERY_KEY = ["automation-detail"] as const;
export const AUTOMATION_RUNS_QUERY_KEY = ["automation-runs"] as const;

/** React Query's default retry count, kept for transient (non-404) errors. */
const MAX_DETAIL_RETRIES = 3;

/**
 * Statuses that mean "there is no such automation". The automation service
 * answers 422 for an id that is not a UUID (`/automations/bogus`), which is
 * the same answer as a 404 for the person following the link.
 */
export function isAutomationNotFoundError(error: unknown): boolean {
  const status = getErrorStatus(error);
  return status === 404 || status === 422;
}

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
    // A 404 (or 422 for a malformed id) is an answer, not a transient failure: retrying it kept a deep
    // link to a missing automation on a skeleton for 10-18 s.
    retry: (failureCount, error) =>
      !isAutomationNotFoundError(error) && failureCount < MAX_DETAIL_RETRIES,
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

/**
 * Every run of the last 24 h, which is what a daily budget counts. One page
 * is not enough: a busy automation showed less spend than it had.
 */
export function useAutomationDailyRuns(id: string) {
  const active = useActiveBackend();
  return useQuery({
    queryKey: [
      ...AUTOMATION_RUNS_QUERY_KEY,
      id,
      "last-day",
      active.backend.id,
      active.orgId,
      active.backend.connectionRevision ?? 0,
    ],
    queryFn: async () => {
      const { runs } = await readRunsSince(
        async (limit, offset) =>
          (await AutomationService.getAutomationRuns(id, limit, offset)).runs,
        Date.now(),
      );
      return runs;
    },
    staleTime: 60 * 1000,
    enabled: !!id,
    // A run reports its cost when it ends.
    refetchInterval: (query) =>
      query.state.data?.some(
        (run) =>
          run.status === AutomationRunStatus.PENDING ||
          run.status === AutomationRunStatus.RUNNING,
      )
        ? 15_000
        : false,
  });
}
