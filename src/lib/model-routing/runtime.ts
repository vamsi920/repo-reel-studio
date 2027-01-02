import {
  claimStudioCall,
  hasStudioCallRun,
} from "#/services/studio-call-claim";
import { agentServerTimestampMs } from "#/utils/agent-server-timestamp";
import { isPageLeaving } from "#/utils/page-leaving";
import { useErrorMessageStore } from "#/stores/error-message-store";
import { isLlmBillingExhausted } from "#/utils/llm-error-detail";
import type { QueryClient } from "@tanstack/react-query";
import { v4 as uuidv4 } from "uuid";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import AgentOpsService, {
  isAgentOpsSupportedBackend,
  type AgentOpsRoutingAnnotation,
} from "#/api/agentops-service/agentops-service.api";
import {
  getStoredConversationMetadata,
  patchStoredConversationMetadata,
} from "#/api/conversation-metadata-store";
import { recordModelSwitchMessage } from "#/hooks/chat/record-model-switch-message";
import { invalidateConversationQueries } from "#/hooks/mutation/conversation-mutation-utils";
import { LLM_PROFILES_QUERY_KEYS } from "#/hooks/query/query-keys";
import useMetricsStore from "#/stores/metrics-store";
import { useModelStore } from "#/stores/model-store";
import { useModelRoutingStore } from "#/stores/model-routing-store";
import { buildCandidates } from "./catalog";
import { getRoutingClassifier } from "./classifier-transport";
import {
  FALLBACK_REASON,
  MAX_FALLBACK_HOPS,
  classifyLlmError,
  isRetryableKind,
  nextFallback,
  parseRetryAfterMs,
} from "./fallback";
import { effectiveState, type LlmErrorKind } from "./health";
import { resolveRoutingMode } from "./prefs";
import { route, type RoutingContext } from "./router";
import type { RouteRequest, RoutingDecision, RoutingMode } from "./types";

/**
 * Glue between the pure router and the running app: reads the routing store
 * snapshot, applies a decision through the existing per-conversation
 * `switchProfile` path, and reports it (chat chip, AgentOps audit).
 *
 * Deliberately not a hook so the WebSocket error handler can call it too.
 */
// @spec MR-013 — Chat routing runtime

export const SWITCH_TIMEOUT_MS = 3000;

export function getConversationRoutingMode(
  conversationId: string | null | undefined,
): RoutingMode {
  const { prefs, modeByConversation } = useModelRoutingStore.getState();
  if (!conversationId) return prefs.mode;
  return resolveRoutingMode(
    modeByConversation[conversationId] ??
      getStoredConversationMetadata(conversationId)?.routing_mode,
    prefs.mode,
  );
}

/** Per-chat Auto/manual override, persisted with the conversation metadata. */
export function setConversationRoutingMode(
  conversationId: string,
  mode: RoutingMode,
): void {
  useModelRoutingStore.getState().setConversationMode(conversationId, mode);
  patchStoredConversationMetadata(conversationId, { routing_mode: mode });
}

export function getConversationProfile(conversationId: string): string | null {
  return (
    useModelStore.getState().activeProfileByConversation[conversationId] ??
    useModelRoutingStore.getState().currentProfileByConversation[
      conversationId
    ] ??
    getStoredConversationMetadata(conversationId)?.active_profile ??
    null
  );
}

export function buildChatRoutingContext(conversationId: string | null) {
  const s = useModelRoutingStore.getState();
  const ctx: RoutingContext = {
    candidates: buildCandidates(s.profiles),
    policy: s.prefs.policy,
    budgetUsd: s.prefs.budgetUsd,
    excludedProfiles: s.prefs.excludedProfiles,
    health: s.health,
    sticky: conversationId ? s.sticky[conversationId] : undefined,
    now: Date.now(),
  };
  return ctx;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("switch timed out")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function reportToAgentOps(
  conversationId: string,
  annotation: AgentOpsRoutingAnnotation,
) {
  if (!isAgentOpsSupportedBackend()) return;
  // Best effort: the collector may be down or not yet tracking this run.
  AgentOpsService.recordRouting(conversationId, annotation).catch(() => {});
}

function applySwitchLocally(
  conversationId: string,
  decision: RoutingDecision,
  queryClient?: QueryClient,
) {
  if (!decision.profileName) return;
  recordModelSwitchMessage(
    conversationId,
    decision.profileName,
    undefined,
    decision,
  );
  useModelRoutingStore
    .getState()
    .setCurrentProfile(conversationId, decision.profileName);
  patchStoredConversationMetadata(conversationId, {
    active_profile: decision.profileName,
  });
  if (queryClient) {
    queryClient.invalidateQueries({ queryKey: LLM_PROFILES_QUERY_KEYS.all });
    invalidateConversationQueries(queryClient, conversationId);
  }
}

/** Chats whose provider refused the key or the bill since their last send. */
const accountRefused = new Set<string>();

function isAccountRefusal(
  code: string | null | undefined,
  detail: string | null | undefined,
): boolean {
  return (
    classifyLlmError(code, detail) === "auth" || isLlmBillingExhausted(detail)
  );
}

/**
 * A chat carries its own copy of the profile, key included. After "your key
 * was refused" people fix the key in LLM Profiles and come back, and the chat
 * went on sending the old one. Applying the same profile again hands it over.
 */
async function reloadRefusedProfile(conversationId: string): Promise<void> {
  // The banner also speaks for a failure from before this page was loaded.
  const shown = useErrorMessageStore.getState();
  const refused =
    accountRefused.has(conversationId) ||
    (shown.errorType === "conversation" &&
      isAccountRefusal(shown.errorCode, shown.errorMessage));
  const profileName = getConversationProfile(conversationId);
  if (!refused || !profileName) return;
  try {
    await withTimeout(
      AgentServerConversationService.switchProfile(conversationId, profileName),
      SWITCH_TIMEOUT_MS,
    );
    accountRefused.delete(conversationId);
  } catch {
    // Send anyway: the provider says again what is wrong.
  }
}

export interface PrepareTurnArgs {
  conversationId: string;
  text: string;
  hasImages: boolean;
  /** Agent loop is running: a message joins it, so never switch mid-step. */
  isBusy: boolean;
  isAcp: boolean;
  queryClient?: QueryClient;
}

export interface PreparedTurn {
  decision: RoutingDecision;
  classifierUsed: boolean;
}

/**
 * Routes one user turn before it is sent. Returns null when Auto is off or
 * routing does not apply. Never throws and never blocks the send for more
 * than the switch timeout: on failure the turn goes out on the current model.
 */
export async function prepareChatTurn(
  args: PrepareTurnArgs,
): Promise<PreparedTurn | null> {
  const { conversationId, text, hasImages, isBusy, isAcp, queryClient } = args;
  const store = useModelRoutingStore.getState();
  store.startTurn(conversationId);
  if (isAcp || isBusy) return null;
  await reloadRefusedProfile(conversationId);
  if (getConversationRoutingMode(conversationId) !== "auto") return null;
  if (store.profiles.length === 0) return null;

  const metrics = useMetricsStore.getState();
  const request: RouteRequest = {
    task: "chat_turn",
    text,
    hasImages,
    needsTools: true,
    contextTokens: metrics.usage?.per_turn_token ?? 0,
    conversationId,
    currentProfile: getConversationProfile(conversationId),
    conversationCostUsd: metrics.cost ?? undefined,
  };

  try {
    const ctx = buildChatRoutingContext(conversationId);
    const outcome = await route(request, ctx, getRoutingClassifier());
    let { decision } = outcome;
    const classifierUsed = decision.source === "classifier";

    if (decision.switched && decision.profileName) {
      try {
        await withTimeout(
          AgentServerConversationService.switchProfile(
            conversationId,
            decision.profileName,
          ),
          SWITCH_TIMEOUT_MS,
        );
        applySwitchLocally(conversationId, decision, queryClient);
        reportToAgentOps(conversationId, {
          action: "model.routed",
          profile: decision.profileName,
          model: decision.model,
          tier: decision.tier,
          source: decision.source,
          reasons: decision.reasons,
          score: decision.score,
          fromProfile: request.currentProfile ?? null,
        });
      } catch {
        // Send anyway on the current model; the decision log records it.
        decision = {
          ...decision,
          profileName: request.currentProfile ?? decision.profileName,
          switched: false,
        };
      }
    } else if (!request.currentProfile && decision.profileName) {
      useModelRoutingStore
        .getState()
        .setCurrentProfile(conversationId, decision.profileName);
    }

    useModelRoutingStore.getState().advanceSticky(conversationId, {
      switched: decision.switched,
      wantedLower: outcome.wantedLower,
    });
    useModelRoutingStore.getState().recordDecision(decision, conversationId);
    return { decision, classifierUsed };
  } catch {
    return null;
  }
}

/** Error events this tab has already fed to routing (live or reopened). */
const handledErrorIds = new Set<string>();

/**
 * Error events this browser has finished handling, kept across reloads.
 *
 * The in-memory set above is gone after a reload, and so are the per-turn
 * hops. A reload of a chat whose failover had nothing left to try handled
 * the same error again: it counted the failure a second time (three reloads
 * opened the circuit of a profile that failed once) and sent the chat back
 * to a profile this turn had already given up on.
 */
export const ROUTING_HANDLED_ERRORS_KEY = "neodevex-routing-handled-errors";
const MAX_REMEMBERED_ERRORS = 200;

function rememberedErrors(): string[] {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(ROUTING_HANDLED_ERRORS_KEY) ?? "[]",
    );
    return Array.isArray(saved) ? saved.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Records a finished decision about `eventId`. A page that is closing may
 * have stopped half way, so the next page gets to decide again (BF-622).
 */
function rememberHandledError(eventId: string | null | undefined): void {
  if (!eventId || isPageLeaving()) return;
  try {
    const saved = rememberedErrors().filter((id) => id !== eventId);
    localStorage.setItem(
      ROUTING_HANDLED_ERRORS_KEY,
      JSON.stringify([...saved, eventId].slice(-MAX_REMEMBERED_ERRORS)),
    );
  } catch {
    // Storage full or blocked: a reload may count this error once more.
  }
}

export interface FallbackOutcome {
  kind: LlmErrorKind;
  recovered: boolean;
  decision: RoutingDecision | null;
}

/**
 * Called for every conversation error event. Always feeds the health circuit
 * (manual mode too); in Auto mode, also switches to the next healthy profile
 * and resumes the run — at most {@link MAX_FALLBACK_HOPS} times per turn.
 */
export async function handleLlmErrorForRouting(args: {
  conversationId: string;
  /** Every open tab gets the same error event; one of them switches. */
  eventId?: string | null;
  code: string | null | undefined;
  detail: string | null | undefined;
  queryClient?: QueryClient;
}): Promise<FallbackOutcome | null> {
  const { conversationId, eventId, code, detail, queryClient } = args;
  const kind = classifyLlmError(code, detail);
  if (!kind) return null;
  if (eventId) handledErrorIds.add(eventId);
  if (isAccountRefusal(code, detail)) accountRefused.add(conversationId);

  const store = useModelRoutingStore.getState();
  const currentName = getConversationProfile(conversationId);
  if (currentName) {
    store.markFailure(currentName, kind, parseRetryAfterMs(detail));
  }

  const none: FallbackOutcome = { kind, recovered: false, decision: null };
  /** Nothing more Auto can do about this error: remember that. */
  const settled = () => {
    rememberHandledError(eventId);
    return none;
  };
  // Manual: left open, so switching the chat to Auto and reopening it still
  // gets the failover below (recoverReopenedConversationError).
  if (getConversationRoutingMode(conversationId) !== "auto") return none;
  if (!isRetryableKind(kind)) return settled();
  const turn = store.fallbackByConversation[conversationId];
  if ((turn?.hops ?? 0) >= MAX_FALLBACK_HOPS) return settled();

  const ctx = buildChatRoutingContext(conversationId);
  const candidates = ctx.candidates.filter(
    (c) => !ctx.excludedProfiles.includes(c.profileName),
  );
  const current = candidates.find((c) => c.profileName === currentName) ?? null;
  const next = nextFallback({
    current,
    kind,
    candidates,
    // Read health after markFailure so the failed profile's circuit counts.
    health: useModelRoutingStore.getState().health,
    tried: turn?.tried ?? [],
    now: Date.now(),
  });
  if (!next) return settled();

  store.recordFallbackHop(conversationId, currentName ?? next.profileName);
  const decision: RoutingDecision = {
    id: uuidv4(),
    task: "chat_turn",
    profileName: next.profileName,
    model: next.model,
    tier: next.tier,
    source: "fallback",
    reasons: [
      FALLBACK_REASON[kind as keyof typeof FALLBACK_REASON] ??
        "fallback_unavailable",
    ],
    score: null,
    confidence: null,
    rejected: currentName
      ? [{ profileName: currentName, reason: "circuit_open" }]
      : [],
    switched: true,
    at: Date.now(),
  };

  let resumed = false;
  const failOver = async () => {
    await withTimeout(
      AgentServerConversationService.switchProfile(
        conversationId,
        next.profileName,
      ),
      SWITCH_TIMEOUT_MS,
    );
    applySwitchLocally(conversationId, decision, queryClient);
    resumed =
      await AgentServerConversationService.resumeConversation(conversationId);
    useModelRoutingStore.getState().recordDecision(decision, conversationId);
    reportToAgentOps(conversationId, {
      action: "model.fallback",
      profile: next.profileName,
      model: next.model,
      tier: next.tier,
      source: "fallback",
      reasons: decision.reasons,
      fromProfile: currentName,
      errorKind: kind,
    });
  };
  try {
    // A second tab asking later would run the finished answer once more.
    await claimStudioCall(
      eventId ? `failover-${eventId}` : undefined,
      failOver,
    );
    if (resumed) rememberHandledError(eventId);
    return resumed ? { kind, recovered: true, decision } : none;
  } catch {
    return none;
  }
}

/**
 * How old an error found in a reopened chat may be for Auto to still move the
 * chat on by itself. Older than this, the user decides (the banner's
 * Continue): an unattended run must not start spending hours later.
 */
export const REOPENED_FAILOVER_WINDOW_MS = 30 * 60_000;

/**
 * Auto mode for a chat opened while it is stopped on a provider error.
 *
 * The failover above runs in a tab that receives the error over the
 * WebSocket. Someone who closed the tab, or reloaded at that moment, came
 * back to the chat stopped on "AI model unavailable", and their Continue went
 * to the same failing profile again: nothing had told the router it failed.
 * This gives that chat the same way out, once per error event in this
 * browser (a tab that already failed over for it is left alone).
 */
// @spec MR-008 — LLM error classification and fallback
export async function recoverReopenedConversationError(args: {
  conversationId: string;
  error: {
    id?: string | null;
    code?: string | null;
    detail?: string | null;
    timestamp?: string | null;
  };
  queryClient?: QueryClient;
  now?: number;
}): Promise<FallbackOutcome | null> {
  const { conversationId, error, queryClient } = args;
  if (!error.id || !error.timestamp) return null;
  if (getConversationRoutingMode(conversationId) !== "auto") return null;
  const at = agentServerTimestampMs(error.timestamp);
  const now = args.now ?? Date.now();
  if (!Number.isFinite(at) || now - at > REOPENED_FAILOVER_WINDOW_MS) {
    return null;
  }
  // A refetch of the open chat brings back an error this tab is already
  // handling; a second pass would spend the turn's fallback hops.
  if (handledErrorIds.has(error.id)) return null;
  if (rememberedErrors().includes(error.id)) return null;
  if (hasStudioCallRun(`failover-${error.id}`)) return null;
  return handleLlmErrorForRouting({
    conversationId,
    eventId: error.id,
    code: error.code,
    detail: error.detail,
    queryClient,
  });
}

/**
 * Records that the current profile answered: closes a half-open circuit and
 * resets a closed circuit's failure streak, so only consecutive failures can
 * open it.
 */
export function noteConversationLlmSuccess(conversationId: string): void {
  const name = getConversationProfile(conversationId);
  if (!name) return;
  const health = useModelRoutingStore.getState().health[name];
  if (!health) return;
  const state = effectiveState(health, Date.now());
  // An open circuit is still cooling down (stats can also arrive from the
  // condenser LLM), so it is left alone. A closed one with no streak has
  // nothing to reset; skipping it avoids a store write per stats update.
  // A rejected key is different: no cooldown ever ends it, and any answer,
  // whichever part of the conversation asked, shows the key works again.
  if (state === "open" && !health.misconfigured) return;
  if (state === "closed" && health.consecutiveFailures === 0) return;
  useModelRoutingStore.getState().markSuccess(name);
}
