import { describe, expect, it, vi } from "vitest";

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: { switchProfile: vi.fn(), resumeConversation: vi.fn() } }),
);
vi.mock("#/api/agentops-service/agentops-service.api", () => ({
  default: { recordRouting: vi.fn() },
  isAgentOpsSupportedBackend: () => true,
}));
vi.mock("#/lib/model-routing/classifier-transport", () => ({
  getRoutingClassifier: () => null,
}));

import { lookupModelCapabilities } from "#/lib/model-routing/catalog";
import {
  createRoutingClassifier,
  type ClassifierTransport,
} from "#/lib/model-routing/classifier";
import { isAvailable } from "#/lib/model-routing/health";
import { noteConversationLlmSuccess } from "#/lib/model-routing/runtime";
import {
  DEFAULT_ROUTING_PREFERENCES,
  useModelRoutingStore,
} from "#/stores/model-routing-store";
import { useModelStore } from "#/stores/model-store";

describe("break-fix: model routing health", () => {
  it("a successful turn resets the failure streak, so failures hours apart never open the circuit", () => {
    // Arrange
    vi.useFakeTimers();
    const CONV = "conv-bf";
    useModelStore.getState().clearAll();
    useModelRoutingStore.setState({
      prefs: { ...DEFAULT_ROUTING_PREFERENCES, mode: "manual" },
      health: {},
      currentProfileByConversation: { [CONV]: "pro" },
    });
    const store = () => useModelRoutingStore.getState();

    // Act -- timeout, good turn, timeout, good turn, timeout (hours apart)
    vi.setSystemTime(Date.UTC(2026, 0, 1, 9));
    store().markFailure("pro", "timeout");
    noteConversationLlmSuccess(CONV);
    vi.setSystemTime(Date.UTC(2026, 0, 1, 13));
    store().markFailure("pro", "timeout");
    noteConversationLlmSuccess(CONV);
    vi.setSystemTime(Date.UTC(2026, 0, 1, 17));
    store().markFailure("pro", "timeout");
    const available = isAvailable(store().health.pro, Date.now());
    vi.useRealTimers();

    // Assert -- these were not consecutive failures
    expect(available).toBe(true);
  });
});

describe("break-fix: a rejected key that works again", () => {
  it("is trusted again after the profile answers", () => {
    // Arrange
    const CONV = "conv-auth";
    useModelRoutingStore.setState({
      prefs: { ...DEFAULT_ROUTING_PREFERENCES, mode: "manual" },
      health: {},
      currentProfileByConversation: { [CONV]: "sonnet" },
    });
    useModelRoutingStore.getState().markFailure("sonnet", "auth");

    // Act
    noteConversationLlmSuccess(CONV);

    // Assert -- otherwise the banner and Auto keep blaming a working key
    const health = useModelRoutingStore.getState().health.sonnet;
    expect(health?.misconfigured).toBe(false);
    expect(isAvailable(health, Date.now())).toBe(true);
  });
});

describe("break-fix: model routing catalog", () => {
  it.each(["openai/o3-mini", "gpt-5.1-codex-mini"])(
    "does not rank the small model %s as frontier",
    (model) => {
      // Act / Assert -- o4-mini and gpt-5-mini are `standard`
      expect(lookupModelCapabilities(model).tier).not.toBe("frontier");
    },
  );
});

describe("break-fix: routing classifier cache", () => {
  it("does not answer a different prompt from another prompt's cache entry", async () => {
    // Arrange -- djb2 is linear: "...Ab" and "...BA" hash the same
    const transport: ClassifierTransport = {
      classify: vi.fn(async (text: string) =>
        text.endsWith("Ab") ? ("light" as const) : ("frontier" as const),
      ),
    };
    const classifier = createRoutingClassifier(transport);

    // Act
    await classifier.classify("rename variable Ab");
    const second = await classifier.classify("rename variable BA");

    // Assert
    expect(second).toBe("frontier");
  });
});
