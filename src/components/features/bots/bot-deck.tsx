import React from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  CalendarClock,
  Check,
  CircleDashed,
  CircleDot,
  ExternalLink,
  Footprints,
  MessageSquarePlus,
  Settings2,
  ShieldQuestion,
  SkipForward,
  Target,
  Trash2,
  Users,
} from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { useNavigation } from "#/context/navigation-context";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import {
  activeMission,
  openDecisions,
  useBotsStore,
  type BotRecord,
} from "#/stores/bots-store";
import {
  APPROVE_OPTION_ID,
  DENY_OPTION_ID,
  answerBotDecision,
  budgetSpent,
  createBotSchedule,
  refreshTeammates,
  removeBotSchedule,
  type PostResultFn,
} from "#/services/bot-control";
import {
  levelOf,
  type BotDecision,
  type BotMood,
  type StepStatus,
  type TeammateStatus,
} from "#/lib/bots/model";
import { findTemplate } from "#/lib/bots/templates";
import { BotAvatar } from "./bot-avatar";
import {
  MISSION_STATUS_LABEL,
  MOOD_LABEL,
  RANK_LABEL,
  TEAMMATE_STATUS_LABEL,
  formatUsd,
  relativeTime,
} from "./labels";
import "./bots.css";

const TEAM_POLL_MS = 8000;

function Section({
  icon,
  title,
  count,
  testId,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  count?: number;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <section data-testid={testId} className="flex flex-col gap-2">
      <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
        {icon}
        {title}
        {count ? (
          <span className="ame-badge ame-badge-neutral tabular-nums">
            {count}
          </span>
        ) : null}
      </h3>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-[var(--border-color)] p-3 text-xs text-[var(--text-tertiary)]">
      {children}
    </p>
  );
}

const STEP_ICON: Record<StepStatus, React.ReactNode> = {
  pending: <CircleDashed size={14} aria-hidden />,
  active: <CircleDot size={14} aria-hidden className="nb-live-dot" />,
  done: <Check size={14} aria-hidden />,
  skipped: <SkipForward size={14} aria-hidden />,
};

const TEAMMATE_BADGE: Record<TeammateStatus, string> = {
  starting: "ame-badge-neutral",
  working: "ame-badge-primary",
  idle: "ame-badge-warning",
  finished: "ame-badge-success",
  error: "ame-badge-danger",
  lost: "ame-badge-danger",
};

function DecisionCard({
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

interface BotDeckProps {
  bot: BotRecord;
  /** The bot's live conversation; null before it has been woken. */
  conversationId: string | null;
  postResult: PostResultFn;
  /** What the avatar shows right now (stored mood, or busy while it runs). */
  mood: BotMood;
  /** The bot's conversation ended in an error; shown instead of the mood. */
  runFailed?: boolean;
  speaking?: boolean;
  /** Spend of the bot's conversation as the runtime reports it. */
  costUsd: number | null;
  onEdit: () => void;
  onNewChat?: () => void;
}

/** Everything a bot is doing, and everything waiting on its owner. */
export function BotDeck({
  bot,
  conversationId,
  postResult,
  mood,
  runFailed = false,
  speaking = false,
  costUsd,
  onEdit,
  onNewChat,
}: BotDeckProps) {
  const { t, i18n } = useTranslation("openhands");
  const { navigate } = useNavigation();
  const setFollow = useBotsStore((s) => s.setFollow);
  const level = levelOf(bot.stats);
  const decisions = openDecisions(bot);
  const mission = activeMission(bot) ?? bot.missions[0] ?? null;
  const overBudget = budgetSpent(bot, costUsd);
  const template = findTemplate(bot.templateId);
  const suggested =
    template.suggestedSchedule &&
    !bot.schedules.some((s) => s.name === template.suggestedSchedule?.name)
      ? template.suggestedSchedule
      : null;
  const [scheduleBusy, setScheduleBusy] = React.useState(false);

  // Teammates live in their own conversations: poll them while any is busy.
  const busyTeammates = bot.teammates.filter(
    (m) => m.status === "starting" || m.status === "working",
  ).length;
  React.useEffect(() => {
    if (bot.teammates.length === 0) return undefined;
    void refreshTeammates(bot.id).catch(() => {});
    if (busyTeammates === 0) return undefined;
    const timer = setInterval(() => {
      void refreshTeammates(bot.id).catch(() => {});
    }, TEAM_POLL_MS);
    return () => clearInterval(timer);
  }, [bot.id, bot.teammates.length, busyTeammates]);

  const answer = (decisionId: string, optionId: string) => {
    void answerBotDecision(bot.id, decisionId, optionId, {
      postResult,
      conversationId: conversationId ?? undefined,
      navigate,
    });
  };

  const addSuggested = async () => {
    if (!suggested) return;
    setScheduleBusy(true);
    try {
      const ok = await createBotSchedule(bot.id, suggested).catch(() => false);
      if (!ok) displayErrorToast(t(I18nKey.BOTS$SCHEDULE_ERROR));
    } finally {
      setScheduleBusy(false);
    }
  };

  const removeSchedule = async (scheduleId: string) => {
    const ok = await removeBotSchedule(bot.id, scheduleId);
    if (!ok) displayErrorToast(t(I18nKey.BOTS$SCHEDULE_REMOVE_ERROR));
  };

  const stageStyle = {
    "--nb-primary": bot.look.primary,
    "--nb-secondary": bot.look.secondary,
    "--nb-progress": level.progress,
  } as React.CSSProperties;

  let spendLine = t(I18nKey.BOTS$SPEND_UNKNOWN);
  if (costUsd !== null) {
    spendLine =
      bot.budgetUsd !== null
        ? t(I18nKey.BOTS$SPEND, {
            spent: formatUsd(costUsd),
            budget: formatUsd(bot.budgetUsd),
          })
        : t(I18nKey.BOTS$SPEND_NO_BUDGET, { spent: formatUsd(costUsd) });
  }

  const doneSteps = mission
    ? mission.steps.filter((s) => s.status === "done" || s.status === "skipped")
        .length
    : 0;

  return (
    <div
      data-testid="bot-deck"
      style={stageStyle}
      className="flex h-full min-h-0 flex-col overflow-y-auto text-[var(--text-primary)]"
    >
      {/* Stage */}
      <div className="nb-stage flex shrink-0 flex-col gap-3 border-b border-[var(--border-color)] p-5">
        <div className="flex items-center gap-4">
          <div className="relative shrink-0">
            <BotAvatar
              look={bot.look}
              mood={mood}
              speaking={speaking}
              size={128}
              label={bot.name}
            />
            {mood === "celebrating" ? (
              <div aria-hidden className="pointer-events-none absolute inset-0">
                {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                  <span
                    key={i}
                    className="nb-confetti"
                    style={
                      {
                        left: `${10 + i * 11}%`,
                        background:
                          i % 2 ? bot.look.primary : bot.look.secondary,
                        animationDelay: `${i * 0.08}s`,
                        "--nb-dx": `${(i - 4) * 9}px`,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2
                  data-testid="bot-deck-name"
                  className="truncate text-xl font-semibold"
                >
                  {bot.name}
                </h2>
                {bot.tagline ? (
                  <p className="truncate text-xs text-[var(--text-secondary)]">
                    {bot.tagline}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 gap-1">
                <button
                  type="button"
                  data-testid="bot-deck-follow"
                  aria-pressed={bot.follow}
                  aria-label={
                    bot.follow
                      ? t(I18nKey.BOTS$FOLLOW_OFF)
                      : t(I18nKey.BOTS$FOLLOW_ON)
                  }
                  title={
                    bot.follow
                      ? t(I18nKey.BOTS$FOLLOW_OFF)
                      : t(I18nKey.BOTS$FOLLOW_ON)
                  }
                  onClick={() => setFollow(bot.id, !bot.follow)}
                  className={cn(
                    "ame-btn-icon ame-btn-icon-sm",
                    bot.follow && "ame-btn-icon-primary",
                  )}
                >
                  <Footprints size={15} aria-hidden />
                </button>
                {onNewChat ? (
                  <button
                    type="button"
                    data-testid="bot-deck-new-chat"
                    aria-label={t(I18nKey.BOTS$NEW_CHAT)}
                    title={t(I18nKey.BOTS$NEW_CHAT)}
                    onClick={onNewChat}
                    className="ame-btn-icon ame-btn-icon-sm"
                  >
                    <MessageSquarePlus size={15} aria-hidden />
                  </button>
                ) : null}
                <button
                  type="button"
                  data-testid="bot-deck-edit"
                  aria-label={t(I18nKey.BOTS$EDIT)}
                  title={t(I18nKey.BOTS$EDIT)}
                  onClick={onEdit}
                  className="ame-btn-icon ame-btn-icon-sm"
                >
                  <Settings2 size={15} aria-hidden />
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                data-testid="bot-deck-mood"
                className={cn(
                  "ame-badge",
                  runFailed ? "ame-badge-danger" : "ame-badge-primary",
                )}
              >
                {t(runFailed ? I18nKey.BOTS$RUN_FAILED : MOOD_LABEL[mood])}
              </span>
              <span className="flex items-center gap-2">
                <span className="nb-ring flex h-7 w-7 items-center justify-center rounded-full">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-base-secondary text-[10px] font-semibold tabular-nums">
                    {level.level}
                  </span>
                </span>
                <span data-testid="bot-deck-level" className="font-medium">
                  {t(RANK_LABEL[level.rank])}
                </span>
                <span className="text-[var(--text-tertiary)]">
                  {t(I18nKey.BOTS$XP_TO_NEXT, {
                    count: level.ceiling - level.xp,
                    level: level.level + 1,
                  })}
                </span>
              </span>
            </div>
            <span
              data-testid="bot-deck-spend"
              className="text-xs text-[var(--text-tertiary)]"
            >
              {spendLine}
            </span>
          </div>
        </div>
        {bot.saying ? (
          <div
            key={bot.saying}
            data-testid="bot-deck-saying"
            className="nb-bubble rounded-2xl rounded-tl-sm border border-[var(--border-color)] bg-base-secondary px-3 py-2 text-sm"
          >
            {bot.saying}
          </div>
        ) : null}
        {overBudget ? (
          <p
            data-testid="bot-deck-budget-reached"
            className="ame-alert ame-alert-warning text-xs"
          >
            {t(I18nKey.BOTS$BUDGET_REACHED)}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-6 p-5">
        {decisions.length > 0 ? (
          <Section
            icon={<ShieldQuestion size={14} aria-hidden />}
            title={t(I18nKey.BOTS$DECK_DECISIONS)}
            count={decisions.length}
            testId="bot-deck-decisions"
          >
            {decisions.map((decision) => (
              <DecisionCard
                key={decision.id}
                decision={decision}
                onAnswer={(optionId) => answer(decision.id, optionId)}
              />
            ))}
          </Section>
        ) : null}

        <Section
          icon={<Target size={14} aria-hidden />}
          title={t(I18nKey.BOTS$DECK_MISSION)}
          testId="bot-deck-mission"
        >
          {mission ? (
            <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-color)] p-3">
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-medium">{mission.title}</span>
                <span
                  className={cn(
                    "ame-badge shrink-0",
                    mission.status === "done" && "ame-badge-success",
                    mission.status === "active" && "ame-badge-primary",
                    mission.status === "blocked" && "ame-badge-warning",
                    mission.status === "failed" && "ame-badge-danger",
                  )}
                >
                  {t(MISSION_STATUS_LABEL[mission.status])}
                </span>
              </div>
              {mission.steps.length > 0 ? (
                <>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--border-color)]">
                    <div
                      className="h-full rounded-full bg-[var(--nb-primary)] transition-[width] duration-500"
                      style={{
                        width: `${(doneSteps / mission.steps.length) * 100}%`,
                      }}
                    />
                  </div>
                  <span className="text-[11px] text-[var(--text-tertiary)]">
                    {t(I18nKey.BOTS$STEPS_PROGRESS, {
                      done: doneSteps,
                      total: mission.steps.length,
                    })}
                  </span>
                  <ol className="flex flex-col gap-1.5">
                    {mission.steps.map((step) => (
                      <li
                        key={step.id}
                        data-status={step.status}
                        className={cn(
                          "flex items-start gap-2 text-sm",
                          step.status === "pending" &&
                            "text-[var(--text-tertiary)]",
                          step.status === "skipped" &&
                            "text-[var(--text-tertiary)] line-through",
                          step.status === "active" &&
                            "font-medium text-[var(--nb-primary)]",
                        )}
                      >
                        <span className="mt-0.5 shrink-0">
                          {STEP_ICON[step.status]}
                        </span>
                        {step.title}
                      </li>
                    ))}
                  </ol>
                </>
              ) : null}
              {mission.summary ? (
                <p className="whitespace-pre-wrap text-xs text-[var(--text-secondary)]">
                  {mission.summary}
                </p>
              ) : null}
            </div>
          ) : (
            <Empty>{t(I18nKey.BOTS$MISSION_EMPTY)}</Empty>
          )}
        </Section>

        <Section
          icon={<Users size={14} aria-hidden />}
          title={t(I18nKey.BOTS$DECK_TEAM)}
          count={bot.teammates.length}
          testId="bot-deck-team"
        >
          {bot.teammates.length === 0 ? (
            <Empty>{t(I18nKey.BOTS$TEAM_EMPTY)}</Empty>
          ) : (
            <ul className="flex flex-col gap-2">
              {bot.teammates.map((mate) => (
                <li
                  key={mate.id}
                  data-testid={`bot-teammate-${mate.id}`}
                  className="flex flex-col gap-1 rounded-xl border border-[var(--border-color)] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">
                      {mate.title || mate.role}
                    </span>
                    <span
                      className={cn(
                        "ame-badge shrink-0",
                        TEAMMATE_BADGE[mate.status],
                      )}
                    >
                      {t(TEAMMATE_STATUS_LABEL[mate.status])}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-xs text-[var(--text-secondary)]">
                    {mate.lastMessage || mate.task}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(`/conversations/${mate.conversationId}`)
                    }
                    className="ame-btn-link flex w-fit items-center gap-1 text-xs"
                  >
                    <ExternalLink size={11} aria-hidden />
                    {t(I18nKey.BOTS$OPEN_CONVERSATION)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          icon={<CalendarClock size={14} aria-hidden />}
          title={t(I18nKey.BOTS$DECK_SCHEDULES)}
          count={bot.schedules.length}
          testId="bot-deck-schedules"
        >
          {bot.schedules.length === 0 && !suggested ? (
            <Empty>{t(I18nKey.BOTS$SCHEDULES_EMPTY)}</Empty>
          ) : null}
          {bot.schedules.map((schedule) => (
            <div
              key={schedule.id}
              data-testid={`bot-schedule-${schedule.id}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-color)] p-3"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">
                  {schedule.name}
                </div>
                <code className="text-[11px] text-[var(--text-tertiary)]">
                  {schedule.trigger}
                </code>
              </div>
              <button
                type="button"
                aria-label={t(I18nKey.BOTS$SCHEDULE_REMOVE)}
                title={t(I18nKey.BOTS$SCHEDULE_REMOVE)}
                onClick={() => void removeSchedule(schedule.id)}
                className="ame-btn-icon ame-btn-icon-sm"
              >
                <Trash2 size={14} aria-hidden />
              </button>
            </div>
          ))}
          {suggested ? (
            <div
              data-testid="bot-schedule-suggested"
              className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--border-color)] p-3"
            >
              <div className="min-w-0">
                <div className="truncate text-sm">
                  {t(I18nKey.BOTS$SCHEDULE_SUGGESTED, { name: suggested.name })}
                </div>
                <code className="text-[11px] text-[var(--text-tertiary)]">
                  {suggested.cron}
                </code>
              </div>
              <button
                type="button"
                disabled={scheduleBusy}
                data-testid="bot-schedule-suggested-add"
                onClick={() => void addSuggested()}
                className="ame-btn-secondary ame-btn-xs shrink-0"
              >
                {t(I18nKey.BOTS$SCHEDULE_ADD)}
              </button>
            </div>
          ) : null}
        </Section>

        <Section
          icon={<Activity size={14} aria-hidden />}
          title={t(I18nKey.BOTS$DECK_ACTIVITY)}
          testId="bot-deck-activity"
        >
          {bot.activity.length === 0 ? (
            <Empty>{t(I18nKey.BOTS$ACTIVITY_EMPTY)}</Empty>
          ) : (
            <ul className="flex flex-col">
              {bot.activity.slice(0, 40).map((entry) => (
                <li
                  key={entry.id}
                  data-kind={entry.kind}
                  className="flex items-start gap-2 border-l border-[var(--border-color)] py-1.5 pl-3 text-xs"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "-ml-[15px] mt-1 h-1.5 w-1.5 shrink-0 rounded-full",
                      entry.kind === "error" || entry.kind === "refused"
                        ? "bg-[var(--danger-500,#ef4444)]"
                        : "bg-[var(--nb-primary)]",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="break-words text-[var(--text-secondary)]">
                      {entry.text}
                    </span>
                    {entry.link ? (
                      <button
                        type="button"
                        onClick={() => navigate(entry.link!.path)}
                        className="ame-btn-link ml-1 text-xs"
                      >
                        {entry.link.label}
                      </button>
                    ) : null}
                  </span>
                  <time
                    dateTime={entry.at}
                    className="shrink-0 text-[var(--text-tertiary)]"
                  >
                    {relativeTime(entry.at, i18n.language)}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          icon={<Target size={14} aria-hidden />}
          title={t(I18nKey.BOTS$DECK_STATS)}
          testId="bot-deck-stats"
        >
          <dl className="grid grid-cols-5 gap-2 text-center">
            {(
              [
                [I18nKey.BOTS$STAT_ACTIONS, bot.stats.actions],
                [I18nKey.BOTS$STAT_MISSIONS, bot.stats.missionsCompleted],
                [I18nKey.BOTS$STAT_DECISIONS, bot.stats.decisionsAnswered],
                [I18nKey.BOTS$STAT_DELEGATIONS, bot.stats.delegations],
                [I18nKey.BOTS$STAT_MEMORIES, bot.stats.memories],
              ] as const
            ).map(([key, value]) => (
              <div
                key={key}
                className="rounded-xl border border-[var(--border-color)] px-1 py-2"
              >
                <dd className="text-lg font-semibold tabular-nums">{value}</dd>
                <dt className="truncate text-[10px] uppercase tracking-wide text-[var(--text-tertiary)]">
                  {t(key)}
                </dt>
              </div>
            ))}
          </dl>
        </Section>
      </div>
    </div>
  );
}
