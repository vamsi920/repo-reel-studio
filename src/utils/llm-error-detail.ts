import { I18nKey } from "#/i18n/declaration";

/**
 * Helpers for the raw litellm text an agent-server ConversationErrorEvent
 * carries in its `detail`. That text is a Python exception string, often with
 * the provider's response body as a bytes literal (`b'{\n  "error": ...}'`).
 */

const BILLING_EXHAUSTED_PATTERNS: readonly RegExp[] = [
  /["']?code["']?\s*:\s*402\b/i,
  /\b402\b[^\n]{0,40}payment required/i,
  /\bhttp(?:\s+status)?\s*402\b/i,
  /credits? (?:are|is|have been) (?:depleted|exhausted|used up)/i,
  /prepayment credits/i,
  /insufficient (?:credits|balance|funds|quota)/i,
  /billing (?:quota|limit)[^\n]{0,40}(?:exceeded|reached|exhausted)/i,
  /exceeded your current quota[^\n]{0,80}billing/i,
];

/** Whether the provider refused the call because its credits/billing ran out. */
export function isLlmBillingExhausted(detail: string | null | undefined) {
  if (!detail) return false;
  return BILLING_EXHAUSTED_PATTERNS.some((pattern) => pattern.test(detail));
}

/** A plain-language explanation for a raw LLM error, or null when unknown. */
export function getLlmErrorHintKey(
  detail: string | null | undefined,
): I18nKey | null {
  if (isLlmBillingExhausted(detail)) return I18nKey.ERROR$LLM_BILLING_EXHAUSTED;
  // What the agent-server says when the chat was deleted, e.g. in another tab.
  if (detail && /\binactive_service\b/.test(detail)) {
    return I18nKey.CONVERSATION$NOT_EXIST_OR_NO_PERMISSION;
  }
  return null;
}

const ESCAPES: Record<string, string> = {
  n: "\n",
  t: "\t",
  r: "",
  "'": "'",
  '"': '"',
  "\\": "\\",
};

function unescapePython(text: string): string {
  return text.replace(/\\(["'\\nrt])/g, (_, ch: string) => ESCAPES[ch]);
}

// b'...' or b"..." (the closing quote may be missing when the text was cut).
const BYTES_LITERAL = /\bb(['"])((?:\\.|(?!\1)[^\\])*)(?:\1|$)/g;

/**
 * Makes raw error text readable: unwraps Python bytes literals and turns
 * their `\n` / `\"` escapes into real characters. Everything else is kept.
 */
export function cleanRawErrorDetail(detail: string): string {
  return detail.replace(BYTES_LITERAL, (_, _quote: string, body: string) =>
    unescapePython(body),
  );
}
