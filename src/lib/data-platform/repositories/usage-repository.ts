import { supabase, isSupabaseConfigured } from "#/lib/data-platform/client";

export type UsageSource =
  | "agentops"
  | "automation_run"
  | "memory_savings"
  | "conversation";

export interface UsageEventInput {
  workspaceId: string;
  source: UsageSource;
  runId?: string;
  automationId?: string;
  costUsd?: number;
  tokens?: Record<string, unknown>;
}

export interface UsageEventRow extends UsageEventInput {
  id: string;
  occurredAt: string;
}

export interface UsageRepository {
  /** Returns the inserted row's server-generated id, or null on any failure. */
  recordEvent(input: UsageEventInput): Promise<string | null>;
  listEvents(workspaceId: string, since: string): Promise<UsageEventRow[]>;
  /** Everything recorded for one conversation, or null when it cannot be read. */
  listConversationEvents(
    workspaceId: string,
    runId: string,
  ): Promise<UsageEventRow[] | null>;
  /**
   * Live cross-tab feed: fires `onEvent` for every `usage_events` row
   * inserted for this workspace by ANY session, including this tab's own
   * writes (their Realtime echo). Callers must upsert by `id`, not append --
   * that is what makes an own-tab echo collapse into the already-recorded
   * local event instead of double-counting it.
   */
  subscribe(
    workspaceId: string,
    onEvent: (event: UsageEventRow) => void,
  ): () => void;
}

function toUsageEventRow(row: Record<string, unknown>): UsageEventRow {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    source: row.source as UsageSource,
    runId: (row.run_id as string | null) ?? undefined,
    automationId: (row.automation_id as string | null) ?? undefined,
    costUsd: (row.cost_usd as number | null) ?? undefined,
    tokens: (row.tokens as Record<string, unknown> | null) ?? undefined,
    occurredAt: row.occurred_at as string,
  };
}

/**
 * `recordEvent` is fire-and-forget from every metrics update, so a broken
 * write path (an RLS policy mismatch, for example) would otherwise fail
 * silently on every single conversation. Warn once per page load -- enough to
 * make the next silent 403 visible in the console without flooding it.
 */
let warnedRecordFailure = false;

function warnRecordFailureOnce(reason: unknown): void {
  if (warnedRecordFailure) return;
  warnedRecordFailure = true;
  console.warn(
    "[usage-repository] recordEvent failed; conversation usage is only kept in this tab until the write path is fixed",
    reason,
  );
}

/** Postgres: the statement was refused by row level security. */
const RLS_DENIED = "42501";

/**
 * Workspaces the database refused a row for. Metrics change many times a
 * minute and a refusal does not heal by itself, so each gets one answer per
 * page load instead of a 403 per update.
 */
const refusedWorkspaces = new Set<string>();

class SupabaseUsageRepository implements UsageRepository {
  async recordEvent(input: UsageEventInput): Promise<string | null> {
    if (!isSupabaseConfigured || !supabase || !input.workspaceId) return null;
    if (refusedWorkspaces.has(input.workspaceId)) return null;
    try {
      const { data, error } = await supabase
        .from("usage_events")
        .insert({
          workspace_id: input.workspaceId,
          source: input.source,
          run_id: input.runId ?? null,
          automation_id: input.automationId ?? null,
          cost_usd: input.costUsd ?? null,
          tokens: input.tokens ?? null,
        })
        .select("id")
        .single();
      if (error?.code === RLS_DENIED) refusedWorkspaces.add(input.workspaceId);
      if (error || !data) {
        warnRecordFailureOnce(error ?? "no row returned");
        return null;
      }
      return data.id as string;
    } catch (error) {
      // Best-effort -- Usage is a reporting surface, never a blocking path.
      warnRecordFailureOnce(error);
      return null;
    }
  }

  async listEvents(
    workspaceId: string,
    since: string,
  ): Promise<UsageEventRow[]> {
    if (!isSupabaseConfigured || !supabase || !workspaceId) return [];
    try {
      const { data, error } = await supabase
        .from("usage_events")
        .select(
          "id, workspace_id, source, run_id, automation_id, cost_usd, tokens, occurred_at",
        )
        .eq("workspace_id", workspaceId)
        .gte("occurred_at", since)
        .order("occurred_at", { ascending: false });
      if (error || !data) return [];
      return data.map(toUsageEventRow);
    } catch {
      return [];
    }
  }

  async listConversationEvents(
    workspaceId: string,
    runId: string,
  ): Promise<UsageEventRow[] | null> {
    if (!isSupabaseConfigured || !supabase || !workspaceId) return null;
    try {
      const { data, error } = await supabase
        .from("usage_events")
        .select(
          "id, workspace_id, source, run_id, automation_id, cost_usd, tokens, occurred_at",
        )
        .eq("workspace_id", workspaceId)
        .eq("source", "conversation")
        .eq("run_id", runId);
      if (error || !data) return null;
      return data.map(toUsageEventRow);
    } catch {
      return null;
    }
  }

  subscribe(
    workspaceId: string,
    onEvent: (event: UsageEventRow) => void,
  ): () => void {
    if (!isSupabaseConfigured || !supabase || !workspaceId) return () => {};
    const client = supabase;
    const channel = client
      .channel(`usage:${workspaceId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "usage_events",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        (payload) => {
          onEvent(toUsageEventRow(payload.new as Record<string, unknown>));
        },
      )
      .subscribe();
    return () => {
      client.removeChannel(channel);
    };
  }
}

export const usageRepository: UsageRepository = new SupabaseUsageRepository();

/** Test-only. */
export function resetUsageRecordFailureWarning(): void {
  warnedRecordFailure = false;
  refusedWorkspaces.clear();
}
