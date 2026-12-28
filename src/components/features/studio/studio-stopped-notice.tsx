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
import { goOnce } from "#/services/studio-call-claim";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { displayErrorToast } from "#/utils/custom-toast-handlers";

/** A stop shorter than this is the gap between two turns or a nudge. */
export const STUDIO_STOPPED_DELAY_MS = 15_000;
/** Long enough to skip the moment between two events. */
export const STUDIO_ASKED_DELAY_MS = 1_500;

/**
 * The agent of a studio stopped with work left and nothing waiting on the
 * user (a model error, a run that ended while the page was closed, nudges
 * given up on): says so and offers the way on. When it stopped to ask
 * something in the chat while the studio hides the chat, it says that.
 */
/**
 * The agent stopped to ask something in the chat while the studio hides the
 * chat (narrow screen tab, expanded studio): says so, with a way to it.
 * Without this the studio only said "Waiting for the agent" while the agent
 * was waiting for the user (break/fix 2026-12-28, seen live on Neo ME).
 */
export function StudioAskedNotice({
  active,
  onShowChat,
}: {
  /** Work is left and no card is waiting on the user. */
  active: boolean;
  /** Given only while the chat is hidden behind the studio. */
  onShowChat?: () => void;
}) {
  const { t } = useTranslation("openhands");
  const executionStatus = useConversationStateStore((s) => s.execution_status);
  const asking = useEventStore((s) => stoppedToAsk(executionStatus, s.events));
  const shown = useHeldTrue(
    active && asking && Boolean(onShowChat),
    STUDIO_ASKED_DELAY_MS,
  );
  if (!shown || !onShowChat) return null;
  return (
    <div
      role="status"
      data-testid="studio-asked-notice"
      className="flex flex-wrap items-center justify-between gap-2"
    >
      <p className="min-w-0 flex-1 text-sm text-[var(--text-primary)]">
        {t(I18nKey.STUDIO$ASKED_IN_CHAT)}
      </p>
      <button
        type="button"
        data-testid="studio-show-chat"
        onClick={onShowChat}
        className="ame-btn-primary ame-btn-sm"
      >
        {t(I18nKey.SYNTH$SHOW_CHAT)}
      </button>
    </div>
  );
}

export function StudioStoppedNotice({
  conversationId,
  unfinished,
  onShowChat,
}: {
  conversationId: string | null;
  /** Work is left and no card, run or proof is what everybody waits for. */
  unfinished: boolean;
  /** Given only while the chat is hidden behind the studio. */
  onShowChat?: () => void;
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
  if (asking) {
    return <StudioAskedNotice active={unfinished} onShowChat={onShowChat} />;
  }
  if (!stopped || !conversationId) return null;

  const onContinue = async () => {
    if (continuing.current) return;
    continuing.current = true;
    setBusy(true);
    try {
      await goOnce(conversationId, async () => {
        await AgentServerConversationService.resumeConversation(conversationId);
        await AgentServerConversationService.sendMessage(conversationId, {
          role: "user",
          content: [{ type: "text", text: STUDIO_CONTINUE_AFTER_STOP_MESSAGE }],
        });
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
