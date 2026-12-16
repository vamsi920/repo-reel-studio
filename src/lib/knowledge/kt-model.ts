/**
 * Models the KT engine uses: the first for page generation and repository
 * Q&A, the light one for diagram repair and narration. Claude is the default
 * of the DeepWiki service too (vendor/deepwiki-open/api/providers.py), which
 * holds the key. Opus is left out on purpose: routing must not pick it just
 * because somebody saved an Opus profile for their chats.
 */
export const KT_LLM_PROVIDER = "anthropic";
export const KT_LLM_MODEL = "claude-sonnet-5-5";
export const KT_LLM_LIGHT_MODEL = "claude-haiku-5-5";
export const KT_CLAUDE_MODELS: readonly string[] = [
  KT_LLM_MODEL,
  KT_LLM_LIGHT_MODEL,
];
