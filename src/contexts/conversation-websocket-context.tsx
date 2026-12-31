import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { ExecutionStatus } from "#/types/agent-server/core/base/common";
import { ConversationClient } from "@openhands/typescript-client/clients";

import { useQueryClient } from "@tanstack/react-query";
import { useWebSocket, WebSocketHookOptions } from "#/hooks/use-websocket";
import { SERVER_CONNECTION_ERROR_MESSAGE } from "#/constants/server-connection-error";
import { useEventStore } from "#/stores/use-event-store";
import { useErrorMessageStore } from "#/stores/error-message-store";
import { useOptimisticUserMessageStore } from "#/stores/optimistic-user-message-store";
import { useConversationStateStore } from "#/stores/conversation-state-store";
import { commandFromEvent, useCommandStore } from "#/stores/command-store";
import { findBotForConversation } from "#/stores/bots-store";
import { useBrowserStore } from "#/stores/browser-store";
import { useGoalStore } from "#/stores/goal-store";
import {
  isAgentServerEvent,
  isAgentErrorEvent,
  isUserMessageEvent,
  isActionEvent,
  isConversationStateUpdateEvent,
  isFullStateConversationStateUpdateEvent,
  isAgentStatusConversationStateUpdateEvent,
  isStatsConversationStateUpdateEvent,
  isGoalConversationStateUpdateEvent,
  isExecuteBashActionEvent,
  isExecuteBashObservationEvent,
  isDisplayableErrorEvent,
  isServerErrorEvent,
  isPlanningFileEditorObservationEvent,
  isBrowserObservationEvent,
  isBrowserNavigateActionEvent,
  isSwitchLLMObservationEvent,
  isCanvasUIActionEvent,
  isLaunchChildConversationActionEvent,
  isOnboardingControlActionEvent,
  isModernizationControlActionEvent,
  isSynthControlActionEvent,
  isTestControlActionEvent,
  isBotControlActionEvent,
} from "#/types/agent-server/type-guards";
import { handleCanvasUIAction } from "#/services/canvas-ui";
import { handleLaunchChildConversationAction } from "#/services/child-conversation-launch";
import {
  createConversationResultPoster,
  handleOnboardingControlAction,
} from "#/services/onboarding-control";
import { dispatchLiveModernizationCall } from "#/services/modernization-missed-calls";
import {
  handleSynthControlAction,
  replayMissedSynthCommands,
} from "#/services/synth-control";
import {
  handleTestControlAction,
  replayMissedTestCommands,
} from "#/services/test-control";
import {
  createBotResultPoster,
  handleBotControlAction,
  replayMissedBotCommands,
} from "#/services/bot-control";
import { dispatchAfterMissedCalls } from "#/services/studio-live-dispatch";
import { TOOL_UNAVAILABLE_CODE } from "#/utils/acp-error-codes";
import { createWorkspaceRunner } from "#/lib/modernization/replay-harness";
import { ConversationStateUpdateEventStats } from "#/types/agent-server/core/events/conversation-state-event";
import type {
  ConversationErrorEvent,
  ServerErrorEvent,
} from "#/types/agent-server/core/events/conversation-state-event";
import type {
  ActionEvent,
  ObservationEvent,
  BrowserNavigateAction,
  BrowserObservation,
} from "#/types/agent-server/core";
import { handleActionEventCacheInvalidation } from "#/utils/cache-utils";
import { buildWebSocketUrl } from "#/utils/websocket-url";
import {
  getReportedBrowserUrl,
  isBrowserObservationError,
} from "#/utils/browser-observation";
import type {
  AppConversation,
  SendMessageRequest,
} from "#/api/conversation-service/agent-server-conversation-service.types";
import EventService from "#/api/event-service/event-service.api";
import { getAgentServerClientOptions } from "#/api/agent-server-client-options";
import { useConversationStore } from "#/stores/conversation-store";
import { trackError } from "#/utils/error-handler";
import { findUnresolvedConversationError } from "#/utils/unresolved-conversation-error";
import {
  handleLlmErrorForRouting,
  recoverReopenedConversationError,
  noteConversationLlmSuccess,
} from "#/lib/model-routing/runtime";
import { maybeRecoverFromProviderRejection } from "#/lib/llm-recovery";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { displaySuccessToast } from "#/utils/custom-toast-handlers";
import i18n from "#/i18n";
import { I18nKey } from "#/i18n/declaration";
import { useReadConversationFile } from "#/hooks/mutation/use-read-conversation-file";
import useMetricsStore, { type MetricsState } from "#/stores/metrics-store";
import { useConversationHistory } from "#/hooks/query/use-conversation-history";
import { setConversationState } from "#/utils/conversation-local-storage";
import {
  recordModelSwitchMessage,
  seedModelSwitchesFromHistory,
} from "#/hooks/chat/record-model-switch-message";
import {
  invalidateConversationQueries,
  updateConversationLlmModelInCache,
} from "#/hooks/mutation/conversation-mutation-utils";
import { patchStoredConversationMetadata } from "#/api/conversation-metadata-store";

export type WebSocketConnectionState =
  | "CONNECTING"
  | "OPEN"
  | "CLOSED"
  | "CLOSING";

/**
 * Combines the main and planning-agent socket states into the single status
 * the chat pill (`getStatusCode`) renders. Exported as a pure function so the
 * merge rules are unit-testable without driving two separate WebSocket mocks.
 *
 * Regression: a mismatched pair that wasn't "both open", "both closed",
 * "either connecting" or "either closing" -- most commonly the main socket
 * OPEN and actively streaming events while the planning socket had closed
 * (its sub-conversation task finished, or it was never needed for a turn
 * that didn't delegate) -- used to fall through every branch to the CLOSED
 * default. That showed a stuck "Disconnected" pill for a turn that was
 * genuinely running to completion on the main channel the whole time. One
 * live channel is enough to not report full disconnection.
 */
export function mergeWebSocketConnectionStates(
  mainConnectionState: WebSocketConnectionState,
  planningConnectionState: WebSocketConnectionState,
  hasPlanningConnection: boolean,
): WebSocketConnectionState {
  if (!hasPlanningConnection) {
    return mainConnectionState;
  }

  if (
    mainConnectionState === "CONNECTING" ||
    planningConnectionState === "CONNECTING"
  ) {
    return "CONNECTING";
  }

  if (mainConnectionState === "OPEN" && planningConnectionState === "OPEN") {
    return "OPEN";
  }

  if (
    mainConnectionState === "CLOSED" &&
    planningConnectionState === "CLOSED"
  ) {
    return "CLOSED";
  }

  if (mainConnectionState === "OPEN" || planningConnectionState === "OPEN") {
    return "OPEN";
  }

  if (
    mainConnectionState === "CLOSING" ||
    planningConnectionState === "CLOSING"
  ) {
    return "CLOSING";
  }

  return "CLOSED";
}

interface SendMessageResult {
  queued: boolean; // true if message was queued for later delivery, false if sent immediately
}

interface ConversationWebSocketContextType {
  connectionState: WebSocketConnectionState;
  sendMessage: (message: SendMessageRequest) => Promise<SendMessageResult>;
  isLoadingHistory: boolean;
  reconnect: () => void;
}

const ConversationWebSocketContext = createContext<
  ConversationWebSocketContextType | undefined
>(undefined);

/**
 * Extract the text body of an echoed user `MessageEvent` for matching against
 * the optimistic pending-message queue. The server wraps the original
 * `args.content` string in one or more `TextContent` entries (alongside any
 * `ImageContent` entries for inline images), so concatenating the `text`
 * fields gives us back the exact prompt we sent.
 */
/** The loaded events of this conversation; none while the store holds another's. */
function studioHistory(conversationId: string) {
  const { events, loadedConversationId } = useEventStore.getState();
  return loadedConversationId === conversationId ? events : [];
}

function extractMessageEventText(
  event: import("#/types/agent-server/core/events/message-event").MessageEvent,
): string {
  return event.llm_message.content
    .filter(
      (part): part is { type: "text"; text: string } => part.type === "text",
    )
    .map((part) => part.text)
    .join("");
}

/** Loaded on demand: only a refused message needs it. */
async function blockingTools(
  conversationId: string,
  error?: unknown,
): Promise<string[]> {
  const { findToolsBlockingChat, isServerFailure } =
    await import("#/services/chat-tool-diagnosis");
  if (error !== undefined && !isServerFailure(error)) return [];
  return findToolsBlockingChat(conversationId).catch(() => []);
}

/** Banner naming the tools that keep a chat from taking messages. */
function showToolUnavailable(names: readonly string[]) {
  useErrorMessageStore.getState().setErrorMessage(
    i18n.t(I18nKey.ERROR$TOOL_UNAVAILABLE_DETAIL, {
      names: names.join(", "),
    }),
    "conversation",
    TOOL_UNAVAILABLE_CODE,
  );
}

/**
 * The agent-server answers a socket message it could not take with a
 * ServerErrorEvent, for example when a tool of the chat does not respond
 * after a restart. The message was not delivered: fail it now (Retry, text
 * back in reach) instead of leaving it on "Sending…", and when a tool is the
 * reason, say which and where to fix it instead of the tool library's bare
 * "Connection closed".
 *
 * @spec NB-022 — A broken tool never blocks a chat
 */
function explainRefusedMessage(
  conversationId: string,
  eventId: string | undefined,
  raisedErrorIdRef: React.MutableRefObject<string | null>,
) {
  useOptimisticUserMessageStore
    .getState()
    .failSendingMessages(
      conversationId,
      i18n.t(I18nKey.CHAT_INTERFACE$MESSAGE_REFUSED),
    );
  void blockingTools(conversationId).then((names) => {
    // A newer error (or a recovery) owns the banner now.
    if (names.length === 0 || raisedErrorIdRef.current !== (eventId ?? null))
      return;
    showToolUnavailable(names);
  });
}

export function ConversationWebSocketProvider({
  children,
  conversationId,
  conversationUrl,
  sessionApiKey,
  subConversations,
  subConversationIds,
}: {
  children: React.ReactNode;
  conversationId?: string;
  conversationUrl?: string | null;
  sessionApiKey?: string | null;
  subConversations?: AppConversation[];
  subConversationIds?: string[];
}) {
  // Separate connection state tracking for each WebSocket
  const [mainConnectionState, setMainConnectionState] =
    useState<WebSocketConnectionState>("CONNECTING");
  const [planningConnectionState, setPlanningConnectionState] =
    useState<WebSocketConnectionState>("CONNECTING");

  // Track if we've ever successfully connected for each connection
  // Don't show errors until after first successful connection
  const hasConnectedRefMain = React.useRef(false);
  const hasConnectedRefPlanning = React.useRef(false);

  const queryClient = useQueryClient();
  const addEvent = useEventStore((state) => state.addEvent);
  const addEvents = useEventStore((state) => state.addEvents);
  const clearEventsForConversation = useEventStore(
    (state) => state.clearEventsForConversation,
  );
  const { setErrorMessage, removeErrorMessage, clearConnectionError } =
    useErrorMessageStore();
  const consumeMatchingPendingMessage = useOptimisticUserMessageStore(
    (state) => state.consumeMatchingPendingMessage,
  );
  const { setExecutionStatus } = useConversationStateStore();
  const { appendInput, appendOutput, appendCommands } = useCommandStore();
  const resetBrowserStore = useBrowserStore((state) => state.reset);
  // The URL a BrowserNavigateAction *asked for*, keyed by the action's own
  // event id, held here until the matching BrowserObservation confirms the
  // browser actually got there. Committing the URL straight off the action
  // (the agent's stated intent) let the panel show a target URL the browser
  // never reached whenever the tool silently no-op'd — see the "Browser tab
  // falsely reports success" report. Keyed off `action_id` correlation
  // rather than assuming in-order 1:1 delivery.
  const pendingBrowserNavigationsRef = useRef<Map<string, string>>(new Map());

  // Shared by both the live WS handler and the REST-preload replay below, so
  // a BrowserNavigateAction/BrowserObservation pair is paired correctly no
  // matter which path first learns about it. This matters because the REST
  // history refetch (line ~356 below) can independently add an event to the
  // store — via `addEvents`, which only dedups and never runs these side
  // effects — before the *live* WS delivery of that same event arrives; when
  // it then does arrive, `handleMainMessage`'s duplicate-event guard skips
  // its side effects entirely (see the #1656 comment there), so without a
  // replay here the pending-navigation entry would silently never be
  // created and the observation that follows would have nothing to confirm.
  const recordBrowserNavigateAction = useCallback(
    (event: ActionEvent<BrowserNavigateAction>) => {
      pendingBrowserNavigationsRef.current.set(event.id, event.action.url);
    },
    [],
  );

  // Confirms (or drops) a pending navigation. Two things count as proof the
  // browser is really on a page:
  //
  // 1. A real screenshot on the observation that answers the navigate (not
  //    merely the absence of an error — see the commit that introduced this
  //    pairing for why a "successful" navigate with no screenshot must not
  //    be trusted).
  // 2. A `browser_get_state` / `browser_get_content` observation reporting
  //    the browser's *current* URL. The browser-use tool never attaches a
  //    screenshot unless the agent asks for one (`include_screenshot`), so
  //    on the production tool rule 1 alone never fires and the panel stayed
  //    on its empty state after a genuine navigation. These two tools
  //    describe what the browser is actually showing, not what the agent
  //    requested, so the URL they carry is committed as-is.
  const applyBrowserObservation = useCallback(
    (event: ObservationEvent<BrowserObservation>) => {
      const { screenshot_data: screenshotData } = event.observation;
      const failed = isBrowserObservationError(event.observation);
      const confirmed = Boolean(screenshotData) && !failed;
      const pendingUrl = pendingBrowserNavigationsRef.current.get(
        event.action_id,
      );
      if (pendingUrl !== undefined) {
        pendingBrowserNavigationsRef.current.delete(event.action_id);
        if (confirmed) {
          useBrowserStore.getState().setUrl(pendingUrl);
        }
      }
      const reportedUrl = getReportedBrowserUrl(event.observation);
      if (reportedUrl !== null) {
        // The browser's own report supersedes anything still pending: every
        // earlier navigate either landed here or didn't land at all.
        pendingBrowserNavigationsRef.current.clear();
        useBrowserStore.getState().setUrl(reportedUrl);
      }
      // The URL is committed first on purpose: `setUrl` drops the previous
      // page's screenshot when the URL changes, so a get_state report with
      // no screenshot leaves the panel on its "no screenshot" state instead
      // of showing the old page under the new address — and a screenshot
      // that did come with this observation is stored *after* that, so it
      // survives.
      if (confirmed) {
        const screenshotSrc = screenshotData!.startsWith("data:")
          ? screenshotData!
          : `data:image/png;base64,${screenshotData}`;
        useBrowserStore.getState().setScreenshotSrc(screenshotSrc);
      }
    },
    [],
  );

  // History loading state.
  // - Main conversation history is now loaded via REST (`useConversationHistory`),
  //   so its loading state mirrors the REST query state (see below).
  // - Planning sub-conversation history still streams over the WebSocket using
  //   `resend_mode='all'`, so we keep the count-based detection for it.
  const [isLoadingHistoryPlanning, setIsLoadingHistoryPlanning] =
    useState(true);
  const [expectedEventCountPlanning, setExpectedEventCountPlanning] = useState<
    number | null
  >(null);

  const { setPlanContent } = useConversationStore();

  // Hook for reading conversation file
  const { mutate: readConversationFile } = useReadConversationFile();

  // Track planning-agent received events (still WS-driven).
  const receivedEventCountRefPlanning = useRef(0);

  // Track the latest PlanningFileEditorObservation for Plan.md during history replay
  const latestPlanningFileEventRef = useRef<{
    path: string;
    conversationId: string;
  } | null>(null);

  const isPlanFilePath = (path: string | null): boolean =>
    path?.toUpperCase().endsWith("PLAN.MD") ?? false;

  const handleNonErrorEvent = useCallback(() => {
    // A normal event means connectivity recovered: clear a transient connection
    // error, but keep sticky conversation errors (e.g. a wrong API key).
    clearConnectionError();
  }, [clearConnectionError]);

  // Helper function to update metrics from stats event
  const updateMetricsFromStats = useCallback(
    (event: ConversationStateUpdateEventStats) => {
      const usageToMetrics = event.value.usage_to_metrics;
      if (!usageToMetrics) {
        return;
      }

      // usage_to_metrics is keyed by arbitrary LLM usage ids ("default",
      // "condenser", "profile:<name>:<uuid>", …) — combine across all of
      // them, mirroring getCombinedMetrics on the REST path.
      const combined = Object.values(usageToMetrics).reduce<{
        cost: number;
        maxBudgetPerTask: number | null;
        usage: MetricsState["usage"];
      }>(
        (acc, metrics) => {
          acc.cost += metrics.accumulated_cost;
          if (
            acc.maxBudgetPerTask === null &&
            metrics.max_budget_per_task !== null
          ) {
            acc.maxBudgetPerTask = metrics.max_budget_per_task;
          }
          const tokenUsage = metrics.accumulated_token_usage;
          if (tokenUsage) {
            acc.usage = {
              prompt_tokens:
                (acc.usage?.prompt_tokens ?? 0) + tokenUsage.prompt_tokens,
              completion_tokens:
                (acc.usage?.completion_tokens ?? 0) +
                tokenUsage.completion_tokens,
              cache_read_tokens:
                (acc.usage?.cache_read_tokens ?? 0) +
                tokenUsage.cache_read_tokens,
              cache_write_tokens:
                (acc.usage?.cache_write_tokens ?? 0) +
                tokenUsage.cache_write_tokens,
              context_window: Math.max(
                acc.usage?.context_window ?? 0,
                tokenUsage.context_window,
              ),
              per_turn_token: Math.max(
                acc.usage?.per_turn_token ?? 0,
                tokenUsage.per_turn_token,
              ),
            };
          }
          return acc;
        },
        { cost: 0, maxBudgetPerTask: null, usage: null },
      );

      useMetricsStore.getState().setMetrics({
        cost: combined.cost,
        max_budget_per_task: combined.maxBudgetPerTask,
        usage: combined.usage,
      });
    },
    [],
  );

  // Initial REST history load: fetch the most recent events and seed the
  // store. Older events are paginated in via `useLoadOlderEvents` when the
  // user scrolls to the top of the chat. The WebSocket connection waits for
  // this query so it can subscribe with `resend_mode='since'` and avoid
  // re-streaming everything REST already returned.
  const {
    data: preloadedHistory,
    isPending: isPreloadingHistory,
    isFetching: isFetchingHistory,
    isError: isPreloadHistoryError,
  } = useConversationHistory(conversationId);

  // Skeleton only on the genuine first load (no cached data yet). On return the
  // cached page is present, so `isPending` is false and we render the
  // last-known discussion immediately while the tail refetch runs in the
  // background — see the socket gate below, which waits on `isFetching`.
  const isLoadingHistoryMain = !!conversationId && isPreloadingHistory;

  // Clear the (global, not conversation-scoped) event store when the active
  // conversation changes, BEFORE the preloaded-history effect below re-seeds
  // it. This MUST live here rather than in the route component: a parent's
  // passive effect runs *after* this child's layout effects, so clearing from
  // the route would wipe the freshly seeded history. On a conversation switch
  // the history page is already cached, so `preloadedHistory` is available
  // synchronously — without ordering the clear first, the user's already-echoed
  // message gets seeded then immediately wiped, leaving only the `since`
  // WebSocket resend (the agent's reply). Re-entering the same conversation is
  // a no-op, so the store survives navigating away to Settings and back.
  useLayoutEffect(() => {
    const nextId = conversationId ?? null;
    if (useEventStore.getState().loadedConversationId === nextId) {
      return;
    }
    // Single atomic action: clears the previous conversation's events and
    // records the new loaded id in one `set`, so no subscriber can observe a
    // half-applied state (events gone but the old id still reported).
    clearEventsForConversation(nextId);
    resetBrowserStore();
    pendingBrowserNavigationsRef.current.clear();
    // The terminal is conversation-scoped too, and it is re-seeded from the
    // preloaded history right below — so its clear has the same ordering
    // constraint as the event store's and must run here, not in the route.
    useCommandStore.getState().clearTerminal();
    // The metrics store is conversation-scoped state too: without a reset the
    // previous conversation's usage/cost keeps rendering in the new
    // conversation's meter until fresh WS stats arrive — and a brand-new
    // conversation sends none, so the stale figure stuck indefinitely.
    useMetricsStore.getState().resetMetrics();
    // execution_status must clear in this same layout effect, not the route's
    // passive effect: React runs all layout effects for a commit before any
    // passive effect, so a passive-effect reset would let one frame paint with
    // command-store/browser-store already cleared for the new conversation but
    // execution_status still holding the previous conversation's value.
    useConversationStateStore.getState().reset();
  }, [conversationId, clearEventsForConversation, resetBrowserStore]);

  // Opening a conversation starts without a banner. Cleared here, not in the
  // route: the route's passive effect would run after the history effect
  // below and wipe the error that effect restores.
  const raisedErrorIdRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    raisedErrorIdRef.current = null;
    removeErrorMessage();
  }, [conversationId, removeErrorMessage]);

  useLayoutEffect(() => {
    if (!preloadedHistory || preloadedHistory.events.length === 0) {
      return;
    }
    // Events not yet in the store. `addEvents` dedups by id, so this is the
    // set it actually adds; capture it before the call because side-effects
    // (the terminal feed below) must not repeat for events we already had —
    // the page is refetched every time the user returns to the conversation.
    const knownEventIds = useEventStore.getState().eventIds;
    const freshEvents = preloadedHistory.events.filter(
      (event) => !knownEventIds.has(event.id ?? ""),
    );
    addEvents(preloadedHistory.events);

    // A run that stopped on an error says why only in that event, and after a
    // reload it arrives here instead of over the WebSocket: without this the
    // chat just showed "Error" with no reason. Raised once, so a dismissed
    // banner stays dismissed when the page is refetched.
    const stoppedOn = findUnresolvedConversationError(
      useEventStore.getState().events.filter(isAgentServerEvent),
    );
    if (stoppedOn && raisedErrorIdRef.current !== stoppedOn.id) {
      raisedErrorIdRef.current = stoppedOn.id ?? null;
      setErrorMessage(stoppedOn.detail, "conversation", stoppedOn.code);
      // Auto mode: the failover the live handler does for this error never
      // ran if no tab was open when it happened.
      if (conversationId) {
        void recoverReopenedConversationError({
          conversationId,
          error: stoppedOn,
          queryClient,
        }).then((outcome) => {
          if (!outcome?.recovered || !outcome.decision?.profileName) return;
          removeErrorMessage();
          displaySuccessToast(
            i18n.t(I18nKey.MODEL_ROUTING$FALLBACK_SWITCHED, {
              name: outcome.decision.profileName,
            }),
          );
        });
      }
    }

    // The WebSocket subscribes with `since` after this page, so historical
    // bash actions/observations only ever reach the terminal through here.
    // Without this seed the terminal tab is empty after every reload.
    appendCommands(
      freshEvents
        .map(commandFromEvent)
        .filter((command): command is NonNullable<typeof command> =>
          Boolean(command),
        ),
    );

    // Same reasoning as the terminal seed above, for the Browser panel: a
    // BrowserNavigateAction/BrowserObservation pair that reaches the client
    // through this REST page rather than the live WS handler never runs
    // `handleMainMessage`'s side effects (the dup-event guard there assumes
    // anything already in the store was already handled live), so replay
    // them here in order to pair navigations and commit the confirmed
    // screenshot/URL — otherwise the address bar can stay on the
    // placeholder forever even though the browser genuinely navigated.
    for (const event of freshEvents) {
      if (isBrowserNavigateActionEvent(event)) {
        recordBrowserNavigateAction(event);
      } else if (isBrowserObservationEvent(event)) {
        applyBrowserObservation(event);
      }
    }

    // The first user message of a cloud start-task conversation is persisted
    // server-side and reaches us via this REST preload, not over the WebSocket
    // (which subscribes with resend_mode='since' after the latest preloaded
    // timestamp). Consume any matching optimistic "Sending…" bubble here too —
    // mirroring the WS handler — so it doesn't linger as a duplicate of the echo.
    if (conversationId) {
      // Rebuild inline "Switched to" messages from the REST-preloaded history.
      // The live store writers (WS handler / user action) never see preloaded
      // events, so without this past model switches wouldn't render on reload.
      // Read the post-`addEvents` `uiEvents` (actions replaced by observations,
      // Think/Finish observations dropped) — not the raw history — so anchors
      // match the ids the renderer actually mounts.
      seedModelSwitchesFromHistory(
        conversationId,
        useEventStore.getState().uiEvents,
      );

      for (const event of preloadedHistory.events) {
        if (isUserMessageEvent(event)) {
          consumeMatchingPendingMessage(
            conversationId,
            extractMessageEventText(event),
            { exactOnly: true },
          );
        }
      }
    }
  }, [
    preloadedHistory,
    addEvents,
    setErrorMessage,
    removeErrorMessage,
    queryClient,
    appendCommands,
    conversationId,
    consumeMatchingPendingMessage,
    recordBrowserNavigateAction,
    applyBrowserObservation,
  ]);

  /**
   * Timestamp of the latest event we already have from REST. Used as
   * `after_timestamp` when opening the WebSocket so the server only resends
   * events strictly after this point. `null` until the REST query settles
   * (we hold the WS connection open until then to avoid an `all` resend).
   */
  const initialAfterTimestamp = useMemo<string | null>(() => {
    // Wait for the history query to settle — including the refetch fired when
    // returning to a conversation — so we anchor `since` to the freshest event
    // we have rather than a stale cached tail.
    if (isFetchingHistory) return null;
    const events = preloadedHistory?.events ?? [];
    const latest = events[events.length - 1];
    if (!latest || !("timestamp" in latest) || !latest.timestamp) return null;
    return latest.timestamp;
  }, [preloadedHistory, isFetchingHistory]);

  // Build WebSocket URL from props.
  //
  // We deliberately wait for the history fetch to settle before opening the
  // socket so the WS subscription can use `resend_mode='since'` with a
  // meaningful `after_timestamp`. This gate is on `isFetching`, not just the
  // first-load `isPending`, so the refetch fired when returning to a
  // conversation also completes first: the socket bakes `after_timestamp` into
  // its URL at connect time and will NOT re-subscribe when the value changes
  // later (see use-websocket — options live in a ref, reconnect keys on the URL
  // only). Connecting mid-fetch would therefore pin `since` to the stale cached
  // tail and replay the entire backlog over the socket. Without any gate the WS
  // would instead fall back to `resend_mode='all'`. If the REST query errored we
  // fall through and connect with `resend_mode='all'` so the user still sees
  // live events.
  const wsUrl = useMemo(() => {
    if (!conversationId || !conversationUrl) {
      return null;
    }
    if (isFetchingHistory && !isPreloadHistoryError) {
      return null;
    }
    return buildWebSocketUrl(conversationId, conversationUrl);
  }, [
    conversationId,
    conversationUrl,
    isFetchingHistory,
    isPreloadHistoryError,
  ]);

  const planningAgentWsUrl = useMemo(() => {
    if (!subConversations?.length) {
      return null;
    }

    // Currently, there is only one sub-conversation and it uses the planning agent.
    const planningAgentConversation = subConversations[0];

    if (
      !planningAgentConversation?.id ||
      !planningAgentConversation.conversation_url
    ) {
      return null;
    }

    return buildWebSocketUrl(
      planningAgentConversation.id,
      planningAgentConversation.conversation_url,
    );
  }, [subConversations]);

  // Merged connection state - reflects combined status of both connections
  const connectionState = useMemo<WebSocketConnectionState>(
    () =>
      mergeWebSocketConnectionStates(
        mainConnectionState,
        planningConnectionState,
        !!planningAgentWsUrl,
      ),
    [mainConnectionState, planningConnectionState, planningAgentWsUrl],
  );

  useEffect(() => {
    if (
      expectedEventCountPlanning !== null &&
      receivedEventCountRefPlanning.current >= expectedEventCountPlanning &&
      isLoadingHistoryPlanning
    ) {
      setIsLoadingHistoryPlanning(false);
    }
  }, [
    expectedEventCountPlanning,
    isLoadingHistoryPlanning,
    receivedEventCountRefPlanning,
  ]);

  // Call API once after history loading completes if we tracked any PlanningFileEditorObservation events
  useEffect(() => {
    if (!isLoadingHistoryPlanning && latestPlanningFileEventRef.current) {
      const { path, conversationId: currentPlanningConversationId } =
        latestPlanningFileEventRef.current;

      readConversationFile(
        {
          conversationId: currentPlanningConversationId,
          filePath: path,
        },
        {
          onSuccess: (fileContent) => {
            setPlanContent(fileContent);
          },
          onError: (error) => {
            console.warn("Failed to read conversation file:", error);
          },
        },
      );

      // Clear the ref after calling the API
      latestPlanningFileEventRef.current = null;
    }
  }, [isLoadingHistoryPlanning, readConversationFile, setPlanContent]);

  useEffect(() => {
    hasConnectedRefMain.current = false;
    setIsLoadingHistoryPlanning(!!subConversationIds?.length);
    setExpectedEventCountPlanning(null);
    receivedEventCountRefPlanning.current = 0;
    // Reset the tracked event ref when sub-conversations change
    latestPlanningFileEventRef.current = null;
  }, [subConversationIds]);

  // Reset hasConnected flags when the conversation changes.
  useEffect(() => {
    hasConnectedRefMain.current = false;
    hasConnectedRefPlanning.current = false;
    // Reset the tracked event ref when conversation changes
    latestPlanningFileEventRef.current = null;
  }, [conversationId]);

  // Merged loading history state - true if either connection is still loading
  const isLoadingHistory = useMemo(
    () => isLoadingHistoryMain || isLoadingHistoryPlanning,
    [isLoadingHistoryMain, isLoadingHistoryPlanning],
  );

  // Separate message handlers for each connection
  const handleMainMessage = useCallback(
    (messageEvent: MessageEvent) => {
      try {
        const event = JSON.parse(messageEvent.data);

        // History loading for the main conversation is REST-driven now;
        // every WS message is a new event we add to the store.

        // Use type guard to validate v1 event structure
        if (isAgentServerEvent(event)) {
          // A reconnect replays the backlog from a stale anchor. The store
          // dedups by id, but the side-effects below aren't idempotent, so skip
          // them for replayed events (#1656).
          const isDuplicateEvent = useEventStore
            .getState()
            .eventIds.has(event.id ?? "");
          const switchLLMObservation = isSwitchLLMObservationEvent(event)
            ? event
            : null;
          addEvent(event);
          if (isDuplicateEvent) {
            return;
          }

          // Handle displayable error events - show error banner
          // AgentErrorEvent errors are displayed inline in the chat, not as banners
          if (isDisplayableErrorEvent(event)) {
            const errorEvent = event as
              | ConversationErrorEvent
              | ServerErrorEvent;
            trackError({
              message: errorEvent.detail,
              source: "conversation",
              metadata: {
                eventId: errorEvent.id,
                errorCode: errorEvent.code,
              },
            });
            raisedErrorIdRef.current = errorEvent.id ?? null;
            setErrorMessage(errorEvent.detail, "conversation", errorEvent.code);
            if (conversationId && isServerErrorEvent(event)) {
              explainRefusedMessage(conversationId, event.id, raisedErrorIdRef);
            }
            if (conversationId) {
              // Model routing: every LLM error feeds the profile's health
              // circuit; in Auto mode it also fails over to a healthy profile
              // and resumes the run, which clears the banner.
              handleLlmErrorForRouting({
                conversationId,
                eventId: errorEvent.id,
                code: errorEvent.code,
                detail: errorEvent.detail,
                queryClient,
              }).then((outcome) => {
                if (outcome?.recovered && outcome.decision?.profileName) {
                  removeErrorMessage();
                  displaySuccessToast(
                    i18n.t(I18nKey.MODEL_ROUTING$FALLBACK_SWITCHED, {
                      name: outcome.decision.profileName,
                    }),
                  );
                  return;
                }
                // Gemini's transient INVALID_ARGUMENT: one more user
                // message and the run continues (see llm-recovery.ts).
                void maybeRecoverFromProviderRejection({
                  conversationId,
                  eventId:
                    errorEvent.id ??
                    `${conversationId}:${errorEvent.timestamp ?? ""}`,
                  detail: errorEvent.detail,
                  timestamp: errorEvent.timestamp,
                  send: (text) =>
                    AgentServerConversationService.sendMessage(conversationId, {
                      role: "user",
                      content: [{ type: "text", text }],
                    }),
                }).then((recovered) => {
                  if (recovered) removeErrorMessage();
                });
              });
            }
          } else {
            handleNonErrorEvent();
          }

          // LLM errors render inline in the chat (see ErrorEventMessage); track
          // them for analytics but keep them out of the banner above the chat box.
          if (isAgentErrorEvent(event)) {
            trackError({
              message: event.error,
              source: "agent",
              metadata: {
                eventId: event.id,
                toolName: event.tool_name,
                toolCallId: event.tool_call_id,
              },
            });
          }

          // Clear optimistic user message when a user message is confirmed.
          // We match by the echoed text content (with FIFO fallback inside the
          // store), so an echo for "second" pops "second" — not whichever
          // pending entry happens to be oldest — protecting against any
          // out-of-order delivery between conversations or sub-agents.
          if (isUserMessageEvent(event)) {
            if (conversationId) {
              consumeMatchingPendingMessage(
                conversationId,
                extractMessageEventText(event),
              );
              // Clear draft from localStorage - message was successfully delivered
              setConversationState(conversationId, { draftMessage: null });
            }
          }

          // Handle cache invalidation for ActionEvent. Only invalidate under
          // the real conversation id -- a placeholder fallback here would
          // silently invalidate a cache key nothing reads, leaving the real
          // conversation's file/diff caches stale.
          if (isActionEvent(event) && conversationId) {
            handleActionEventCacheInvalidation(
              event,
              conversationId,
              queryClient,
            );
          }

          // Handle conversation state updates
          // TODO: Tests
          if (isConversationStateUpdateEvent(event)) {
            if (isFullStateConversationStateUpdateEvent(event)) {
              setExecutionStatus(event.value.execution_status);
            }
            if (isAgentStatusConversationStateUpdateEvent(event)) {
              setExecutionStatus(event.value);
              // The agent works again: "it stopped" is no longer true.
              if (event.value === ExecutionStatus.RUNNING) removeErrorMessage();
            }
            if (isStatsConversationStateUpdateEvent(event)) {
              updateMetricsFromStats(event);
              if (conversationId) noteConversationLlmSuccess(conversationId);
            }
            // Mirror goal status into the store. Intentionally duplicated across
            // the main and planning WebSocket handlers (like the execution_status
            // and stats branches above), not a merge artifact.
            if (isGoalConversationStateUpdateEvent(event) && conversationId) {
              useGoalStore.getState().setStatus(conversationId, event.value);
            }
          }

          // Handle ExecuteBashAction events - add command as input to terminal
          if (isExecuteBashActionEvent(event)) {
            appendInput(event.action.command);
          }

          // Handle ExecuteBashObservation events - add output to terminal
          if (isExecuteBashObservationEvent(event)) {
            // Extract text content from the observation content array
            const textContent = event.observation.content
              .filter((c) => c.type === "text")
              .map((c) => c.text)
              .join("\n");
            appendOutput(textContent);
          }

          // Handle BrowserObservation events - update browser store with
          // screenshot, and commit any navigation this observation confirms.
          // A navigate is confirmed by a real screenshot, or by a later
          // get_state / get_content observation reporting the browser's
          // current URL — never by the navigate's own "no error" reply,
          // since the tool can report a navigate as successful while the
          // browser silently never moved (see applyBrowserObservation).
          if (isBrowserObservationEvent(event)) {
            applyBrowserObservation(event);
          }

          // Handle BrowserNavigateAction events - hold the requested URL
          // until the paired BrowserObservation confirms it (see above)
          // rather than showing it immediately, since the action only
          // records what the agent asked for, not what actually happened.
          if (isBrowserNavigateActionEvent(event)) {
            recordBrowserNavigateAction(event);
          }

          if (
            conversationId &&
            switchLLMObservation &&
            !switchLLMObservation.observation.is_error
          ) {
            recordModelSwitchMessage(
              conversationId,
              switchLLMObservation.observation.profile_name,
            );

            // Mirror the user-driven `/model` path: persist the profile so the
            // chat-header switcher shows the right name after a reload, even
            // when several profiles share a model (#1082).
            patchStoredConversationMetadata(conversationId, {
              active_profile: switchLLMObservation.observation.profile_name,
            });

            if (switchLLMObservation.observation.active_model) {
              updateConversationLlmModelInCache(
                queryClient,
                conversationId,
                switchLLMObservation.observation.active_model,
              );
            }

            invalidateConversationQueries(queryClient, conversationId);
          }

          // Handle canvas_ui ActionEvents from both the legacy Python tool and
          // the client-defined JSON tool. The server acknowledges immediately;
          // the actual UI change happens here on the client.
          if (isCanvasUIActionEvent(event)) {
            handleCanvasUIAction(event.action, conversationId ?? null);
          }

          // Onboarding agent driving the setup workbench. Everything renders
          // beside the conversation; nothing navigates. Probes and credential
          // requests post a redacted receipt back as a follow-up message. No
          // credential is ever carried by this action -- the tool schema has
          // no field one could occupy.
          if (conversationId && isOnboardingControlActionEvent(event)) {
            void handleOnboardingControlAction(event.action, {
              postResult: createConversationResultPoster(conversationId),
              conversationId,
            });
          }

          // Neo ME: the modernization agent driving the studio workbench
          // (discovery, choice cards, plan, live progress, checkpoints).
          if (conversationId && isModernizationControlActionEvent(event)) {
            const { events: history, loadedConversationId } =
              useEventStore.getState();
            void dispatchLiveModernizationCall(
              event,
              loadedConversationId === conversationId ? history : [],
              {
                postResult: createConversationResultPoster(conversationId),
                conversationId,
                runInWorkspace: createWorkspaceRunner(
                  conversationId,
                  conversationUrl,
                  sessionApiKey,
                ),
              },
            );
          }

          // Neo Synth: the synthetic-data agent driving its studio (schema
          // import, model, rules, scenarios; generation runs in the browser).
          if (conversationId && isSynthControlActionEvent(event)) {
            const synthContext = {
              postResult: createConversationResultPoster(conversationId),
              conversationId,
              runInWorkspace: createWorkspaceRunner(
                conversationId,
                conversationUrl,
                sessionApiKey,
              ),
            };
            void dispatchAfterMissedCalls(
              event,
              studioHistory(conversationId),
              (earlier) => replayMissedSynthCommands(earlier, synthContext),
              () =>
                handleSynthControlAction(event.action, {
                  ...synthContext,
                  actionId: String(event.id),
                  actionAt: event.timestamp,
                }),
            );
          }

          // Neo Test: the testing agent driving its studio (stack, plan,
          // gates; the studio runs the harness and parses the results).
          if (conversationId && isTestControlActionEvent(event)) {
            const testContext = {
              postResult: createConversationResultPoster(conversationId),
              conversationId,
              runInWorkspace: createWorkspaceRunner(
                conversationId,
                conversationUrl,
                sessionApiKey,
              ),
              runtime: {
                conversationUrl: conversationUrl ?? null,
                sessionApiKey: sessionApiKey ?? null,
                workingDir: null,
              },
            };
            void dispatchAfterMissedCalls(
              event,
              studioHistory(conversationId),
              (earlier) => replayMissedTestCommands(earlier, testContext),
              () =>
                handleTestControlAction(event.action, {
                  ...testContext,
                  actionId: String(event.id),
                  actionAt: event.timestamp,
                }),
            );
          }

          // Neo Bots: a bot operating the rest of the product (module
          // actions, teammates, decisions, missions). Permissions, autonomy
          // and budget are enforced by the dispatcher, not by the prompt.
          if (conversationId && isBotControlActionEvent(event)) {
            const botContext = {
              postResult: createBotResultPoster(conversationId),
              conversationId,
            };
            void dispatchAfterMissedCalls(
              event,
              studioHistory(conversationId),
              (earlier) => replayMissedBotCommands(earlier, botContext),
              () =>
                handleBotControlAction(event.action, {
                  ...botContext,
                  actionId: String(event.id),
                  actionAt: event.timestamp,
                }),
            );
          }

          // Same client-tool pattern, but the work is a network call: launch
          // the requested child conversation and post the outcome back so the
          // agent learns the id the server-side acknowledgement can't carry.
          if (conversationId && isLaunchChildConversationActionEvent(event)) {
            void handleLaunchChildConversationAction(
              event.action,
              conversationId,
              event.tool_call_id,
            );
          }
        }
      } catch (error) {
        console.warn("Failed to parse WebSocket message as JSON:", error);
      }
    },
    [
      addEvent,
      setErrorMessage,
      removeErrorMessage,
      consumeMatchingPendingMessage,
      queryClient,
      conversationId,
      setExecutionStatus,
      appendInput,
      appendOutput,
      updateMetricsFromStats,
      handleNonErrorEvent,
      recordBrowserNavigateAction,
      applyBrowserObservation,
    ],
  );

  const handlePlanningMessage = useCallback(
    (messageEvent: MessageEvent) => {
      try {
        const event = JSON.parse(messageEvent.data);

        // Track received events for history loading (count ALL events from WebSocket)
        // Always count when loading, even if we don't have the expected count yet
        if (isLoadingHistoryPlanning) {
          receivedEventCountRefPlanning.current += 1;

          if (
            expectedEventCountPlanning !== null &&
            receivedEventCountRefPlanning.current >= expectedEventCountPlanning
          ) {
            setIsLoadingHistoryPlanning(false);
          }
        }

        // Use type guard to validate v1 event structure
        if (isAgentServerEvent(event)) {
          // Skip non-idempotent side-effects for replayed events, as in the
          // main handler (#1656).
          const isDuplicateEvent = useEventStore
            .getState()
            .eventIds.has(event.id ?? "");
          // Mark this event as coming from the planning agent
          const eventWithPlanningFlag = {
            ...event,
            isFromPlanningAgent: true,
          };
          addEvent(eventWithPlanningFlag);
          if (isDuplicateEvent) {
            return;
          }

          // Handle displayable error events - show error banner
          // AgentErrorEvent errors are displayed inline in the chat, not as banners
          if (isDisplayableErrorEvent(event)) {
            const errorEvent = event as
              | ConversationErrorEvent
              | ServerErrorEvent;
            trackError({
              message: errorEvent.detail,
              source: "planning_conversation",
              metadata: {
                eventId: errorEvent.id,
                errorCode: errorEvent.code,
              },
            });
            setErrorMessage(errorEvent.detail, "conversation", errorEvent.code);
          } else {
            handleNonErrorEvent();
          }

          // LLM errors render inline in the chat (see ErrorEventMessage); track
          // them for analytics but keep them out of the banner above the chat box.
          if (isAgentErrorEvent(event)) {
            trackError({
              message: event.error,
              source: "planning_agent",
              metadata: {
                eventId: event.id,
                toolName: event.tool_name,
                toolCallId: event.tool_call_id,
              },
            });
          }

          // Clear optimistic user message when a user message is confirmed.
          // Always scope to the main `conversationId` (where the user types)
          // and match on the echoed content so the planning sub-agent's own
          // events can never consume a main-conversation pending entry.
          if (isUserMessageEvent(event)) {
            if (conversationId) {
              consumeMatchingPendingMessage(
                conversationId,
                extractMessageEventText(event),
              );
              setConversationState(conversationId, { draftMessage: null });
            }
          }

          // Handle cache invalidation for ActionEvent. Only invalidate under
          // the real sub-conversation id -- a placeholder fallback here would
          // silently invalidate a cache key nothing reads, leaving the real
          // conversation's file/diff caches stale.
          const planningAgentConversation = subConversations?.[0];
          if (isActionEvent(event) && planningAgentConversation?.id) {
            handleActionEventCacheInvalidation(
              event,
              planningAgentConversation.id,
              queryClient,
            );
          }

          // Handle conversation state updates
          // TODO: Tests
          if (isConversationStateUpdateEvent(event)) {
            if (isFullStateConversationStateUpdateEvent(event)) {
              setExecutionStatus(event.value.execution_status);
            }
            if (isAgentStatusConversationStateUpdateEvent(event)) {
              setExecutionStatus(event.value);
              // The agent works again: "it stopped" is no longer true.
              if (event.value === ExecutionStatus.RUNNING) removeErrorMessage();
            }
            if (isStatsConversationStateUpdateEvent(event)) {
              updateMetricsFromStats(event);
            }
            // Mirror goal status into the store. Intentionally duplicated across
            // the main and planning WebSocket handlers (like the execution_status
            // and stats branches above), not a merge artifact.
            if (isGoalConversationStateUpdateEvent(event) && conversationId) {
              useGoalStore.getState().setStatus(conversationId, event.value);
            }
          }

          // Deliberately NOT mirroring ExecuteBashAction/ExecuteBashObservation
          // into the Terminal tab here (unlike the main handler): the Terminal
          // is scoped to the conversation the user is looking at, and this
          // handler serves the separate planning sub-conversation's socket.
          // The planning agent's own bash activity is already visible inline
          // in chat via its `isFromPlanningAgent`-tagged action/observation
          // events; writing it into the shared, non-conversation-scoped
          // `useCommandStore` too would silently mix a background agent's
          // commands into what looks like the main conversation's terminal.

          // Handle PlanningFileEditorObservation - only update plan for Plan.md
          if (isPlanningFileEditorObservationEvent(event)) {
            const { path } = event.observation;
            if (isPlanFilePath(path)) {
              const planningAgentConversation = subConversations?.[0];
              const planningConversationId = planningAgentConversation?.id;

              if (planningConversationId && path) {
                if (isLoadingHistoryPlanning) {
                  latestPlanningFileEventRef.current = {
                    path,
                    conversationId: planningConversationId,
                  };
                } else {
                  readConversationFile(
                    {
                      conversationId: planningConversationId,
                      filePath: path,
                    },
                    {
                      onSuccess: (fileContent) => {
                        setPlanContent(fileContent);
                      },
                      onError: (error) => {
                        console.warn(
                          "Failed to read conversation file:",
                          error,
                        );
                      },
                    },
                  );
                }
              }
            }
          }
        }
      } catch (error) {
        console.warn("Failed to parse WebSocket message as JSON:", error);
      }
    },
    [
      addEvent,
      isLoadingHistoryPlanning,
      expectedEventCountPlanning,
      setErrorMessage,
      removeErrorMessage,
      consumeMatchingPendingMessage,
      queryClient,
      subConversations,
      conversationId,
      setExecutionStatus,
      readConversationFile,
      setPlanContent,
      updateMetricsFromStats,
      handleNonErrorEvent,
    ],
  );

  // Separate WebSocket options for main connection
  const mainWebsocketOptions: WebSocketHookOptions = useMemo(() => {
    // History was already loaded over REST (`useConversationHistory`).
    // Subscribe with `resend_mode='since'` so the server only resends events
    // strictly after the latest one we already have. If REST returned no
    // events at all (brand-new conversation), fall back to `'all'` so any
    // events that may have been written between the REST call and the WS
    // handshake still show up. Dedup in the event store handles overlap.
    const queryParams: Record<string, string | boolean> = initialAfterTimestamp
      ? { resend_mode: "since", after_timestamp: initialAfterTimestamp }
      : { resend_mode: "all" };

    return {
      queryParams,
      sessionApiKey,
      reconnect: { enabled: true },
      onOpen: () => {
        setMainConnectionState("OPEN");
        hasConnectedRefMain.current = true; // Mark that we've successfully connected
        clearConnectionError(); // Clear a previous connection error; keep sticky conversation errors
      },
      onClose: () => {
        setMainConnectionState("CLOSED");
      },
      onError: () => {
        setMainConnectionState("CLOSED");
        // Only show error message if we've previously connected successfully
        if (hasConnectedRefMain.current) {
          setErrorMessage(SERVER_CONNECTION_ERROR_MESSAGE, "connection");
        }
      },
      onMessage: handleMainMessage,
    };
  }, [
    handleMainMessage,
    setErrorMessage,
    clearConnectionError,
    sessionApiKey,
    initialAfterTimestamp,
  ]);

  // Separate WebSocket options for planning agent connection
  const planningWebsocketOptions: WebSocketHookOptions = useMemo(() => {
    const queryParams: Record<string, string | boolean> = {
      resend_all: true,
    };

    const planningAgentConversation = subConversations?.[0];
    const planningApiKey =
      planningAgentConversation?.session_api_key ?? sessionApiKey;

    return {
      queryParams,
      sessionApiKey: planningApiKey,
      reconnect: { enabled: true },
      onOpen: async () => {
        setPlanningConnectionState("OPEN");
        hasConnectedRefPlanning.current = true; // Mark that we've successfully connected
        clearConnectionError(); // Clear a previous connection error; keep sticky conversation errors

        // Fetch expected event count for history loading detection
        if (
          planningAgentConversation?.id &&
          planningAgentConversation.conversation_url
        ) {
          try {
            const count = await EventService.getEventCount(
              planningAgentConversation.id,
              planningAgentConversation.conversation_url,
              planningAgentConversation.session_api_key,
            );
            setExpectedEventCountPlanning(count);

            // If no events expected, mark as loaded immediately
            if (count === 0) {
              setIsLoadingHistoryPlanning(false);
            }
          } catch (error) {
            // Fall back to marking as loaded to avoid infinite loading state
            setIsLoadingHistoryPlanning(false);
          }
        }
      },
      onClose: () => {
        setPlanningConnectionState("CLOSED");
      },
      onError: () => {
        setPlanningConnectionState("CLOSED");
        // Only show error message if we've previously connected successfully
        if (hasConnectedRefPlanning.current) {
          setErrorMessage(SERVER_CONNECTION_ERROR_MESSAGE, "connection");
        }
      },
      onMessage: handlePlanningMessage,
    };
  }, [
    handlePlanningMessage,
    setErrorMessage,
    clearConnectionError,
    sessionApiKey,
    subConversations,
  ]);

  // Only attempt WebSocket connection when we have a valid URL
  // This prevents connection attempts during task polling phase
  const websocketUrl = wsUrl;
  const { socket: mainSocket, reconnect: reconnectMain } = useWebSocket(
    websocketUrl || "",
    mainWebsocketOptions,
  );

  const { socket: planningAgentSocket, reconnect: reconnectPlanning } =
    useWebSocket(planningAgentWsUrl || "", planningWebsocketOptions);

  const reconnect = useCallback(() => {
    removeErrorMessage();
    const currentMode = useConversationStore.getState().conversationMode;
    if (currentMode === "plan" && planningAgentWsUrl) {
      reconnectPlanning();
      return;
    }
    reconnectMain();
  }, [
    planningAgentWsUrl,
    reconnectMain,
    reconnectPlanning,
    removeErrorMessage,
  ]);

  // V1 send message function via WebSocket
  // Falls back to REST API queue when WebSocket is not connected
  const sendMessage = useCallback(
    async (message: SendMessageRequest): Promise<SendMessageResult> => {
      const currentMode = useConversationStore.getState().conversationMode;
      const currentSocket =
        currentMode === "plan" ? planningAgentSocket : mainSocket;

      // @spec NB-022 — A broken tool never blocks a chat
      // The server drops a socket message without a word when a tool keeps the
      // chat from starting. A request says so, and gets the tool set aside.
      if (conversationId && findBotForConversation(conversationId)) {
        try {
          await AgentServerConversationService.sendMessage(conversationId, {
            role: "user",
            content: message.content,
          });
          return { queued: false };
        } catch (error) {
          setErrorMessage(
            error instanceof Error ? error.message : "Failed to send message",
          );
          throw error;
        }
      }

      if (currentSocket?.readyState !== WebSocket.OPEN) {
        // WebSocket not connected - queue message via REST API
        // Message will be delivered automatically when conversation becomes ready
        if (!conversationId) {
          const error = new Error("No conversation ID available");
          setErrorMessage(error.message);
          throw error;
        }

        try {
          await new ConversationClient(getAgentServerClientOptions()).sendEvent(
            conversationId,
            {
              role: "user",
              content: message.content,
            },
            { run: true },
          );
          // Message queued successfully - it will be delivered when ready
          // Return queued: true so caller knows not to show optimistic UI
          return { queued: true };
        } catch (error) {
          const errorMessage =
            error instanceof Error
              ? error.message
              : "Failed to queue message for delivery";
          setErrorMessage(errorMessage);
          // Same refusal as on the socket (a tool of the chat does not
          // answer), arriving as a 500 because the socket was not open yet.
          void blockingTools(conversationId, error).then((names) => {
            if (names.length > 0) showToolUnavailable(names);
          });
          throw error;
        }
      }

      try {
        // Send message through WebSocket as JSON with run: true so the
        // agent loop starts automatically in async mode.
        currentSocket.send(JSON.stringify({ ...message, run: true }));
        return { queued: false };
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : "Failed to send message";
        setErrorMessage(errorMessage);
        throw error;
      }
    },
    [mainSocket, planningAgentSocket, setErrorMessage, conversationId],
  );

  // Track main socket state changes
  useEffect(() => {
    // Only process socket updates if we have a valid URL and socket
    if (mainSocket && wsUrl) {
      // Update state based on socket readyState
      const updateState = () => {
        switch (mainSocket.readyState) {
          case WebSocket.CONNECTING:
            setMainConnectionState("CONNECTING");
            break;
          case WebSocket.OPEN:
            setMainConnectionState("OPEN");
            break;
          case WebSocket.CLOSING:
            setMainConnectionState("CLOSING");
            break;
          case WebSocket.CLOSED:
            setMainConnectionState("CLOSED");
            break;
          default:
            setMainConnectionState("CLOSED");
            break;
        }
      };

      updateState();
    }
  }, [mainSocket, wsUrl]);

  // Track planning agent socket state changes
  useEffect(() => {
    // Only process socket updates if we have a valid URL and socket
    if (planningAgentSocket && planningAgentWsUrl) {
      // Update state based on socket readyState
      const updateState = () => {
        switch (planningAgentSocket.readyState) {
          case WebSocket.CONNECTING:
            setPlanningConnectionState("CONNECTING");
            break;
          case WebSocket.OPEN:
            setPlanningConnectionState("OPEN");
            break;
          case WebSocket.CLOSING:
            setPlanningConnectionState("CLOSING");
            break;
          case WebSocket.CLOSED:
            setPlanningConnectionState("CLOSED");
            break;
          default:
            setPlanningConnectionState("CLOSED");
            break;
        }
      };

      updateState();
    }
  }, [planningAgentSocket, planningAgentWsUrl]);

  const contextValue = useMemo(
    () => ({ connectionState, sendMessage, isLoadingHistory, reconnect }),
    [connectionState, sendMessage, isLoadingHistory, reconnect],
  );

  return (
    <ConversationWebSocketContext.Provider value={contextValue}>
      {children}
    </ConversationWebSocketContext.Provider>
  );
}

export const useConversationWebSocket =
  (): ConversationWebSocketContextType | null => {
    const context = useContext(ConversationWebSocketContext);
    // Return null instead of throwing when not in provider
    // This allows the hook to be called conditionally based on conversation version
    return context || null;
  };
