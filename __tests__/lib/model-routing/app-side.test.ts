import { afterEach, describe, expect, it, vi } from "vitest";
import { DeepWikiServiceError } from "#/api/deepwiki-service/deepwiki-service.api";
import {
  buildAppCandidates,
  getDeepWikiProviderAllowlist,
  mapModelToDeepWiki,
  resolveAppRoute,
  withAppRoute,
} from "#/lib/model-routing/app-side";
import { useModelRoutingStore } from "#/stores/model-routing-store";

afterEach(() => {
  useModelRoutingStore.setState({ health: {}, decisions: [], profiles: [] });
});

// @spec MR-012 — App-side routing through DeepWiki
describe("app-side routing", () => {
  it.each([
    ["gemini/gemini-2.5-pro", { provider: "google", model: "gemini-2.5-pro" }],
    [
      "openrouter/anthropic/claude-sonnet-4-5",
      { provider: "openrouter", model: "anthropic/claude-sonnet-4-5" },
    ],
    [
      "anthropic/claude-haiku-5-5",
      { provider: "anthropic", model: "claude-haiku-5-5" },
    ],
    ["anthropic/claude-opus-5-5", null],
    ["claude-fable-5-2", null],
    ["gpt-4o", { provider: "openai", model: "gpt-4o" }],
    ["openhands/glm-5.2", null],
  ])("maps %s for DeepWiki", (model, expected) => {
    expect(mapModelToDeepWiki(model)).toEqual(expected);
  });

  it("only offers providers DeepWiki has keys for", () => {
    const profiles = [
      { name: "gpt", model: "openai/gpt-5", base_url: null, api_key_set: true },
    ];
    const names = buildAppCandidates(profiles, ["anthropic"]).map(
      (c) => c.model,
    );
    expect(names).not.toContain("gpt-5");
    expect(names).toContain("claude-haiku-5-5");
  });

  it.each([
    [undefined, ["anthropic"]],
    ["google", ["anthropic"]],
    ["google, OpenAI", ["anthropic", "openai"]],
  ])("reads the provider setting %s without Google", (raw, expected) => {
    expect(getDeepWikiProviderAllowlist(raw)).toEqual(expected);
  });

  it("never picks Opus from the saved profiles, whoever sells it", () => {
    const profiles = [
      "anthropic/claude-opus-5-5",
      "openrouter/anthropic/claude-opus-5-5",
    ].map((model) => ({
      name: model,
      model,
      base_url: null,
      api_key_set: true,
    }));
    const models = buildAppCandidates(profiles, [
      "anthropic",
      "openrouter",
    ]).map((c) => c.model);
    expect(models).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5"]);
  });

  it.each(["gemini/gemini-2.5-pro", "anthropic/claude-opus-5-5"])(
    "writes documentation with Sonnet when the saved model is %s",
    (model) => {
      useModelRoutingStore.setState({
        profiles: [{ name: "saved", model, base_url: null, api_key_set: true }],
      });
      expect(resolveAppRoute("kt_generate").route).toEqual({
        provider: "anthropic",
        model: "claude-sonnet-5-5",
      });
    },
  );

  it("sends a light model for cheap tasks and never a key", async () => {
    const call = vi.fn(async (route: object) => route);
    const route = await withAppRoute("mermaid_repair", call);
    expect(route).toEqual({
      provider: "anthropic",
      model: "claude-haiku-5-5",
    });
    expect(JSON.stringify(call.mock.calls)).not.toMatch(/api_key|base_url/);
  });

  it("retries once on another model when DeepWiki is rate limited", async () => {
    const call = vi
      .fn()
      .mockRejectedValueOnce(new DeepWikiServiceError("429", 429))
      .mockResolvedValueOnce("ok");

    await expect(withAppRoute("kt_ask", call)).resolves.toBe("ok");

    const [[first], [second]] = call.mock.calls;
    expect(first.model).not.toBe(second.model);
    expect(
      useModelRoutingStore.getState().health[
        "deepwiki:anthropic:claude-sonnet-5-5"
      ]?.lastErrorKind,
    ).toBe("rate_limit");
  });
});
