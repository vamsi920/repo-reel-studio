/**
 * Small text helpers for Neo RAG: a stable content hash (so an unchanged
 * document is never re-embedded) and secret redaction (`redact.ts`, so a token
 * pasted into a doc never lands in the index, the embedding provider or an
 * answer).
 */

/** 64-bit FNV-1a as 16 hex chars. Not cryptographic; only a change detector. */
export function versionHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export { REDACTED, redactSecrets } from "./redact";
