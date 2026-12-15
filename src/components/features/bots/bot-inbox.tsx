import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { useNavigation } from "#/context/navigation-context";
import {
  answerBotDecision,
  createBotResultPoster,
} from "#/services/bot-control";
import { openDecisions, type BotRecord } from "#/stores/bots-store";
import { BotAvatar } from "./bot-avatar";
import { BotDecisionCard } from "./bot-decision-card";

/** Everything any bot is waiting for, answerable without opening its chat. */
export function BotInbox({ bots }: { bots: readonly BotRecord[] }) {
  const { t } = useTranslation("openhands");
  const { navigate } = useNavigation();
  const waiting = bots.flatMap((bot) =>
    bot.conversationId
      ? openDecisions(bot).map((decision) => ({ bot, decision }))
      : [],
  );
  if (waiting.length === 0) return null;
  return (
    <section data-testid="bots-inbox" className="flex flex-col gap-3 px-8 py-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
        {t(I18nKey.BOTS$DECK_DECISIONS)}
        <span className="ame-badge ame-badge-warning tabular-nums">
          {waiting.length}
        </span>
      </h2>
      <ul className="grid gap-3 lg:grid-cols-2">
        {waiting.map(({ bot, decision }) => (
          <li
            key={decision.id}
            style={
              {
                "--nb-primary": bot.look.primary,
                "--nb-secondary": bot.look.secondary,
              } as React.CSSProperties
            }
            className="flex items-start gap-3"
          >
            <button
              type="button"
              aria-label={t(I18nKey.BOTS$COMPANION_OPEN, { name: bot.name })}
              onClick={() => navigate(`/bots/${bot.id}`)}
              className="shrink-0"
            >
              <BotAvatar look={bot.look} mood="alert" size={44} still />
            </button>
            <div className="min-w-0 flex-1">
              <BotDecisionCard
                decision={decision}
                onAnswer={(optionId) => {
                  void answerBotDecision(bot.id, decision.id, optionId, {
                    postResult: createBotResultPoster(bot.conversationId!),
                    conversationId: bot.conversationId!,
                    navigate,
                  });
                }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
