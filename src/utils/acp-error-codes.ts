import { I18nKey } from "#/i18n/declaration";

/**
 * Structured `code` values the SDK's ACPAgent puts on a ConversationErrorEvent
 * (see software-agent-sdk `acp_agent.py`). The banner uses them to show a
 * code-specific header and, for credential failures, a recovery action.
 */
export const ACP_AUTH_REQUIRED_CODE = "ACPAuthRequired";
const LLM_AUTH_ERROR_CODE = "LLMAuthenticationError";

/** Where the user can replace the credential that was refused. */
const AUTH_RECOVERY_PATHS: Record<string, string> = {
  [ACP_AUTH_REQUIRED_CODE]: "/settings/agents",
  [LLM_AUTH_ERROR_CODE]: "/settings/llm",
};

const ACP_ERROR_HEADER_KEYS: Record<string, I18nKey> = {
  ACPAuthRequired: I18nKey.ERROR$ACP_AUTH_REQUIRED_TITLE,
  // Spawn/init/prompt/usage-policy failures share the generic "Agent error"
  // header; their detail already carries the specific cause.
  ACPSpawnError: I18nKey.CHAT_INTERFACE$AGENT_ERROR_MESSAGE,
  ACPInitError: I18nKey.CHAT_INTERFACE$AGENT_ERROR_MESSAGE,
  ACPPromptError: I18nKey.CHAT_INTERFACE$AGENT_ERROR_MESSAGE,
  UsagePolicyRefusal: I18nKey.CHAT_INTERFACE$AGENT_ERROR_MESSAGE,
  // The SDK's litellm-backed LLM layer (openhands-sdk's `LLMError` subclasses)
  // reports these on a ConversationErrorEvent. Without a header key, the
  // banner falls straight to the raw litellm exception/traceback as the only
  // visible text — give the most actionable ones their own plain-English
  // header and fold the rest into the generic "Agent error" bucket like the
  // ACP codes above.
  LLMRateLimitError: I18nKey.ERROR$LLM_RATE_LIMITED_TITLE,
  LLMServiceUnavailableError: I18nKey.ERROR$LLM_UNAVAILABLE_TITLE,
  LLMTimeoutError: I18nKey.ERROR$LLM_UNAVAILABLE_TITLE,
  [LLM_AUTH_ERROR_CODE]: I18nKey.ERROR$LLM_KEY_REFUSED_TITLE,
  LLMBadRequestError: I18nKey.CHAT_INTERFACE$AGENT_ERROR_MESSAGE,
  LLMContextWindowExceedError: I18nKey.CHAT_INTERFACE$AGENT_ERROR_MESSAGE,
};

/** Localized header key for an error code, or null when the code is unknown. */
export function getAcpErrorHeaderKey(code?: string | null): I18nKey | null {
  if (!code) return null;
  return ACP_ERROR_HEADER_KEYS[code] ?? null;
}

/** Whether the model provider refused the API key of the LLM profile. */
export function isLlmAuthErrorCode(code?: string | null): boolean {
  return code === LLM_AUTH_ERROR_CODE;
}

/** The settings page that fixes a refused credential, or null for other errors. */
export function getAuthRecoveryPath(code?: string | null): string | null {
  if (!code) return null;
  return AUTH_RECOVERY_PATHS[code] ?? null;
}
