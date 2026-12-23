import React from "react";
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import { AUTO_MODEL, MAX_BOTS, type BotHome } from "#/lib/bots/model";
import { draftFromGoal, matchTemplate } from "#/lib/bots/templates";
import { useBotsStore } from "#/stores/bots-store";
import { BotAvatar } from "./bot-avatar";
import { BotHomePicker } from "./bot-home-picker";
import { BotModelSelect } from "./bot-setup";

/**
 * The shortest way to a working bot: say what it should own. Neo picks the
 * closest starter for its look and habits, and the bot starts right away.
 */
export function BotGoalBox({
  disabled,
  onCreated,
  focusOnMount = false,
}: {
  disabled: boolean;
  onCreated: (botId: string) => void;
  focusOnMount?: boolean;
}) {
  const { t } = useTranslation("openhands");
  const createBot = useBotsStore((s) => s.createBot);
  const [goal, setGoal] = React.useState("");
  const [home, setHome] = React.useState<BotHome>({ kind: "none" });
  const [model, setModel] = React.useState(AUTO_MODEL);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  // The box stays on screen until the bot's page opens, so a double click
  // reached `create` twice and made two bots.
  const created = React.useRef(false);
  const template = matchTemplate(goal);

  React.useEffect(() => {
    if (focusOnMount) inputRef.current?.focus();
  }, [focusOnMount]);

  const create = () => {
    const text = goal.trim();
    if (!text || disabled || created.current) return;
    const bot = createBot({ ...draftFromGoal(text), home, model });
    if (!bot) {
      displayErrorToast(t(I18nKey.BOTS$LIMIT_REACHED, { max: MAX_BOTS }));
      return;
    }
    created.current = true;
    onCreated(bot.id);
  };

  return (
    <form
      data-testid="bot-goal"
      style={
        {
          "--nb-primary": template.look.primary,
          "--nb-secondary": template.look.secondary,
        } as React.CSSProperties
      }
      onSubmit={(event) => {
        event.preventDefault();
        create();
      }}
      className="nb-stage flex flex-col items-center gap-5 rounded-2xl border border-[var(--border-color)] p-5 sm:flex-row sm:p-6"
    >
      <div className="flex shrink-0 flex-col items-center gap-1">
        <BotAvatar
          look={template.look}
          mood={goal.trim() ? "happy" : "idle"}
          size={132}
        />
        <span
          data-testid="bot-goal-match"
          className="text-sm font-medium text-[var(--text-primary)]"
        >
          {template.name}
        </span>
      </div>
      <div className="flex w-full min-w-0 flex-1 flex-col gap-3">
        <label
          htmlFor="bot-goal-input"
          className="text-lg font-semibold text-[var(--text-primary)]"
        >
          {t(I18nKey.BOTS$GOAL_TITLE)}
        </label>
        <textarea
          id="bot-goal-input"
          ref={inputRef}
          data-testid="bot-goal-input"
          rows={3}
          value={goal}
          placeholder={t(I18nKey.BOTS$GOAL_PLACEHOLDER)}
          onChange={(event) => setGoal(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return;
            if (event.nativeEvent.isComposing) return;
            event.preventDefault();
            create();
          }}
          className="w-full resize-none rounded-xl border border-[var(--oh-border)] bg-base-secondary px-3.5 py-2.5 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--nb-primary)]"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <BotHomePicker
              home={home}
              onChange={setHome}
              testId="bot-goal-home"
            />
            <span className="w-72 max-w-full">
              <BotModelSelect
                testId="bot-goal-model"
                label={t(I18nKey.BOTS$MODEL_OWN)}
                value={model}
                onChange={setModel}
              />
            </span>
          </div>
          <button
            type="submit"
            data-testid="bot-goal-create"
            disabled={disabled || !goal.trim()}
            className="ame-btn-primary ame-btn-sm flex items-center gap-1.5"
          >
            <Sparkles size={14} aria-hidden />
            {t(I18nKey.BOTS$GOAL_CREATE)}
          </button>
        </div>
      </div>
    </form>
  );
}
