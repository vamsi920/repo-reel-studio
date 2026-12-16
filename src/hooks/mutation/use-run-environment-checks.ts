import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EnvironmentService } from "#/api/environment-service/environment-service.api";
import { useConnections } from "#/hooks/query/use-connections";
import { ENVIRONMENT_QUERY_KEYS } from "#/hooks/query/query-keys";
import { resolveEgressUnion } from "#/lib/environment/registry";
import {
  PG_EXTENSIONS,
  PLATFORM_EGRESS,
} from "#/lib/environment/requirements/feature-requirements";

/**
 * Runs the checks the platform can answer itself: database extensions, known
 * defects in the deployment, and which hosts the platform reaches. The Edge
 * Function records each result, and the environment pages read them back.
 */
export function useRunEnvironmentChecks() {
  const queryClient = useQueryClient();
  const { data: connections } = useConnections();

  return useMutation({
    mutationFn: async () => {
      const hosts = resolveEgressUnion(
        (connections ?? []).map((connection) => connection.providerId),
        PLATFORM_EGRESS,
      )
        .map(({ host }) => host)
        // `*.amazonaws.com` is an allowlist pattern, not a host to call.
        .filter((host) => !host.includes("*"));
      const results = await Promise.allSettled([
        EnvironmentService.probe(
          "pg-extensions",
          PG_EXTENSIONS.map(({ name }) => name),
        ),
        EnvironmentService.probe("deployment-defects"),
        EnvironmentService.probe("egress", hosts),
      ]);
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
    },
    // Also after an error: the other checks may have been recorded.
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: ENVIRONMENT_QUERY_KEYS.allChecks,
      }),
    meta: { disableToast: true },
  });
}
