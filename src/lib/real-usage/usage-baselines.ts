import type { LlmUsageSnapshot, RealUsageEvent } from "./types";

/**
 * The highest cumulative totals already recorded for each conversation.
 *
 * Metrics arrive as running totals, so recording one means knowing what was
 * recorded before it. That knowledge used to live in module memory only: after
 * every reload the first snapshot of an old conversation was diffed against
 * nothing and its whole history was recorded a second time.
 *
 * Read from localStorage on every call rather than cached, so a second tab
 * showing the same conversation sees what the first one recorded.
 */
const BASELINES_KEY = "neo-real-usage-baselines";

/** Oldest conversations drop off first; their recorded events still count. */
const MAX_BASELINES = 500;

export interface UsageBaseline {
  usage: LlmUsageSnapshot;
  cost: number | null;
}

type StoredBaseline = UsageBaseline & { at: number };
type BaselineMap = Record<string, StoredBaseline>;

/** Used only when localStorage is unavailable or full. */
let memory: BaselineMap = {};

function readAll(): BaselineMap {
  try {
    const raw = localStorage.getItem(BASELINES_KEY);
    const stored = raw ? (JSON.parse(raw) as BaselineMap) : {};
    return { ...memory, ...stored };
  } catch {
    return memory;
  }
}

export function readBaseline(conversationId: string): UsageBaseline | null {
  return readAll()[conversationId] ?? null;
}

export function writeBaseline(
  conversationId: string,
  baseline: UsageBaseline,
): void {
  const next = { ...readAll() };
  next[conversationId] = { ...baseline, at: Date.now() };
  const kept = Object.fromEntries(
    Object.entries(next)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, MAX_BASELINES),
  );
  try {
    localStorage.setItem(BASELINES_KEY, JSON.stringify(kept));
    memory = {};
  } catch {
    memory = kept;
  }
}

/** What a list of recorded events adds up to; null when there are none. */
export function sumEvents(
  events: readonly Pick<RealUsageEvent, "usage" | "costUsd">[],
): UsageBaseline | null {
  if (events.length === 0) return null;
  return events.reduce<UsageBaseline>(
    (sum, { usage, costUsd }) => ({
      usage: {
        promptTokens: sum.usage.promptTokens + usage.promptTokens,
        completionTokens: sum.usage.completionTokens + usage.completionTokens,
        cacheReadTokens: sum.usage.cacheReadTokens + usage.cacheReadTokens,
        cacheWriteTokens: sum.usage.cacheWriteTokens + usage.cacheWriteTokens,
      },
      cost: costUsd === null ? sum.cost : (sum.cost ?? 0) + costUsd,
    }),
    {
      usage: {
        promptTokens: 0,
        completionTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      cost: null,
    },
  );
}

/** The higher of two totals, field by field: a baseline never goes down. */
export function highest(a: UsageBaseline, b: UsageBaseline): UsageBaseline {
  return {
    usage: {
      promptTokens: Math.max(a.usage.promptTokens, b.usage.promptTokens),
      completionTokens: Math.max(
        a.usage.completionTokens,
        b.usage.completionTokens,
      ),
      cacheReadTokens: Math.max(
        a.usage.cacheReadTokens,
        b.usage.cacheReadTokens,
      ),
      cacheWriteTokens: Math.max(
        a.usage.cacheWriteTokens,
        b.usage.cacheWriteTokens,
      ),
    },
    cost:
      a.cost === null && b.cost === null
        ? null
        : Math.max(a.cost ?? 0, b.cost ?? 0),
  };
}

/** Test-only. */
export function resetUsageBaselines(): void {
  memory = {};
  try {
    localStorage.removeItem(BASELINES_KEY);
  } catch {
    // Nothing stored to clear.
  }
}
