import React from "react";
import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { useNavigation } from "#/context/navigation-context";
import { buildAgentCanvasPath } from "#/utils/base-path";
import { openDecisions, useBotsStore } from "#/stores/bots-store";
import { BotAvatar } from "./bot-avatar";
import { useBotSpeech } from "./bot-voice";
import "./bots.css";

/**
 * The bot the user asked to follow them, floating above every page except
 * bot pages. It shows the bot's stored state only: no second live socket is
 * opened, so it updates when the bot's own page (or a reload) writes the
 * store. Clicking it opens the bot.
 */
export function BotCompanion() {
  const { t } = useTranslation("openhands");
  const { navigate, currentPath } = useNavigation();
  const bot = useBotsStore((s) =>
    Object.values(s.bots).find((candidate) => candidate.follow),
  );
  const speaking = useBotSpeech(
    bot?.voice ?? { enabled: false, voiceUri: "", rate: 1, pitch: 1 },
    bot?.saying ?? "",
  );
  if (!bot) return null;
  const botsRoot = buildAgentCanvasPath("/bots");
  if (currentPath === botsRoot || currentPath.startsWith(`${botsRoot}/`))
    return null;
  const waiting = openDecisions(bot).length;
  const style = {
    "--nb-primary": bot.look.primary,
    "--nb-secondary": bot.look.secondary,
  } as React.CSSProperties;

  return (
    <div
      data-testid="bot-companion"
      style={style}
      className="pointer-events-none fixed bottom-20 right-4 z-40 flex flex-col items-end gap-1"
    >
      {waiting > 0 || bot.saying ? (
        <div
          key={`${waiting}:${bot.saying}`}
          data-testid="bot-companion-bubble"
          className="nb-bubble pointer-events-auto max-w-[220px] rounded-2xl rounded-br-sm border border-[var(--border-color)] bg-base-secondary px-3 py-2 text-xs text-[var(--text-primary)] shadow-lg"
        >
          {waiting > 0
            ? t(I18nKey.BOTS$COMPANION_NEEDS_YOU, { count: waiting })
            : bot.saying}
        </div>
      ) : null}
      <button
        type="button"
        data-testid="bot-companion-open"
        aria-label={t(I18nKey.BOTS$COMPANION_OPEN, { name: bot.name })}
        title={t(I18nKey.BOTS$COMPANION_OPEN, { name: bot.name })}
        onClick={() => navigate(`/bots/${bot.id}`)}
        className="pointer-events-auto rounded-full transition-transform hover:scale-105"
      >
        <BotAvatar
          look={bot.look}
          mood={waiting > 0 ? "alert" : bot.mood}
          speaking={speaking}
          size={72}
          label={bot.name}
        />
      </button>
    </div>
  );
}
