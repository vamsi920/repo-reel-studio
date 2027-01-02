import { beforeEach, describe, expect, it, vi } from "vitest";

const { switchProfile, resumeConversation, recordRouting } = vi.hoisted(() => ({
  switchProfile: vi.fn(async (..._args: unknown[]) => {}),
  resumeConversation: vi.fn(async (..._args: unknown[]) => true),
  recordRouting: vi.fn(async (..._args: unknown[]) => {}),
}));
vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: { switchProfile, resumeConversation } }),
);
vi.mock("#/api/agentops-service/agentops-service.api", () => ({
  default: { recordRouting },
  isAgentOpsSupportedBackend: () => true,
}));
vi.mock("#/lib/model-routing/classifier-transport", () => ({
  getRoutingClassifier: () => null,
}));

import {
  getStoredConversationMetadata,
  setStoredConversationMetadata,
} from "#/api/conversation-metadata-store";
import {
  handleLlmErrorForRouting,
  prepareChatTurn,
  recoverReopenedConversationError,
  REOPENED_FAILOVER_WINDOW_MS,
} from "#/lib/model-routing/runtime";
import { useModelStore } from "#/stores/model-store";
import {
  DEFAULT_ROUTING_PREFERENCES,
  useModelRoutingStore,
} from "#/stores/model-routing-store";

const CONV = "conv-1";
const HARD =
  "Refactor the auth architecture across the entire codebase and debug the race condition in src/auth/session.ts";

const seed = (mode: "auto" | "manual") => {
  useModelRoutingStore.setState({
    backendId: "b",
    prefs: { ...DEFAULT_ROUTING_PREFERENCES, mode },
    profiles: [
      {
        name: "pro",
        model: "gemini/gemini-2.5-pro",
        base_url: null,
        api_key_set: true,
      },
      {
        name: "flash",
        model: "gemini/gemini-2.5-flash",
        base_url: null,
        api_key_set: true,
      },
    ],
    health: {},
    sticky: {},
    decisions: [],
    lastDecisionByConversation: {},
    currentProfileByConversation: { [CONV]: "flash" },
    fallbackByConversation: {},
    modeByConversation: {},
  });
  useModelStore.getState().clearAll();
};

beforeEach(() => {
  localStorage.clear();
  switchProfile.mockClear();
  switchProfile.mockImplementation(async () => {});
  resumeConversation.mockClear();
  recordRouting.mockClear();
});

// @spec MR-014 — Route before send
describe("prepareChatTurn", () => {
  it("switches to the routed profile before the turn is sent", async () => {
    seed("auto");

    const turn = await prepareChatTurn({
      conversationId: CONV,
      text: HARD,
      hasImages: false,
      isBusy: false,
      isAcp: false,
    });

    expect(switchProfile).toHaveBeenCalledWith(CONV, "pro");
    expect(turn?.decision).toMatchObject({
      profileName: "pro",
      switched: true,
    });
    expect(getStoredConversationMetadata(CONV)?.active_profile).toBe("pro");
    expect(recordRouting).toHaveBeenCalledWith(
      CONV,
      expect.objectContaining({ action: "model.routed", profile: "pro" }),
    );
  });

  it("does nothing in manual mode, for ACP, or while the agent runs", async () => {
    seed("manual");
    await prepareChatTurn({
      conversationId: CONV,
      text: HARD,
      hasImages: false,
      isBusy: false,
      isAcp: false,
    });
    seed("auto");
    await prepareChatTurn({
      conversationId: CONV,
      text: HARD,
      hasImages: false,
      isBusy: true,
      isAcp: false,
    });
    await prepareChatTurn({
      conversationId: CONV,
      text: HARD,
      hasImages: false,
      isBusy: false,
      isAcp: true,
    });
    expect(switchProfile).not.toHaveBeenCalled();
  });

  it("still lets the turn go out when the switch fails", async () => {
    seed("auto");
    switchProfile.mockRejectedValueOnce(new Error("boom"));

    const turn = await prepareChatTurn({
      conversationId: CONV,
      text: HARD,
      hasImages: false,
      isBusy: false,
      isAcp: false,
    });

    expect(turn?.decision).toMatchObject({
      profileName: "flash",
      switched: false,
    });
  });

  it("honours a per-chat override over the global default", async () => {
    seed("auto");
    setStoredConversationMetadata(CONV, {
      selected_repository: null,
      selected_branch: null,
      git_provider: null,
      routing_mode: "manual",
    });
    await prepareChatTurn({
      conversationId: CONV,
      text: HARD,
      hasImages: false,
      isBusy: false,
      isAcp: false,
    });
    expect(switchProfile).not.toHaveBeenCalled();
  });
});

// @spec MR-008 — LLM error classification and fallback
describe("handleLlmErrorForRouting", () => {
  it("fails over to a healthy profile and resumes the run in Auto", async () => {
    seed("auto");
    useModelRoutingStore.getState().setCurrentProfile(CONV, "pro");

    const outcome = await handleLlmErrorForRouting({
      conversationId: CONV,
      code: "LLMRateLimitError",
      detail: "429",
    });

    expect(outcome).toMatchObject({ kind: "rate_limit", recovered: true });
    expect(switchProfile).toHaveBeenCalledWith(CONV, "flash");
    expect(resumeConversation).toHaveBeenCalledWith(CONV);
    expect(useModelRoutingStore.getState().health.pro.state).toBe("open");
  });

  it("only records health in manual mode", async () => {
    seed("manual");
    useModelRoutingStore.getState().setCurrentProfile(CONV, "pro");

    const outcome = await handleLlmErrorForRouting({
      conversationId: CONV,
      code: "LLMRateLimitError",
      detail: "",
    });

    expect(outcome?.recovered).toBe(false);
    expect(switchProfile).not.toHaveBeenCalled();
    expect(useModelRoutingStore.getState().health.pro.state).toBe("open");
  });

  it("stops after the per-turn hop limit", async () => {
    seed("auto");
    useModelRoutingStore.getState().setCurrentProfile(CONV, "pro");
    useModelRoutingStore.setState({
      fallbackByConversation: { [CONV]: { hops: 2, tried: ["pro", "flash"] } },
    });

    const outcome = await handleLlmErrorForRouting({
      conversationId: CONV,
      code: "LLMServiceUnavailableError",
      detail: "",
    });

    expect(outcome?.recovered).toBe(false);
    expect(switchProfile).not.toHaveBeenCalled();
  });
});

// @spec MR-008 — LLM error classification and fallback
describe("recoverReopenedConversationError", () => {
  const NOW = Date.parse("2026-12-27T18:00:00Z");
  const error = (overrides: Record<string, string> = {}) => ({
    id: "err-1",
    code: "LLMServiceUnavailableError",
    detail: "503 Service Unavailable",
    timestamp: "2026-12-27T17:55:00Z",
    ...overrides,
  });

  it("fails over a chat that stopped on a provider error while no tab was open", async () => {
    seed("auto");
    useModelRoutingStore.getState().setCurrentProfile(CONV, "pro");

    const outcome = await recoverReopenedConversationError({
      conversationId: CONV,
      error: error(),
      now: NOW,
    });

    expect(outcome?.recovered).toBe(true);
    expect(switchProfile).toHaveBeenCalledWith(CONV, "flash");
    expect(resumeConversation).toHaveBeenCalledWith(CONV);
  });

  it("leaves an error alone that this browser already failed over for", async () => {
    // jsdom has no Web Locks; the claim only remembers calls behind a lock.
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (
          _name: string,
          _options: unknown,
          work: (lock: object) => Promise<void>,
        ) => work({}),
      },
    });
    seed("auto");
    useModelRoutingStore.getState().setCurrentProfile(CONV, "pro");
    await handleLlmErrorForRouting({
      conversationId: CONV,
      eventId: "err-1",
      code: "LLMServiceUnavailableError",
      detail: "",
    });
    switchProfile.mockClear();
    resumeConversation.mockClear();

    const outcome = await recoverReopenedConversationError({
      conversationId: CONV,
      error: error(),
      now: NOW,
    });

    expect(outcome).toBeNull();
    expect(resumeConversation).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, "locks");
  });

  it("leaves an error alone that this tab is already handling", async () => {
    seed("auto");
    useModelRoutingStore.getState().setCurrentProfile(CONV, "pro");
    let finishSwitch: () => void = () => {};
    switchProfile.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSwitch = resolve;
        }),
    );
    const live = handleLlmErrorForRouting({
      conversationId: CONV,
      eventId: "err-live",
      code: "LLMServiceUnavailableError",
      detail: "",
    });

    const outcome = await recoverReopenedConversationError({
      conversationId: CONV,
      error: error({ id: "err-live" }),
      now: NOW,
    });
    finishSwitch();
    await live;

    expect(outcome).toBeNull();
    expect(
      useModelRoutingStore.getState().fallbackByConversation[CONV],
    ).toEqual({ hops: 1, tried: ["pro"] });
  });

  it("does not count an error again after a reload, once nothing was left to try", async () => {
    seed("auto");
    useModelRoutingStore.getState().setCurrentProfile(CONV, "flash");
    // "pro" already failed this turn, so the live tab has nowhere to go.
    useModelRoutingStore.setState({
      fallbackByConversation: { [CONV]: { hops: 1, tried: ["pro"] } },
    });
    await handleLlmErrorForRouting({
      conversationId: CONV,
      eventId: "err-last",
      code: "LLMServiceUnavailableError",
      detail: "",
    });
    expect(switchProfile).not.toHaveBeenCalled();

    // A reload: fresh module state, and the per-turn hops are not persisted.
    vi.resetModules();
    const fresh = await import("#/lib/model-routing/runtime");
    const routing = await import("#/stores/model-routing-store");
    routing.useModelRoutingStore.setState({
      ...useModelRoutingStore.getState(),
      fallbackByConversation: {},
    });

    const outcome = await fresh.recoverReopenedConversationError({
      conversationId: CONV,
      error: error({ id: "err-last" }),
      now: NOW,
    });

    expect(outcome).toBeNull();
    expect(resumeConversation).not.toHaveBeenCalled();
    expect(routing.useModelRoutingStore.getState().health.flash?.failures).toBe(
      1,
    );
  });

  it("still fails over after a reload when the page closed in the middle", async () => {
    seed("auto");
    useModelRoutingStore.getState().setCurrentProfile(CONV, "pro");
    window.dispatchEvent(new Event("pagehide"));
    switchProfile.mockRejectedValueOnce(new Error("page closed"));
    await handleLlmErrorForRouting({
      conversationId: CONV,
      eventId: "err-cut",
      code: "LLMServiceUnavailableError",
      detail: "",
    });
    window.dispatchEvent(new Event("pageshow"));

    vi.resetModules();
    const fresh = await import("#/lib/model-routing/runtime");
    const routing = await import("#/stores/model-routing-store");
    routing.useModelRoutingStore.setState({
      ...useModelRoutingStore.getState(),
      health: {},
      fallbackByConversation: {},
    });
    const outcome = await fresh.recoverReopenedConversationError({
      conversationId: CONV,
      error: error({ id: "err-cut" }),
      now: NOW,
    });

    expect(outcome?.recovered).toBe(true);
    expect(resumeConversation).toHaveBeenCalledWith(CONV);
  });

  it.each([
    ["manual mode", "manual" as const, error()],
    [
      "an old error",
      "auto" as const,
      error({
        timestamp: new Date(
          NOW - REOPENED_FAILOVER_WINDOW_MS - 1000,
        ).toISOString(),
      }),
    ],
  ])("does not resume a chat by itself for %s", async (_label, mode, err) => {
    seed(mode);
    useModelRoutingStore.getState().setCurrentProfile(CONV, "pro");

    const outcome = await recoverReopenedConversationError({
      conversationId: CONV,
      error: err,
      now: NOW,
    });

    expect(outcome?.recovered ?? false).toBe(false);
    expect(resumeConversation).not.toHaveBeenCalled();
  });
});

describe("a refused key or an empty account", () => {
  const send = () =>
    prepareChatTurn({
      conversationId: CONV,
      text: "Continue",
      hasImages: false,
      isBusy: false,
      isAcp: false,
    });

  it.each([
    [
      "LLMAuthenticationError",
      "litellm.AuthenticationError: Incorrect API key",
    ],
    ["APIError", "litellm.APIError: Your credit balance is too low"],
  ])(
    "hands the chat the saved profile again on the next send (%s)",
    async (code, detail) => {
      seed("manual");
      await handleLlmErrorForRouting({ conversationId: CONV, code, detail });
      expect(switchProfile).not.toHaveBeenCalled();

      await send();
      expect(switchProfile).toHaveBeenCalledExactlyOnceWith(CONV, "flash");
      await send();
      expect(switchProfile).toHaveBeenCalledTimes(1);
    },
  );

  it("leaves the profile alone after an outage", async () => {
    seed("manual");
    await handleLlmErrorForRouting({
      conversationId: CONV,
      code: "LLMServiceUnavailableError",
      detail: "litellm.InternalServerError: down",
    });
    await send();
    expect(switchProfile).not.toHaveBeenCalled();
  });
});

describe("the same failure in two tabs", () => {
  it("switches and resumes once", async () => {
    const held = new Set<string>();
    vi.stubGlobal("navigator", {
      locks: {
        request: async (
          name: string,
          _options: unknown,
          work: (lock: object | null) => Promise<unknown>,
        ) => {
          if (held.has(name)) return work(null);
          held.add(name);
          return work({}).finally(() => held.delete(name));
        },
      },
    });
    seed("auto");
    const fail = () =>
      handleLlmErrorForRouting({
        conversationId: CONV,
        eventId: "error-1",
        code: "LLMRateLimitError",
        detail: "litellm.RateLimitError: slow down",
      });
    const outcomes = await Promise.all([fail(), fail()]);
    vi.unstubAllGlobals();

    expect(resumeConversation).toHaveBeenCalledTimes(1);
    expect(outcomes.filter((o) => o?.recovered)).toHaveLength(1);
  });
});
