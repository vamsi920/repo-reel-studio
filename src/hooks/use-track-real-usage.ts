import { useEffect } from "react";

import { trackRealUsage } from "#/lib/real-usage/track-usage";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useEventStore } from "#/stores/use-event-store";
import useMetricsStore from "#/stores/metrics-store";

import { useActiveConversation } from "./query/use-active-conversation";
import { useOptionalConversationId } from "./use-conversation-id";
import { useSettings } from "./query/use-settings";
import { useWorkspaceId } from "./use-workspace-id";

/**
 * The other half of `useMemoryObserver`/`useMemoryUpdater`: where those only
 * ever capture a narrow whitelist of successful build/test commands, this
 * captures genuine spend on every turn, unconditionally. Mounted once in the
 * conversation route; every `metrics-store` change (the same live data the
 * per-conversation Usage panel already renders) runs through
 * `trackRealUsage`, which diffs and records only the real increment.
 */
export function useTrackRealUsage(): void {
  const workspaceId = useWorkspaceId();
  const { backend } = useActiveBackend();
  const { data: conversation } = useActiveConversation();
  const workspacePath = conversation?.workspace?.working_dir ?? null;
  const { conversationId } = useOptionalConversationId();
  const cost = useMetricsStore((state) => state.cost);
  const usage = useMetricsStore((state) => state.usage);
  const { data: settings } = useSettings();

  useEffect(() => {
    // On a conversation switch this effect can still run with the previous
    // conversation's totals. The event store names the conversation the live
    // stores belong to (they are reset together), so wait for it and read the
    // metrics as they are now.
    if (useEventStore.getState().loadedConversationId !== conversationId) {
      return;
    }
    const live = useMetricsStore.getState();
    trackRealUsage({
      workspaceId,
      backendId: backend?.id ?? null,
      workspacePath,
      conversationId: conversationId ?? null,
      cost: live.cost,
      usage: live.usage
        ? {
            promptTokens: live.usage.prompt_tokens,
            completionTokens: live.usage.completion_tokens,
            cacheReadTokens: live.usage.cache_read_tokens,
            cacheWriteTokens: live.usage.cache_write_tokens,
          }
        : null,
      model: settings?.llm_model ?? null,
    });
  }, [
    workspaceId,
    backend?.id,
    workspacePath,
    conversationId,
    cost,
    usage,
    settings?.llm_model,
  ]);
}
