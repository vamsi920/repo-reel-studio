import React from "react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { APPROVE_OPTION_ID, DENY_OPTION_ID } from "#/services/bot-control";
import type { BotDecision } from "#/lib/bots/model";
import { BotAccessCard } from "./bot-access-card";

/** One thing waiting on the user: a question, or an action held for approval. */
export function BotDecisionCard({
  decision,
  onAnswer,
}: {
  decision: BotDecision;
  onAnswer: (optionId: string) => void;
}) {
  return decision.kind === "access" ? (
    <BotAccessCard
      decision={decision}
      onDecline={() => onAnswer(DENY_OPTION_ID)}
    />
  ) : (
    <ChoiceCard decision={decision} onAnswer={onAnswer} />
  );
}

function ChoiceCard({
  decision,
  onAnswer,
}: {
  decision: BotDecision;
  onAnswer: (optionId: string) => void;
}) {
  const { t } = useTranslation("openhands");
  const [busy, setBusy] = React.useState(false);
  const answer = (optionId: string) => {
    setBusy(true);
    onAnswer(optionId);
  };
  // The studio wrote an approval's two options; the bot wrote a question's.
  const label = (optionId: string, fallback: string) => {
    if (decision.kind !== "approval") return fallback;
    if (optionId === APPROVE_OPTION_ID) return t(I18nKey.BOTS$APPROVE);
    if (optionId === DENY_OPTION_ID) return t(I18nKey.BOTS$DENY);
    return fallback;
  };
  return (
    <div
      data-testid={`bot-decision-${decision.id}`}
      className="flex flex-col gap-3 rounded-xl border border-[var(--nb-primary)] bg-[color-mix(in_srgb,var(--nb-primary)_8%,transparent)] p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-medium text-[var(--text-primary)]">
          {decision.title}
        </span>
        <span className="ame-badge ame-badge-primary shrink-0">
          {decision.kind === "approval"
            ? t(I18nKey.BOTS$APPROVAL_BADGE)
            : t(I18nKey.BOTS$QUESTION_BADGE)}
        </span>
      </div>
      {decision.detail ? (
        <p className="whitespace-pre-wrap break-words text-xs text-[var(--text-secondary)]">
          {decision.detail}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {decision.options.map((option, index) => (
          <button
            key={option.id}
            type="button"
            disabled={busy}
            title={option.detail}
            data-testid={`bot-decision-${decision.id}-${option.id}`}
            onClick={() => answer(option.id)}
            className={cn(
              "ame-btn-sm",
              index === 0 ? "ame-btn-primary" : "ame-btn-secondary",
            )}
          >
            {label(option.id, option.label)}
          </button>
        ))}
      </div>
    </div>
  );
}
