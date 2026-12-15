import React from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { I18nKey } from "#/i18n/declaration";
import BotCheckInService from "#/api/bot-check-in-service";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useLlmProfiles } from "#/hooks/query/use-llm-profiles";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import { formatNativeModelName } from "#/utils/format-model-name";
import { applyBotModel } from "#/services/bot-model";
import { AUTO_MODEL, BOT_CHECK_INS, type BotCheckIn } from "#/lib/bots/model";
import { useBotsStore, type BotRecord } from "#/stores/bots-store";
import { CHECK_IN_LABEL, CHECK_IN_OUTCOME_LABEL, relativeTime } from "./labels";

const SELECT =
  "w-full min-w-0 rounded-lg border border-[var(--border-color)] bg-base-secondary px-2.5 py-1.5 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--nb-primary)]";
const NOTES_REFRESH_MS = 60_000;

/** Auto plus every saved model. A deleted profile stays visible as chosen. */
export function BotModelSelect({
  value,
  onChange,
  label,
  testId,
  disabled = false,
}: {
  value: string;
  onChange: (model: string) => void;
  label: string;
  testId: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation("openhands");
  const { data } = useLlmProfiles();
  const profiles = data?.profiles ?? [];
  const known =
    value === AUTO_MODEL || profiles.some((profile) => profile.name === value);
  return (
    <select
      data-testid={testId}
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      className={SELECT}
    >
      <option value={AUTO_MODEL}>{t(I18nKey.BOTS$MODEL_AUTO)}</option>
      {known ? null : <option value={value}>{value}</option>}
      {profiles.map((profile) => {
        const model = formatNativeModelName(profile.model);
        return (
          <option key={profile.name} value={profile.name}>
            {model && model !== profile.name
              ? `${profile.name} (${model})`
              : profile.name}
          </option>
        );
      })}
    </select>
  );
}

export function BotCheckInSelect({
  value,
  onChange,
  testId,
}: {
  value: BotCheckIn;
  onChange: (checkIn: BotCheckIn) => void;
  testId: string;
}) {
  const { t } = useTranslation("openhands");
  return (
    <select
      data-testid={testId}
      aria-label={t(I18nKey.BOTS$CHECK_IN)}
      value={value}
      onChange={(event) => onChange(event.target.value as BotCheckIn)}
      className={SELECT}
    >
      {BOT_CHECK_INS.map((option) => (
        <option key={option} value={option}>
          {t(CHECK_IN_LABEL[option])}
        </option>
      ))}
    </select>
  );
}

function useCheckInNote(bot: BotRecord) {
  const { backend } = useActiveBackend();
  const { data } = useQuery({
    queryKey: ["bot-check-in-notes", backend.id],
    queryFn: () => BotCheckInService.notes(),
    enabled: backend.kind === "local" && bot.checkIn !== "off",
    refetchInterval: NOTES_REFRESH_MS,
    meta: { disableToast: true },
  });
  return bot.checkIn === "off" ? null : (data?.[bot.id] ?? null);
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3">
      <span className="text-sm text-[var(--text-secondary)]">{label}</span>
      {children}
    </div>
  );
}

/** Model of the bot, model of its team, and how often it checks in. */
export function BotSetup({
  bot,
  conversationId,
}: {
  bot: BotRecord;
  conversationId: string | null;
}) {
  const { t, i18n } = useTranslation("openhands");
  const updateBot = useBotsStore((s) => s.updateBot);
  const note = useCheckInNote(bot);
  const [switching, setSwitching] = React.useState(false);

  const chooseModel = async (model: string) => {
    const before = bot.model;
    updateBot(bot.id, { model });
    if (!conversationId) return;
    setSwitching(true);
    try {
      await applyBotModel(conversationId, model);
    } catch {
      updateBot(bot.id, { model: before });
      displayErrorToast(t(I18nKey.BOTS$MODEL_SWITCH_ERROR));
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-color)] p-3">
      <Row label={t(I18nKey.BOTS$MODEL_OWN)}>
        <BotModelSelect
          testId="bot-setup-model"
          label={t(I18nKey.BOTS$MODEL_OWN)}
          value={bot.model}
          disabled={switching}
          onChange={(model) => void chooseModel(model)}
        />
      </Row>
      <Row label={t(I18nKey.BOTS$MODEL_TEAM)}>
        <BotModelSelect
          testId="bot-setup-team-model"
          label={t(I18nKey.BOTS$MODEL_TEAM)}
          value={bot.teamModel}
          onChange={(teamModel) => updateBot(bot.id, { teamModel })}
        />
      </Row>
      <Row label={t(I18nKey.BOTS$CHECK_IN)}>
        <BotCheckInSelect
          testId="bot-setup-check-in"
          value={bot.checkIn}
          onChange={(checkIn) => updateBot(bot.id, { checkIn })}
        />
      </Row>
      {note ? (
        <p
          data-testid="bot-setup-check-in-note"
          className="text-xs text-[var(--text-tertiary)]"
        >
          {t(CHECK_IN_OUTCOME_LABEL[note.outcome], {
            when: relativeTime(note.at, i18n.language),
          })}
        </p>
      ) : null}
    </div>
  );
}
