import { describe, expect, it } from "vitest";
import { classifyLlmError } from "#/lib/model-routing/fallback";
import { getErrorTitleKey, getLlmErrorHintKey } from "#/utils/llm-error-detail";

// Error events as agent-server 1.42.1 sent them for a scripted provider.
const RATE =
  "litellm.RateLimitError: RateLimitError: OpenAIException - Rate limit reached for requests. Please retry after 20s";
const CASES: [
  name: string,
  code: string,
  detail: string,
  title: string,
  hint: string | null,
  kind: string,
][] = [
  [
    "429",
    "LLMRateLimitError",
    RATE,
    "ERROR$LLM_RATE_LIMITED_TITLE",
    "ERROR$LLM_RATE_LIMITED_HINT",
    "rate_limit",
  ],
  [
    "500",
    "LLMServiceUnavailableError",
    "litellm.InternalServerError: InternalServerError: OpenAIException - The server had an error",
    "ERROR$LLM_UNAVAILABLE_TITLE",
    "ERROR$LLM_UNAVAILABLE_HINT",
    "unavailable",
  ],
  [
    "529",
    "APIError",
    "litellm.APIError: APIError: OpenAIException - Overloaded",
    "ERROR$LLM_UNAVAILABLE_TITLE",
    "ERROR$LLM_UNAVAILABLE_HINT",
    "unavailable",
  ],
  [
    "timeout",
    "LLMTimeoutError",
    "litellm.Timeout: APITimeoutError - Request timed out.",
    "ERROR$LLM_UNAVAILABLE_TITLE",
    "ERROR$LLM_UNAVAILABLE_HINT",
    "timeout",
  ],
  [
    "402",
    "APIError",
    "litellm.APIError: APIError: OpenAIException - Your credit balance is too low to access the API",
    "ERROR$LLM_BILLING_TITLE",
    "ERROR$LLM_BILLING_EXHAUSTED",
    "rate_limit",
  ],
  [
    "credit as 400",
    "LLMBadRequestError",
    "litellm.BadRequestError: OpenAIException - Your credit balance is too low to access the Anthropic API.",
    "ERROR$LLM_BILLING_TITLE",
    "ERROR$LLM_BILLING_EXHAUSTED",
    "rate_limit",
  ],
  [
    "401",
    "LLMAuthenticationError",
    "litellm.AuthenticationError: Incorrect API key provided",
    "ERROR$LLM_KEY_REFUSED_TITLE",
    null,
    "auth",
  ],
];

describe("what a person reads when the model provider fails", () => {
  it.each(CASES)(
    "%s has a title, a reason, and a kind Auto can act on",
    (_name, code, detail, title, hint, kind) => {
      expect(getErrorTitleKey(detail, code)).toBe(title);
      expect(getLlmErrorHintKey(detail, code)).toBe(hint);
      expect(classifyLlmError(code, detail)).toBe(kind);
    },
  );

  it("does not blame the provider for an agent error that mentions a timeout", () => {
    expect(
      getLlmErrorHintKey("Command timed out", "ACPPromptError"),
    ).toBeNull();
    expect(getErrorTitleKey("Command timed out", "ACPPromptError")).toBe(
      "CHAT_INTERFACE$AGENT_ERROR_MESSAGE",
    );
    expect(getErrorTitleKey("Command timed out", null)).toBeNull();
  });
});
