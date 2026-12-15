import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  alternativeProfile,
  modelChoice,
  profileForStrength,
  teammateModel,
} from "#/services/bot-model";
import { useModelRoutingStore } from "#/stores/model-routing-store";
import { lookupModelPricing } from "#/lib/workspace-memory/model-pricing";

vi.mock(
  "#/api/conversation-service/agent-server-conversation-service.api",
  () => ({ default: {} }),
);

const profiles = [
  { name: "haiku", model: "anthropic/claude-haiku-5-5" },
  { name: "sonnet", model: "anthropic/claude-sonnet-5-5" },
  { name: "opus", model: "anthropic/claude-opus-5-5" },
  { name: "fable", model: "anthropic/claude-fable-5-2" },
  { name: "gemini", model: "gemini/gemini-pro-latest" },
];

beforeEach(() => {
  const state = useModelRoutingStore.getState();
  useModelRoutingStore.setState({
    profiles: profiles as typeof state.profiles,
    health: {},
    prefs: { ...state.prefs, excludedProfiles: [], policy: "balanced" },
  });
});

// @spec NB-014 — Models
describe("bot models", () => {
  it.each([
    ["fast", "haiku"],
    ["balanced", "sonnet"],
    ["strongest", "opus"],
    ["enormous", null],
  ])("maps %s to %s", (strength, expected) => {
    expect(profileForStrength(strength)).toBe(expected);
  });

  it("takes a named profile, a strength, else the team setting", () => {
    expect(teammateModel("fable", "auto")).toBe("fable");
    expect(teammateModel("fast", "opus")).toBe("haiku");
    expect(teammateModel("", "opus")).toBe("opus");
    expect(teammateModel("no-such-model", "auto")).toBe("auto");
  });

  it("tries another provider first when a model does not answer", () => {
    expect(alternativeProfile("gemini")).toBe("opus");
    expect(alternativeProfile("sonnet")).toBe("gemini");
  });

  it("keeps Auto and a picked model apart", () => {
    expect(modelChoice("auto")).toEqual({ mode: "auto" });
    expect(modelChoice("opus")).toEqual({ mode: "manual", profile: "opus" });
  });

  it("prices each Claude 5.5 model as itself, not as an older family", () => {
    expect(
      ["opus", "sonnet", "haiku"].map(
        (n) => lookupModelPricing(`anthropic/claude-${n}-5-5`)?.inputPerMTok,
      ),
    ).toEqual([4, 2, 0.1]);
  });
});
