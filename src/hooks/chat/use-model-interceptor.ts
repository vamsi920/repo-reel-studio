import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import ProfilesService from "#/api/profiles-service/profiles-service.api";
import { useSwitchLlmProfileAndLog } from "#/hooks/mutation/use-switch-llm-profile-and-log";
import { getLastRenderableEventId } from "#/hooks/chat/model-command-event-anchor";
import { LLM_PROFILES_QUERY_KEYS } from "#/hooks/query/query-keys";
import { I18nKey } from "#/i18n/declaration";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useModelStore } from "#/stores/model-store";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import { MODEL_AUTO_ARG, MODEL_COMMAND } from "#/utils/constants";
import { setConversationState } from "#/utils/conversation-local-storage";
import { useRoutingMode } from "#/hooks/use-routing-mode";

const MODEL_PREFIX = `${MODEL_COMMAND} `;

/**
 * Intercepts "/model" submissions (both local and cloud backends manage the
 * LLM through saved profiles):
 *   - "/model"        → render an inline list of saved profiles in the chat
 *   - "/model auto"   → turn on Auto model routing (this chat, or globally
 *                       on the home page)
 *   - "/model <name>" → switch the running conversation's LLM profile (and
 *                       turn Auto off — a manual pick always wins)
 * Anything that isn't a "/model" command falls through to `onSubmit`.
 */
export const useModelInterceptor = (
  conversationId: string | null | undefined,
  onSubmit: (message: string) => void,
) => {
  const showProfiles = useModelStore((s) => s.show);
  const queryClient = useQueryClient();
  const { switchAndLog } = useSwitchLlmProfileAndLog();
  const { backend, orgId } = useActiveBackend();
  const { t } = useTranslation();
  const { setRoutingMode } = useRoutingMode(conversationId);

  return useCallback(
    (message: string) => {
      const trimmed = message.trim();
      const isModel =
        trimmed === MODEL_COMMAND || trimmed.startsWith(MODEL_PREFIX);
      if (!isModel) {
        onSubmit(message);
        return;
      }

      // No chat message comes back for this command, so nothing else clears
      // its saved draft and a reload would put it back in the box.
      if (conversationId) {
        setConversationState(conversationId, { draftMessage: null });
      }

      const arg = trimmed.slice(MODEL_COMMAND.length).trim();

      if (arg.toLowerCase() === MODEL_AUTO_ARG) {
        setRoutingMode("auto");
        return;
      }

      if (arg) {
        setRoutingMode("manual");
        // Switch the running conversation when one is open; otherwise activate
        // the profile globally so the next conversation starts with it.
        switchAndLog(conversationId ?? null, arg);
        return;
      }

      // Bare `/model` — list profiles inline. Needs a conversation to anchor
      // the entry to; swallow silently on the home page.
      if (!conversationId) return;

      const anchorEventId = getLastRenderableEventId();

      // Imperative fetch through the query cache so the result lands on the
      // same key `useLlmProfiles` reads. `staleTime: 0` forces a fresh fetch
      // each time the user types /model.
      // Multiple rapid /model submissions intentionally append multiple chat
      // entries, matching normal command history behavior rather than replacing
      // earlier results.

      queryClient
        .fetchQuery({
          queryKey: [...LLM_PROFILES_QUERY_KEYS.all, backend.id, orgId],
          queryFn: ProfilesService.listProfiles,
          staleTime: 0,
        })
        .then(({ profiles }) =>
          showProfiles(conversationId, anchorEventId, profiles),
        )
        .catch((err: unknown) => {
          const fallback = t(I18nKey.MODEL$LIST_FAILED);
          const messageText =
            err instanceof Error && err.message ? err.message : fallback;
          displayErrorToast(messageText);
        });
    },
    [
      conversationId,
      onSubmit,
      showProfiles,
      queryClient,
      switchAndLog,
      setRoutingMode,
      backend.id,
      orgId,
      t,
    ],
  );
};
