import React from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";
import { ArrowLeft, Sparkles } from "lucide-react";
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
import { useTrackRealUsage } from "#/hooks/use-track-real-usage";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { BOT_CONTROL_TOOL_NAME } from "#/constants/bot-control";
import { isBotReceiptEvent } from "#/utils/bot-receipt";
import {
  BOT_CONTINUE_MESSAGE,
  createBotResultPoster,
  replayMissedBotCommands,
  setBotNavigator,
  unansweredReceiptId,
} from "#/services/bot-control";
import { buildBotBrief } from "#/lib/bots/brief";
import { findTemplate } from "#/lib/bots/templates";
import type { BotDraft, BotHome } from "#/lib/bots/model";
import { displayMood, useBotsStore, type BotRecord } from "#/stores/bots-store";
import { useEventStore } from "#/stores/use-event-store";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import useMetricsStore from "#/stores/metrics-store";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { BotAvatar } from "#/components/features/bots/bot-avatar";
import { BotBuilder } from "#/components/features/bots/bot-builder";
import { BotDeck } from "#/components/features/bots/bot-deck";
import { BotGallery } from "#/components/features/bots/bot-gallery";
import { useBotSpeech } from "#/components/features/bots/bot-voice";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import type { Provider } from "#/types/settings";
import "#/components/features/bots/bots.css";

/** Sent to the agent, not shown as UI copy: resume after a lost conversation. */
const RESTART_PROMPT =
  "You are resuming after your previous conversation was lost. Call describe first, then continue from your saved mission.";

const ENTRY_POINT = "neo_bot";
const MOBILE_TABS = ["chat", "deck"] as const;
const REPLAY_SETTLE_MS = 1500;
const CONTINUE_DELAY_MS = 2500;
const CONTINUE_WINDOW_MS = 120_000;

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

function BotTopBar({ bot }: { bot: BotRecord }) {
  const { t } = useTranslation("openhands");
  const navigate = useNavigate();
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border-color)] px-4 py-2">
      <button
        type="button"
        data-testid="bot-back"
        onClick={() => navigate("/bots")}
        className="ame-btn-ghost ame-btn-xs flex items-center gap-1"
      >
        <ArrowLeft size={13} aria-hidden />
        {t(I18nKey.BOTS$BACK)}
      </button>
      <span className="truncate text-sm font-medium text-[var(--text-primary)]">
        {bot.name}
      </span>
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

function BotChat({ bot }: { bot: BotRecord }) {
  const { t } = useTranslation("openhands");
  const surface = React.useMemo(
    () => ({
      showGitControls: false,
      placeholder: t(I18nKey.BOTS$COMPOSER_PLACEHOLDER, { name: bot.name }),
      hideEvent: isBotReceiptEvent,
    }),
    [t, bot.name],
  );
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
  React.useEffect(() => {
    if (replayedRef.current || eventCount === 0) return undefined;
    const timer = setTimeout(() => {
      replayedRef.current = true;
      void replayMissedBotCommands(useEventStore.getState().events, {
        postResult: createBotResultPoster(conversationId),
        conversationId,
      });
    }, REPLAY_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [eventCount, conversationId]);
}

/**
 * One nudge when the agent sits idle right after the user answered a card, or
 * with a receipt it never acted on: a receipt that lands mid-turn starts no
 * new run.
 */
function useContinueAfterReceipt(bot: BotRecord, agentIdle: boolean) {
  const conversationId = bot.conversationId!;
  const answered = bot.decisions.filter((d) => d.status === "answered").length;
  const seenRef = React.useRef(answered);
  const answeredAtRef = React.useRef<number | null>(null);
  const nudgedForRef = React.useRef<number | null>(null);
  const nudgedReceiptRef = React.useRef<string | null>(null);
  const eventCount = useEventStore((s) => s.events.length);

  React.useEffect(() => {
    if (answered > seenRef.current) answeredAtRef.current = Date.now();
    seenRef.current = answered;
    const answeredAt = answeredAtRef.current;
    if (!agentIdle) return undefined;
    const answerDue =
      answeredAt !== null &&
      nudgedForRef.current !== answeredAt &&
      Date.now() - answeredAt <= CONTINUE_WINDOW_MS;
    const receiptId = unansweredReceiptId(
      useEventStore.getState().events,
      Date.now(),
    );
    const receiptDue =
      receiptId !== null && nudgedReceiptRef.current !== receiptId;
    if (!answerDue && !receiptDue) return undefined;
    const timer = setTimeout(() => {
      // Marked only when sent: if the receipt itself starts a run, or another
      // event arrives first, the cleanup cancels this and it is judged again.
      nudgedForRef.current = answeredAt;
      nudgedReceiptRef.current = receiptId;
      void AgentServerConversationService.sendMessage(conversationId, {
        role: "user",
        content: [{ type: "text", text: BOT_CONTINUE_MESSAGE }],
      }).catch(() => {});
    }, CONTINUE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [agentIdle, answered, conversationId, eventCount]);
}

function BotPanes({ bot }: { bot: BotRecord }) {
  const { t } = useTranslation("openhands");
  const navigate = useNavigate();
  const isMobile = useBreakpoint();
  const [mobileTab, setMobileTab] = React.useState<"chat" | "deck">("chat");
  const conversationId = bot.conversationId!;
  const setConversationId = useBotsStore((s) => s.setConversationId);
  const { builder, edit } = useEditBot(bot);
  useTrackRealUsage();

  const { leftWidth, rightWidth, isDragging, containerRef, handleMouseDown } =
    useResizablePanels({
      defaultLeftWidth: 56,
      minLeftWidth: 35,
      maxLeftWidth: 70,
      storageKey: "bots-panel-width",
    });

  const postResult = React.useMemo(
    () => createBotResultPoster(conversationId),
    [conversationId],
  );
  useReplayMissedCommands(conversationId);

  // `open {go: true}` from the bot navigates through the real router.
  React.useEffect(() => {
    setBotNavigator((path) => navigate(path));
    return () => setBotNavigator(null);
  }, [navigate]);

  const executionStatus = useConversationStateStore((s) => s.execution_status);
  const agentIdle =
    executionStatus === ExecutionStatus.FINISHED ||
    executionStatus === ExecutionStatus.IDLE;
  useContinueAfterReceipt(bot, agentIdle);

  const costUsd = useMetricsStore((s) => s.cost);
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
            {mobileTab === "chat" ? <BotChat bot={bot} /> : deck}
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
          style={{ width: `${leftWidth}%` }}
          className="flex min-h-0 min-w-0 flex-col"
        >
          <BotChat bot={bot} />
        </div>
        <ResizeHandle onMouseDown={handleMouseDown} isDragging={isDragging} />
        <div
          style={{ width: `${rightWidth}%` }}
          data-testid="bot-deck-pane"
          className="min-h-0 min-w-0 border-l border-[var(--border-color)]"
        >
          {deck}
        </div>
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
            <BotTopBar bot={bot} />
            <BotPanes bot={bot} />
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
 * one bot's home: its chat on the left, its command deck on the right. A
 * top-level route, never co-mounted with `/conversations/:id` (global event
 * stores).
 */
function BotsScreen() {
  const { t } = useTranslation("openhands");
  const navigate = useNavigate();
  const { botId } = useParams<{ botId?: string }>();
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
  } = useUserConversation(conversationId);
  const conversationMissing =
    Boolean(conversationId) && isFetched && !error && !conversation;

  if (!botId) return <BotGallery />;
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
