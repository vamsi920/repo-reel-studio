import { normalizeSubject } from "#/lib/workspace-memory/write-gate";
import type { MemoryKind } from "#/lib/workspace-memory/types";

/**
 * Stable identity of a claim. Matches the write gate's dedupe key, so a
 * learning heard again maps onto the record it already produced.
 */
export function learningKey(
  kind: MemoryKind,
  subject: string,
  statement: string,
): string {
  return `${kind}|${normalizeSubject(subject)}|${statement
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()}`;
}

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "in",
  "on",
  "for",
  "and",
  "or",
  "is",
  "are",
  "be",
  "we",
  "you",
  "our",
  "this",
  "that",
  "it",
  "please",
  "always",
  "never",
  "don't",
  "do",
  "not",
  "any",
  "with",
  "from",
  "now",
]);

function meaningfulWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[`'"()[\]{}.,;:!?]/g, " ")
    .split(/\s+/)
    .filter((word) => word && !STOPWORDS.has(word));
}

/** A short, readable subject slug from the meaningful words of a sentence. */
export function subjectSlug(text: string, words = 4): string {
  return meaningfulWords(text).slice(0, words).join("-") || "general";
}

const RULE_WORDS = 5;

/**
 * The subject of a standing rule. Two rules with one subject replace each
 * other, so the words that do not fit are kept as a hash: "never merge to the
 * release branch without approval from QA" and "... from security" both stand.
 */
export function ruleSlug(text: string): string {
  const rest = meaningfulWords(text).slice(RULE_WORDS).join("-");
  const slug = subjectSlug(text, RULE_WORDS);
  if (!rest) return slug;
  let hash = 5381;
  for (let index = 0; index < rest.length; index += 1) {
    hash = (hash * 33 + rest.charCodeAt(index)) % 4_294_967_296;
  }
  return `${slug}~${hash.toString(36)}`;
}
