import { useQuery } from "@tanstack/react-query";
import { supabase, isSupabaseConfigured } from "#/lib/data-platform/client";

export interface JiraIssueSummary {
  key: string;
  summary: string;
  status?: string;
  type?: string;
  priority?: string;
  updated?: string;
}

/** The proxy's answer when Jira no longer accepts the saved sign-in. */
export const JIRA_AUTH_ERROR = "jira_auth_error";

/** The reason the proxy gave; supabase-js keeps it in `error.context`. */
async function proxyErrorCode(error: unknown): Promise<string> {
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    const body = (await context
      .clone()
      .json()
      .catch(() => null)) as { error?: string } | null;
    if (body?.error) return body.error;
  }
  return "jira_api_error";
}

async function fetchRecentIssues(): Promise<JiraIssueSummary[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase.functions.invoke<{
    issues: JiraIssueSummary[];
  }>("jira-api-proxy", { body: { action: "issues" } });
  // A failed lookup is not an empty list: the card must not say "no issues".
  if (error) throw new Error(await proxyErrorCode(error));
  if (!data) return [];
  return data.issues;
}

export const useJiraIssues = (enabled: boolean) =>
  useQuery({
    queryKey: ["jira-issues"],
    queryFn: fetchRecentIssues,
    enabled,
    staleTime: 1000 * 30,
    retry: false,
    meta: { disableToast: true },
  });
