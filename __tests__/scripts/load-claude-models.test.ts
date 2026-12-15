// @vitest-environment node
import { describe, expect, it } from "vitest";
import { profileFor } from "../../scripts/load-claude-models.mjs";

describe("profileFor", () => {
  it("never puts the provider key on a backend other people can read", () => {
    expect(() =>
      profileFor("claude-opus-5-5", {
        NEO_BACKEND_URL: "https://agents.example.com",
        ANTHROPIC_API_KEY: "key",
      }),
    ).toThrow(/NEO_LLM_GATEWAY_TOKEN/);
  });

  it("uses the gateway when it has a token, else the key on this machine", () => {
    expect(
      profileFor("claude-opus-5-5", {
        NEO_BACKEND_URL: "https://agents.example.com",
        NEO_LLM_GATEWAY_TOKEN: "gate",
        ANTHROPIC_API_KEY: "key",
      }),
    ).toMatchObject({
      model: "anthropic/claude-opus-5-5",
      api_key: "gate",
      base_url: expect.stringContaining("/llm/anthropic"),
    });
    expect(
      profileFor("claude-opus-5-5", { ANTHROPIC_API_KEY: "key" }).api_key,
    ).toBe("key");
  });
});
