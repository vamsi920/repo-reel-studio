import type { RoutingTier } from "./types";

/**
 * The "hybrid" half of the router: a tiny LLM classifier consulted only when
 * the deterministic score is ambiguous. Bounded on every axis — timeout,
 * LRU cache, hourly call cap — and any failure simply defers to the scorer.
 */
// @spec MR-009 — Ambiguity classifier
export interface ClassifierTransport {
  classify: (text: string, signal: AbortSignal) => Promise<RoutingTier | null>;
}

export interface RoutingClassifier {
  classify: (text: string) => Promise<RoutingTier | null>;
}

export const CLASSIFIER_TIMEOUT_MS = 1500;
export const CLASSIFIER_MAX_CALLS_PER_HOUR = 20;
export const CLASSIFIER_CACHE_SIZE = 200;
export const CLASSIFIER_MAX_INPUT_CHARS = 2000;
const HOUR_MS = 60 * 60_000;

const FNV64_OFFSET = BigInt("0xcbf29ce484222325");
const FNV64_PRIME = BigInt("0x100000001b3");
const UINT64_MASK = BigInt("0xffffffffffffffff");

/**
 * 64-bit FNV-1a plus the input length: a stable cache key without retaining
 * the prompt itself. (32-bit djb2 is linear, so short edits such as "Ab" vs
 * "BA" collided and one prompt was answered from another's cache entry.)
 */
export function hashText(text: string): string {
  let hash = FNV64_OFFSET;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * FNV64_PRIME) & UINT64_MASK;
  }
  return `${text.length.toString(36)}.${hash.toString(36)}`;
}

export function createRoutingClassifier(
  transport: ClassifierTransport,
  options: {
    timeoutMs?: number;
    maxCallsPerHour?: number;
    cacheSize?: number;
    now?: () => number;
  } = {},
): RoutingClassifier {
  const timeoutMs = options.timeoutMs ?? CLASSIFIER_TIMEOUT_MS;
  const maxCalls = options.maxCallsPerHour ?? CLASSIFIER_MAX_CALLS_PER_HOUR;
  const cacheSize = options.cacheSize ?? CLASSIFIER_CACHE_SIZE;
  const now = options.now ?? Date.now;
  const cache = new Map<string, RoutingTier>();
  let calls: number[] = [];

  return {
    async classify(text) {
      const input = text.slice(0, CLASSIFIER_MAX_INPUT_CHARS);
      const key = hashText(input);
      const cached = cache.get(key);
      if (cached) {
        // Refresh LRU position.
        cache.delete(key);
        cache.set(key, cached);
        return cached;
      }

      const t = now();
      calls = calls.filter((c) => t - c < HOUR_MS);
      if (calls.length >= maxCalls) return null;
      calls.push(t);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const tier = await Promise.race([
          transport.classify(input, controller.signal),
          new Promise<null>((resolve) => {
            controller.signal.addEventListener("abort", () => resolve(null));
          }),
        ]);
        if (tier) {
          cache.set(key, tier);
          if (cache.size > cacheSize) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
          }
        }
        return tier;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Parses the classifier's one-word answer. */
export function parseClassifierLabel(raw: unknown): RoutingTier | null {
  if (typeof raw !== "string") return null;
  const label = raw.trim().toUpperCase();
  if (label.startsWith("LIGHT")) return "light";
  if (label.startsWith("STANDARD")) return "standard";
  if (label.startsWith("HEAVY") || label.startsWith("FRONTIER"))
    return "frontier";
  return null;
}
