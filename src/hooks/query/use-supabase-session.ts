import React from "react";
import type { User } from "@supabase/supabase-js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase, isSupabaseConfigured } from "#/lib/data-platform/client";
import { clearConversationListCache } from "#/lib/conversation-list-cache";
import {
  ENVIRONMENT_QUERY_KEYS,
  GITHUB_CONNECTION_QUERY_KEY,
  JIRA_CONNECTION_QUERY_KEY,
  NEODEVEX_PULL_REQUESTS_QUERY_KEY,
} from "./query-keys";

export type SupabaseSessionStatus = "loading" | "none" | "anonymous" | "real";

export interface SupabaseSessionState {
  status: SupabaseSessionStatus;
  user: User | null;
}

const SUPABASE_SESSION_QUERY_KEY = ["supabase-session"] as const;

/**
 * Live view of the current Supabase Auth session, distinguishing "no
 * session", "anonymous session" (the silent per-browser bootstrap in
 * `auth-bootstrap.ts`), and "real" (a signed-in @neodevx.com user) --
 * only the last should ever unlock the app in `root.tsx`. Subscribes to
 * `onAuthStateChange` so the gate reacts the instant a magic-link redirect
 * lands, without waiting on a refetch.
 */
export function useSupabaseSession(): SupabaseSessionState {
  const queryClient = useQueryClient();

  React.useEffect(() => {
    if (!supabase) return undefined;
    // `useEnvironmentOrgId`/`useGithubConnection`/`useJiraConnection`/
    // `useNeodevexPullRequests` cache under keys that carry no user/org
    // identity (org id has `staleTime: Infinity`, the connections and PR
    // list default to a plain minute), so a real identity change in the
    // same tab -- anonymous session upgraded to a signed-in user, or one
    // real user handing off to another -- would otherwise keep serving the
    // previous identity's org/connection/PR data with no error.
    // `previousUserId` starts `undefined` so the listener's own initial
    // fire (the current session, not a change) never triggers this; only
    // an actual user-id transition on a later event does.
    let previousUserId: string | null | undefined;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUserId = session?.user?.id ?? null;
      if (previousUserId !== undefined && nextUserId !== previousUserId) {
        clearConversationListCache();
        queryClient.invalidateQueries({
          queryKey: ENVIRONMENT_QUERY_KEYS.all,
        });
        queryClient.invalidateQueries({
          queryKey: GITHUB_CONNECTION_QUERY_KEY,
        });
        queryClient.invalidateQueries({ queryKey: JIRA_CONNECTION_QUERY_KEY });
        queryClient.invalidateQueries({
          queryKey: NEODEVEX_PULL_REQUESTS_QUERY_KEY,
        });
      }
      previousUserId = nextUserId;
      queryClient.invalidateQueries({ queryKey: SUPABASE_SESSION_QUERY_KEY });
    });
    return () => subscription.unsubscribe();
  }, [queryClient]);

  const { data, isPending } = useQuery({
    queryKey: SUPABASE_SESSION_QUERY_KEY,
    queryFn: async () => {
      if (!supabase) return null;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      return session?.user ?? null;
    },
    enabled: isSupabaseConfigured,
    staleTime: Infinity,
    meta: { disableToast: true },
  });

  if (!isSupabaseConfigured) return { status: "none", user: null };
  if (isPending) return { status: "loading", user: null };
  if (!data) return { status: "none", user: null };
  return { status: data.is_anonymous ? "anonymous" : "real", user: data };
}
