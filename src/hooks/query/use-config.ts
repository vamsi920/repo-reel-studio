import { useQuery } from "@tanstack/react-query";
import {
  isAgentServerUnavailableError,
  isAgentServerAuthError,
  isAgentServerUnreachableError,
} from "#/api/agent-server-compatibility";
import OptionService from "#/api/option-service/option-service.api";
import { QUERY_KEYS, CONFIG_CACHE_OPTIONS } from "./query-keys";

const MAX_RETRY_DELAY_MS = 5000;

interface UseConfigOptions {
  enabled?: boolean;
}

export const useConfig = (options?: UseConfigOptions) =>
  useQuery({
    queryKey: QUERY_KEYS.WEB_CLIENT_CONFIG,
    queryFn: OptionService.getConfig,
    // An unreachable server is asked again until it answers: the query never
    // settles on an error for it, so a page that is already open stays open.
    // `failureReason` tells the root gate to say it is reconnecting.
    retry: (failureCount, error) =>
      isAgentServerUnreachableError(error) ||
      (!isAgentServerUnavailableError(error) &&
        !isAgentServerAuthError(error) &&
        failureCount < 3),
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, MAX_RETRY_DELAY_MS),
    meta: { disableToast: true },
    ...CONFIG_CACHE_OPTIONS,
    enabled: options?.enabled,
  });
