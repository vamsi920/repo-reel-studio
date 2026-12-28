import React from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { ArrowLeft, PanelRight, Sparkles } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import {
  NavigationProvider,
  useNavigation,
  type NavigationContextValue,
} from "#/context/navigation-context";
import { WebSocketProviderWrapper } from "#/contexts/websocket-provider-wrapper";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { EventHandler } from "#/wrapper/event-handler";
import { ChatInterface } from "#/components/features/chat/chat-interface";
import { ChatSurfaceProvider } from "#/context/chat-surface-context";
import { ResizeHandle } from "#/components/ui/resize-handle";
import { useResizablePanels } from "#/hooks/use-resizable-panels";
import { useBreakpoint } from "#/hooks/use-breakpoint";
import { useCreateConversation } from "#/hooks/mutation/use-create-conversation";
import { useUserConversation } from "#/hooks/query/use-user-conversation";
import { useStudioCatchUpHistory } from "#/hooks/use-studio-catch-up-history";
import { flushReceiptOutbox } from "#/services/client-tool-receipts";
import { useConfirmedMissing } from "#/hooks/use-confirmed-missing";
import { useTrackRealUsage } from "#/hooks/use-track-real-usage";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import {
  BOT_CONTROL_TOOL_NAME,
  BOT_RESULT_PREFIX,
} from "#/constants/bot-control";
import { isBotReceiptEvent } from "#/utils/bot-receipt";
import {
  BOT_CONTINUE_MESSAGE,
  answerBotDecision,
  createBotResultPoster,
  refreshTeammates,
  watchedTeammates,
  replayMissedBotCommands,
  setBotNavigator,
  unansweredReceiptId,
} from "#/services/bot-control";
import { buildBotBrief } from "#/lib/bots/brief";
import { findTemplate } from "#/lib/bots/templates";
import type { BotDraft, BotHome } from "#/lib/bots/model";
import {
  displayMood,
  openDecisions,
  useBotsStore,
  type BotRecord,
} from "#/stores/bots-store";
import { presenceOf, useBotsLiveStore } from "#/stores/bots-live-store";
import { readBotLive } from "#/services/bot-background";
import { stopWhenOverBudget } from "#/services/bot-budget";
import { modelChoice } from "#/services/bot-model";
import { useBotModelSync } from "#/hooks/use-bot-model-sync";
import { useHoldBotLock } from "#/hooks/use-bot-background";
import { useEventStore } from "#/stores/use-event-store";
import { useContinueAfterReceipt } from "#/hooks/use-continue-after-receipt";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import useMetricsStore from "#/stores/metrics-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { BotAvatar } from "#/components/features/bots/bot-avatar";
import { BotBuilder } from "#/components/features/bots/bot-builder";
import { BotDecisionCard } from "#/components/features/bots/bot-decision-card";
import { BotDeck } from "#/components/features/bots/bot-deck";
import { BotGallery } from "#/components/features/bots/bot-gallery";
import { BotStallNotice } from "#/components/features/bots/bot-stall-notice";
import { PRESENCE_LABEL } from "#/components/features/bots/labels";
import { useBotSpeech } from "#/components/features/bots/bot-voice";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import type { Provider } from "#/types/settings";
import "#/components/features/bots/bots.css";

/** Sent to the agent, not shown as UI copy: resume after a lost conversation. */
const RESTART_PROMPT =
  "You are resuming after your previous conversation was lost. Call describe first, then continue from your saved mission.";

const ENTRY_POINT = "neo_bot";
/** Set by the sidebar's + to land in the goal box. */
const NEW_PARAM = "new";
/** Set by the gallery after creating a bot from a goal. */
const WAKE_PARAM = "wake";
const MOBILE_TABS = ["chat", "deck"] as const;
const DECK_OPEN_KEY = "neodevex-bot-deck-open";
const REPLAY_SETTLE_MS = 1500;
const TEAM_POLL_MS = 6000;

/* ── Conversation launch ───────────────────────────────────────────────── */

type CreateVariables = Parameters<
  ReturnType<typeof useCreateConversation>["mutateAsync"]
>[0];

function variablesForHome(home: BotHome): CreateVariables {
  if (home.kind === "folder") return { workingDir: home.name };
  if (home.kind === "repository")
    return {
      repository: {
        name: home.name,
        gitProvider: (home.gitProvider ?? "github") as Provider,
        branch: home.branch,
      },
    };
  return {};
}

function useLaunchBotConversation() {
  const { t } = useTranslation("openhands");
  const { mutateAsync: createConversation } = useCreateConversation();
  const setConversationId = useBotsStore((s) => s.setConversationId);
  return React.useCallback(
    async (bot: BotRecord, query: string) => {
      const created = await createConversation({
        ...variablesForHome(bot.home),
        query,
        extraSystemSuffix: buildBotBrief(bot),
        studioTool: BOT_CONTROL_TOOL_NAME,
        entryPoint: ENTRY_POINT,
        // An agent-profile launch drops the brief, and a bot without its
        // brief is a stranger.
        skipAgentProfile: true,
        model: modelChoice(bot.model),
      });
      setConversationId(bot.id, created.conversation_id);
      void AgentServerConversationService.updateConversationTitle(
        created.conversation_id,
        t(I18nKey.BOTS$CONVERSATION_TITLE, { name: bot.name }),
      ).catch(() => {});
      return created.conversation_id;
    },
    [createConversation, setConversationId, t],
  );
}

function stageStyle(bot: BotRecord) {
  return {
    "--nb-primary": bot.look.primary,
    "--nb-secondary": bot.look.secondary,
  } as React.CSSProperties;
}

/* ── Shared chrome ─────────────────────────────────────────────────────── */

function BotTopBar({
  bot,
  deckOpen,
  onToggleDeck,
}: {
  bot: BotRecord;
  deckOpen?: boolean;
  onToggleDeck?: () => void;
}) {
  const { t } = useTranslation("openhands");
  const navigate = useNavigate();
  const live = useBotsLiveStore((s) => s.byBot[bot.id]);
  const presence = presenceOf(bot, live);
  const waiting = openDecisions(bot).length;
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border-color)] px-4 py-2">
      <button
        type="button"
        data-testid="bot-back"
        aria-label={t(I18nKey.BOTS$BACK)}
        title={t(I18nKey.BOTS$BACK)}
        onClick={() => navigate("/bots")}
        className="ame-btn-icon ame-btn-icon-sm"
      >
        <ArrowLeft size={14} aria-hidden />
      </button>
      <BotAvatar look={bot.look} mood="idle" size={30} still />
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
          {bot.name}
        </span>
        <span
          data-testid="bot-presence"
          data-presence={presence}
          className="truncate text-xs text-[var(--text-tertiary)]"
        >
          {waiting > 0
            ? t(I18nKey.BOTS$COMPANION_NEEDS_YOU, { count: waiting })
            : t(PRESENCE_LABEL[presence])}
        </span>
      </span>
      {onToggleDeck ? (
        <button
          type="button"
          data-testid="bot-deck-toggle"
          aria-pressed={deckOpen}
          aria-label={t(I18nKey.BOTS$DECK_TOGGLE)}
          title={t(I18nKey.BOTS$DECK_TOGGLE)}
          onClick={onToggleDeck}
          className={cn(
            "ame-btn-icon ame-btn-icon-sm",
            deckOpen && "ame-btn-icon-primary",
          )}
        >
          <PanelRight size={15} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

function useEditBot(bot: BotRecord) {
  const updateBot = useBotsStore((s) => s.updateBot);
  const [editing, setEditing] = React.useState(false);
  const builder = editing ? (
    <BotBuilder
      mode="edit"
      initial={bot}
      onClose={() => setEditing(false)}
      onSubmit={(draft: BotDraft) => {
        updateBot(bot.id, draft);
        setEditing(false);
      }}
    />
  ) : null;
  return { builder, edit: () => setEditing(true) };
}

/* ── Before the first conversation ─────────────────────────────────────── */

/** A bot with no live conversation: wake it with a first job. */
function WakeScreen({ bot, lost }: { bot: BotRecord; lost: boolean }) {
  const { t } = useTranslation("openhands");
  const launch = useLaunchBotConversation();
  const { builder, edit } = useEditBot(bot);
  const [text, setText] = React.useState("");
  const [starting, setStarting] = React.useState(false);
  const starters = findTemplate(bot.templateId).starters;

  const [params, setParams] = useSearchParams();
  const wakeNow = params.get(WAKE_PARAM) !== null;
  const wokenRef = React.useRef(false);

  const start = async (query: string) => {
    if (starting) return;
    setStarting(true);
    try {
      await launch(bot, query);
    } catch (error) {
      displayErrorToast(
        error instanceof Error && error.message
          ? error.message
          : t(I18nKey.BOTS$START_ERROR),
      );
    } finally {
      setStarting(false);
    }
  };

  // A bot made from a goal starts on it at once: nobody wants to say it twice.
  React.useEffect(() => {
    if (!wakeNow || lost || wokenRef.current) return;
    wokenRef.current = true;
    // Dropped first, so a reload never starts it a second time.
    setParams({}, { replace: true });
    void start(
      t(I18nKey.BOTS$GOAL_FIRST_MESSAGE, {
        goal: bot.mission.replace(/[.\s]+$/, ""),
      }),
    );
  }, [wakeNow, lost]);

  return (
    <main
      data-testid="bot-wake"
      style={stageStyle(bot)}
      className="flex h-full min-h-0 flex-col"
    >
      <BotTopBar bot={bot} />
      <div className="nb-stage flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-y-auto p-8 text-center">
        <BotAvatar
          look={bot.look}
          mood={starting ? "thinking" : "sleeping"}
          size={190}
          label={bot.name}
        />
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
            {lost
              ? t(I18nKey.BOTS$LOST_TITLE, { name: bot.name })
              : t(I18nKey.BOTS$WAKE_TITLE, { name: bot.name })}
          </h1>
          <p className="max-w-[56ch] text-sm text-[var(--text-secondary)]">
            {lost ? t(I18nKey.BOTS$LOST_BODY) : t(I18nKey.BOTS$WAKE_BODY)}
          </p>
        </div>
        {lost ? (
          <button
            type="button"
            data-testid="bot-restart"
            disabled={starting}
            onClick={() => void start(RESTART_PROMPT)}
            className="ame-btn-primary ame-btn-sm"
          >
            {t(I18nKey.BOTS$LOST_BUTTON)}
          </button>
        ) : (
          <>
            <form
              className="flex w-full max-w-[560px] gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void start(text.trim() || t(I18nKey.BOTS$WAKE_DEFAULT));
              }}
            >
              <input
                data-testid="bot-wake-input"
                value={text}
                disabled={starting}
                placeholder={t(I18nKey.BOTS$WAKE_PLACEHOLDER, {
                  name: bot.name,
                })}
                onChange={(e) => setText(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-[var(--border-color)] bg-base-secondary px-4 py-2.5 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--nb-primary)]"
              />
              <button
                type="submit"
                data-testid="bot-wake-start"
                disabled={starting}
                className="ame-btn-primary ame-btn-sm flex items-center gap-1.5"
              >
                <Sparkles size={14} aria-hidden />
                {t(I18nKey.BOTS$WAKE_BUTTON)}
              </button>
            </form>
            {starters.length > 0 ? (
              <div className="flex max-w-[640px] flex-col items-center gap-2">
                <span className="text-[11px] uppercase tracking-wide text-[var(--text-tertiary)]">
                  {t(I18nKey.BOTS$STARTERS)}
                </span>
                <div className="flex flex-wrap justify-center gap-2">
                  {starters.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      disabled={starting}
                      data-testid="bot-starter"
                      onClick={() => void start(starter)}
                      className="rounded-full border border-[var(--border-color)] bg-base-secondary px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--nb-primary)] hover:text-[var(--text-primary)]"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        )}
        <button
          type="button"
          data-testid="bot-wake-edit"
          onClick={edit}
          className="ame-btn-ghost ame-btn-xs"
        >
          {t(I18nKey.BOTS$EDIT)}
        </button>
      </div>
      {builder}
    </main>
  );
}

/* ── Live bot ──────────────────────────────────────────────────────────── */

function BotChat({
  bot,
  conversationId,
  postResult,
}: {
  bot: BotRecord;
  conversationId: string;
  postResult: ReturnType<typeof createBotResultPoster>;
}) {
  const { t } = useTranslation("openhands");
  const navigate = useNavigate();
  const decisions = openDecisions(bot);
  const surface = {
    showGitControls: false,
    placeholder: t(I18nKey.BOTS$COMPOSER_PLACEHOLDER, { name: bot.name }),
    hideEvent: isBotReceiptEvent,
    aboveComposer: (
      <>
        <BotStallNotice bot={bot} conversationId={conversationId} />
        {decisions.length > 0 ? (
          <div
            data-testid="bot-chat-decisions"
            // Room for the status pill that floats above the composer.
            className="mx-1 mb-9 flex max-h-[50vh] flex-col gap-2 overflow-y-auto"
          >
            {decisions.map((decision) => (
              <BotDecisionCard
                key={decision.id}
                decision={decision}
                onAnswer={(optionId) => {
                  void answerBotDecision(bot.id, decision.id, optionId, {
                    postResult,
                    conversationId,
                    navigate,
                  });
                }}
              />
            ))}
          </div>
        ) : null}
      </>
    ),
  };
  return (
    <ChatSurfaceProvider value={surface}>
      <ChatInterface />
    </ChatSurfaceProvider>
  );
}

/**
 * Commands the bot sent while this page was closed are dispatched once the
 * loaded history settles.
 */
function useReplayMissedCommands(conversationId: string) {
  const eventCount = useEventStore((s) => s.events.length);
  const replayedRef = React.useRef(false);
  const { data: conversation } = useUserConversation(conversationId);
  const withOlderHistory = useStudioCatchUpHistory(
    conversationId,
    conversation?.conversation_url ?? null,
    conversation?.session_api_key ?? null,
    BOT_RESULT_PREFIX,
  );
  React.useEffect(() => {
    if (replayedRef.current || eventCount === 0) return undefined;
    const timer = setTimeout(() => {
      const { events, loadedConversationId } = useEventStore.getState();
      // Events left over from the page the user came from are not ours.
      if (loadedConversationId !== conversationId) return;
      replayedRef.current = true;
      void withOlderHistory(events)
        .then(async (history) => {
          await replayMissedBotCommands(history, {
            postResult: createBotResultPoster(conversationId),
            conversationId,
          });
          // Receipts a closed page never delivered (BF-572).
          await flushReceiptOutbox(conversationId, history, BOT_RESULT_PREFIX);
        })
        .catch(() => {});
    }, REPLAY_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [eventCount, conversationId, withOlderHistory]);
}

/** Teammates live in their own conversations: poll them while any is busy. */
function useTeammateReports(
  bot: BotRecord,
  report: ReturnType<typeof createBotResultPoster>,
  drivesBot: boolean,
) {
  // Busy teammates, and ones a crash stopped that may be started again.
  const busy = watchedTeammates(bot).length;
  React.useEffect(() => {
    if (busy === 0 || !drivesBot) return undefined;
    const look = () => void refreshTeammates(bot.id, report).catch(() => {});
    look();
    const timer = setInterval(look, TEAM_POLL_MS);
    return () => clearInterval(timer);
  }, [bot.id, busy, report, drivesBot]);
}

function BotPanes({ bot, deckOpen }: { bot: BotRecord; deckOpen: boolean }) {
  const { t } = useTranslation("openhands");
  const navigate = useNavigate();
  const isMobile = useBreakpoint();
  const [mobileTab, setMobileTab] = React.useState<"chat" | "deck">("chat");
  const conversationId = bot.conversationId!;
  const setConversationId = useBotsStore((s) => s.setConversationId);
  const { builder, edit } = useEditBot(bot);
  useTrackRealUsage();
  const drivesBot = useHoldBotLock(bot.id);
  useBotModelSync(bot, conversationId);

  const { leftWidth, rightWidth, isDragging, containerRef, handleMouseDown } =
    useResizablePanels({
      defaultLeftWidth: 64,
      minLeftWidth: 40,
      maxLeftWidth: 78,
      storageKey: "bots-chat-width",
    });

  const postResult = React.useMemo(
    () => createBotResultPoster(conversationId),
    [conversationId],
  );
  useReplayMissedCommands(conversationId);
  useTeammateReports(bot, postResult, drivesBot);

  // `open {go: true}` from the bot navigates through the real router.
  React.useEffect(() => {
    setBotNavigator((path) => navigate(path));
    return () => setBotNavigator(null);
  }, [navigate]);

  const executionStatus = useConversationStateStore((s) => s.execution_status);
  const agentIdle =
    executionStatus === ExecutionStatus.FINISHED ||
    executionStatus === ExecutionStatus.IDLE;
  const cardOpen = openDecisions(bot).length > 0;
  const findReceiptId = React.useCallback(
    (events: Parameters<typeof unansweredReceiptId>[0], now: number) =>
      unansweredReceiptId(events, now, cardOpen),
    [cardOpen],
  );
  useContinueAfterReceipt({
    conversationId,
    agentIdle,
    findReceiptId,
    message: BOT_CONTINUE_MESSAGE,
  });

  // The socket reports spend with the next model call; until then, what the
  // background runner last read is the truth.
  const metricsCost = useMetricsStore((s) => s.cost);
  const lastCost = useBotsLiveStore((s) => s.byBot[bot.id]?.costUsd ?? null);
  const costUsd = metricsCost ?? lastCost;
  React.useEffect(() => {
    void readBotLive(bot.id, conversationId).catch(() => {});
  }, [bot.id, conversationId]);
  // This page has the live socket, so it reports what the runner cannot see.
  React.useEffect(() => {
    if (!executionStatus) return;
    useBotsLiveStore
      .getState()
      .setLive(bot.id, { status: executionStatus, costUsd });
  }, [bot.id, executionStatus, costUsd]);
  React.useEffect(() => {
    void stopWhenOverBudget(bot.id, conversationId, executionStatus, costUsd);
  }, [bot.id, conversationId, executionStatus, costUsd]);
  const speaking = useBotSpeech(bot.voice, bot.saying);

  // What the avatar shows: a failed run first, then a waiting card, live
  // work, and finally the mood the bot last set for itself.
  const { mood, runFailed } = displayMood(bot, executionStatus);

  const deck = (
    <BotDeck
      bot={bot}
      conversationId={conversationId}
      postResult={postResult}
      mood={mood}
      runFailed={runFailed}
      speaking={speaking}
      costUsd={costUsd}
      onEdit={edit}
      onNewChat={() => setConversationId(bot.id, null)}
      decisionsInChat={!isMobile}
    />
  );
  const chat = (
    <BotChat
      bot={bot}
      conversationId={conversationId}
      postResult={postResult}
    />
  );

  if (isMobile) {
    return (
      <>
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 gap-1 border-b border-[var(--border-color)] px-2">
            {MOBILE_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                data-testid={`bot-mobile-tab-${tab}`}
                onClick={() => setMobileTab(tab)}
                className={cn(
                  "-mb-px border-b-2 px-3 py-2 text-sm",
                  mobileTab === tab
                    ? "border-[var(--primary-500)] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-tertiary)]",
                )}
              >
                {tab === "chat"
                  ? t(I18nKey.BOTS$MOBILE_CHAT)
                  : t(I18nKey.BOTS$MOBILE_DECK)}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1">
            {mobileTab === "chat" ? chat : deck}
          </div>
        </div>
        {builder}
      </>
    );
  }

  return (
    <>
      <div ref={containerRef} className="flex min-h-0 flex-1">
        <div
          style={{ width: deckOpen ? `${leftWidth}%` : "100%" }}
          className="flex min-h-0 min-w-0 flex-col"
        >
          {chat}
        </div>
        {deckOpen ? (
          <>
            <ResizeHandle
              onMouseDown={handleMouseDown}
              isDragging={isDragging}
            />
            <div
              style={{ width: `${rightWidth}%` }}
              data-testid="bot-deck-pane"
              className="min-h-0 min-w-0 border-l border-[var(--border-color)]"
            >
              {deck}
            </div>
          </>
        ) : null}
      </div>
      {builder}
    </>
  );
}

/** Overrides `NavigationContext.conversationId` for the prop-less chat tree. */
function BotShell({
  bot,
  outerNavigation,
}: {
  bot: BotRecord;
  outerNavigation: NavigationContextValue;
}) {
  const conversationId = bot.conversationId!;
  const isMobile = useBreakpoint();
  const [deckOpen, setDeckOpen] = React.useState(
    () => localStorage.getItem(DECK_OPEN_KEY) !== "false",
  );
  const toggleDeck = () => {
    localStorage.setItem(DECK_OPEN_KEY, String(!deckOpen));
    setDeckOpen(!deckOpen);
  };
  const value = React.useMemo<NavigationContextValue>(
    () => ({ ...outerNavigation, conversationId }),
    [outerNavigation, conversationId],
  );
  return (
    <NavigationProvider value={value}>
      <WebSocketProviderWrapper conversationId={conversationId}>
        <EventHandler>
          <main
            data-testid="bot-home"
            style={stageStyle(bot)}
            className="flex h-full min-h-0 flex-col"
          >
            <BotTopBar
              bot={bot}
              deckOpen={deckOpen}
              onToggleDeck={isMobile ? undefined : toggleDeck}
            />
            <BotPanes bot={bot} deckOpen={deckOpen} />
          </main>
        </EventHandler>
      </WebSocketProviderWrapper>
    </NavigationProvider>
  );
}

/* ── Route ─────────────────────────────────────────────────────────────── */

/**
 * Neo Bots.
 *
 * `/bots` is the gallery (your bots, starters, builder); `/bots/:botId` is
 * one bot's home: its chat, with a command deck beside it. A
 * top-level route, never co-mounted with `/conversations/:id` (global event
 * stores).
 */
function BotsScreen() {
  const { t } = useTranslation("openhands");
  const navigate = useNavigate();
  const { botId } = useParams<{ botId?: string }>();
  const [params] = useSearchParams();
  const outerNavigation = useNavigation();
  const active = useActiveBackend();
  const bot = useBotsStore((s) => (botId ? s.bots[botId] : undefined));

  const mountedBackendId = React.useRef(active.backend.id);
  const mountedOrgId = React.useRef(active.orgId);
  const backendChanged =
    mountedBackendId.current !== active.backend.id ||
    mountedOrgId.current !== active.orgId;
  React.useEffect(() => {
    if (backendChanged) navigate("/bots", { replace: true });
  }, [backendChanged, navigate]);

  const conversationId = bot?.conversationId ?? null;
  const {
    data: conversation,
    isFetched,
    error,
    dataUpdatedAt,
    refetch,
  } = useUserConversation(conversationId);
  // Asked twice before it counts as lost: a busy server once answered
  // "not found" for a conversation in the middle of a long command.
  const conversationMissing = useConfirmedMissing({
    answeredMissing:
      Boolean(conversationId) && isFetched && !error && !conversation,
    dataUpdatedAt,
    refetch,
  });

  if (!botId) return <BotGallery creating={params.get(NEW_PARAM) !== null} />;
  if (backendChanged) return <main className="p-6" data-testid="bot-missing" />;
  if (!bot)
    return (
      <main
        data-testid="bot-missing"
        className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
      >
        <p className="text-sm text-[var(--text-secondary)]">
          {t(I18nKey.BOTS$MISSING)}
        </p>
        <button
          type="button"
          onClick={() => navigate("/bots")}
          className="ame-btn-secondary ame-btn-sm"
        >
          {t(I18nKey.BOTS$BACK)}
        </button>
      </main>
    );
  if (!bot.conversationId || conversationMissing)
    return <WakeScreen bot={bot} lost={conversationMissing} />;
  // Keyed by conversation: a new chat remounts the socket and event stores.
  return (
    <BotShell
      key={bot.conversationId}
      bot={bot}
      outerNavigation={outerNavigation}
    />
  );
}

export default BotsScreen;
