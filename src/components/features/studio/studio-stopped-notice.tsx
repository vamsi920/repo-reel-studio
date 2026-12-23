import React from "react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { useHeldTrue } from "#/hooks/use-held-true";
import {
  STUDIO_CONTINUE_AFTER_STOP_MESSAGE,
  agentHasStopped,
  stoppedToAsk,
} from "#/lib/studio/run-stopped";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { useEventStore } from "#/stores/use-event-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { displayErrorToast } from "#/utils/custom-toast-handlers";

/** A stop shorter than this is the gap between two turns or a nudge. */
export const STUDIO_STOPPED_DELAY_MS = 15_000;

/**
 * The agent of a studio stopped with work left and nothing waiting on the
 * user (a model error, a run that ended while the page was closed, nudges
 * given up on): says so and offers the way on.
 */
export function StudioStoppedNotice({
  conversationId,
  unfinished,
}: {
  conversationId: string | null;
  /** Work is left and no card, run or proof is what everybody waits for. */
  unfinished: boolean;
}) {
  const { t } = useTranslation("openhands");
  const executionStatus = useConversationStateStore((s) => s.execution_status);
  const asking = useEventStore((s) => stoppedToAsk(executionStatus, s.events));
  const stopped = useHeldTrue(
    unfinished && agentHasStopped(executionStatus) && !asking,
    STUDIO_STOPPED_DELAY_MS,
  );
  const [busy, setBusy] = React.useState(false);
  // A double click lands before `busy` re-renders the button disabled.
  const continuing = React.useRef(false);
  if (!stopped || !conversationId) return null;

  const onContinue = async () => {
    if (continuing.current) return;
    continuing.current = true;
    setBusy(true);
    try {
      await AgentServerConversationService.resumeConversation(conversationId);
      await AgentServerConversationService.sendMessage(conversationId, {
        role: "user",
        content: [{ type: "text", text: STUDIO_CONTINUE_AFTER_STOP_MESSAGE }],
      });
    } catch {
      displayErrorToast(t(I18nKey.NEOME$ACTION_ERROR));
    } finally {
      continuing.current = false;
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      data-testid="studio-stopped-notice"
      className="flex flex-wrap items-center justify-between gap-2"
    >
      <p className="min-w-0 flex-1 text-sm text-[var(--warning-600,#b45309)]">
        {executionStatus === ExecutionStatus.ERROR
          ? t(I18nKey.STUDIO$STOPPED_ERROR_NOTICE)
          : t(I18nKey.STUDIO$STOPPED_NOTICE)}
      </p>
      <button
        type="button"
        data-testid="studio-continue"
        disabled={busy}
        onClick={() => void onContinue()}
        className="ame-btn-primary ame-btn-sm"
      >
        {t(I18nKey.NEOME$CONTINUE)}
      </button>
    </div>
  );
}
