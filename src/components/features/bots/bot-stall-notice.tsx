import React from "react";
import { useTranslation } from "react-i18next";
import { RotateCw, Shuffle } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { alternativeProfile, retryTurn } from "#/services/bot-model";
import { AUTO_MODEL } from "#/lib/bots/model";
import { getConversationProfile } from "#/lib/model-routing/runtime";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import type { BotRecord } from "#/stores/bots-store";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { useEventStore } from "#/stores/use-event-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import {
  isActionEvent,
  isConversationStateUpdateEvent,
} from "#/types/agent-server/type-guards";
import type { OpenHandsEvent } from "#/types/agent-server/core";

/** Silence after which the user is told, and after which Auto steps in. */
export const STALL_NOTICE_MS = 45_000;
export const STALL_SWITCH_MS = 120_000;

/**
 * The event the model has not answered yet, or null when the wait is for a
 * running tool. A dead account retries for minutes without one error event;
 * to the user that looks like a bot that ignores them.
 */
export function awaitingModelSince(
  events: readonly OpenHandsEvent[],
): string | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (isConversationStateUpdateEvent(event)) continue;
    return isActionEvent(event) ? null : String(event.id);
  }
  return null;
}

export function BotStallNotice({
  bot,
  conversationId,
}: {
  bot: BotRecord;
  conversationId: string;
}) {
  const { t } = useTranslation("openhands");
  const status = useConversationStateStore((s) => s.execution_status);
  const events = useEventStore((s) => s.events);
  const waitingOn =
    status === ExecutionStatus.RUNNING ? awaitingModelSince(events) : null;
  const [silent, setSilent] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const switchedFor = React.useRef<string | null>(null);

  const profile = getConversationProfile(conversationId);
  const other = alternativeProfile(profile);

  const retry = async (target: string | null) => {
    setBusy(true);
    try {
      await retryTurn(conversationId, target);
      setSilent(false);
    } catch {
      displayErrorToast(t(I18nKey.BOTS$MODEL_SWITCH_ERROR));
    } finally {
      setBusy(false);
    }
  };
  // The timers below must only restart with the wait, not with a render.
  const retryRef = React.useRef(retry);
  retryRef.current = retry;

  React.useEffect(() => {
    setSilent(false);
    if (!waitingOn) return undefined;
    const notice = setTimeout(() => setSilent(true), STALL_NOTICE_MS);
    const step = setTimeout(() => {
      if (bot.model !== AUTO_MODEL || switchedFor.current === waitingOn) return;
      const next = alternativeProfile(getConversationProfile(conversationId));
      if (!next) return;
      switchedFor.current = waitingOn;
      void retryRef.current(next);
    }, STALL_SWITCH_MS);
    return () => {
      clearTimeout(notice);
      clearTimeout(step);
    };
  }, [waitingOn, bot.model, conversationId]);

  if (!silent || !waitingOn) return null;
  return (
    <div
      role="status"
      data-testid="bot-stall"
      className="ame-alert ame-alert-warning mx-1 flex flex-wrap items-center justify-between gap-2 text-xs"
    >
      <span>
        {t(I18nKey.BOTS$STALL_BODY, {
          name: bot.name,
          model: profile ?? t(I18nKey.BOTS$MODEL_OWN),
        })}
      </span>
      <span className="flex gap-2">
        {other ? (
          <button
            type="button"
            data-testid="bot-stall-switch"
            disabled={busy}
            onClick={() => void retry(other)}
            className="ame-btn-primary ame-btn-xs flex items-center gap-1"
          >
            <Shuffle size={12} aria-hidden />
            {t(I18nKey.BOTS$STALL_SWITCH, { model: other })}
          </button>
        ) : null}
        <button
          type="button"
          data-testid="bot-stall-retry"
          disabled={busy}
          onClick={() => void retry(null)}
          className="ame-btn-secondary ame-btn-xs flex items-center gap-1"
        >
          <RotateCw size={12} aria-hidden />
          {t(I18nKey.BOTS$STALL_RETRY)}
        </button>
      </span>
    </div>
  );
}
