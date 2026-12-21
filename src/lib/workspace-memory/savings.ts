/**
 * Measured savings, not marketing numbers.
 *
 * Every context build records what it actually did: how many tokens of memory
 * existed, how many survived selection, how many survived compression, and how
 * many came back from cache instead of being rebuilt. Cost is derived from
 * those counts and published pricing, and is simply absent when the model's
 * pricing is unknown.
 *
 * "Avoided" here means exactly one thing: tokens that were dropped by
 * selection or compression between the raw candidate set and the block that
 * was actually sent. It is not a claim about what a different system would
 * have spent.
 */
import { lookupModelPricing, type ModelPricing } from "./model-pricing";

export interface SavingsSample {
  workspaceId: string;
  conversationId: string | null;
  at: string;
  /** Total tokens of all memory records considered. */
  candidateRawTokens: number;
  selectedTokensBeforeCompression: number;
  finalContextTokens: number;
  /** Non-zero only on a cache hit, where the block was reused verbatim. */
  cachedTokensReused: number;
  compressionRatio: number;
  model: string | null;
  fromCache: boolean;
}

export interface SavingsCost {
  /** Input cost of the context actually sent. */
  costWithOptimization: number | null;
  /** Input cost had the full candidate set been sent uncompressed. */
  costWithoutOptimization: number | null;
  estimatedCostAvoided: number | null;
}

export interface SavingsSummary {
  samples: number;
  tokensUsed: number;
  tokensAvoided: number;
  cachedTokensReused: number;
  cacheHitRate: number;
  averageCompressionRatio: number;
  retrievalCount: number;
  costWithOptimization: number | null;
  costWithoutOptimization: number | null;
  estimatedCostAvoided: number | null;
  /** True when at least one sample used a model with no published pricing. */
  hasUnpricedSamples: boolean;
}

export function tokensAvoided(sample: SavingsSample): number {
  return Math.max(0, sample.candidateRawTokens - sample.finalContextTokens);
}

export function estimateCostUsd(
  sample: SavingsSample,
  pricing: ModelPricing | null = lookupModelPricing(sample.model),
): SavingsCost {
  if (!pricing) {
    return {
      costWithOptimization: null,
      costWithoutOptimization: null,
      estimatedCostAvoided: null,
    };
  }

  const perToken = pricing.inputPerMTok / 1_000_000;
  // Cached context is re-sent, but at the cache-read rate rather than full price.
  const billedTokens = sample.fromCache
    ? sample.finalContextTokens *
      (pricing.cacheReadPerMTok / pricing.inputPerMTok)
    : sample.finalContextTokens;

  const costWithOptimization = billedTokens * perToken;
  const costWithoutOptimization = sample.candidateRawTokens * perToken;

  return {
    costWithOptimization,
    costWithoutOptimization,
    estimatedCostAvoided: Math.max(
      0,
      costWithoutOptimization - costWithOptimization,
    ),
  };
}

/** What a set of samples adds up to; the averages are kept as their sums. */
export interface SavingsTotals {
  samples: number;
  tokensUsed: number;
  tokensAvoided: number;
  cachedTokensReused: number;
  cacheHits: number;
  compressionRatioSum: number;
  /** Samples with a published price; only these are in the two costs. */
  pricedSamples: number;
  costWithOptimization: number;
  costWithoutOptimization: number;
}

const NO_SAVINGS: SavingsTotals = {
  samples: 0,
  tokensUsed: 0,
  tokensAvoided: 0,
  cachedTokensReused: 0,
  cacheHits: 0,
  compressionRatioSum: 0,
  pricedSamples: 0,
  costWithOptimization: 0,
  costWithoutOptimization: 0,
};

export function addSample(
  totals: SavingsTotals | undefined,
  sample: SavingsSample,
): SavingsTotals {
  const base = totals ?? NO_SAVINGS;
  const cost = estimateCostUsd(sample);
  return {
    samples: base.samples + 1,
    tokensUsed: base.tokensUsed + sample.finalContextTokens,
    tokensAvoided: base.tokensAvoided + tokensAvoided(sample),
    cachedTokensReused: base.cachedTokensReused + sample.cachedTokensReused,
    cacheHits: base.cacheHits + (sample.fromCache ? 1 : 0),
    compressionRatioSum: base.compressionRatioSum + sample.compressionRatio,
    pricedSamples:
      base.pricedSamples + (cost.costWithOptimization === null ? 0 : 1),
    costWithOptimization:
      base.costWithOptimization + (cost.costWithOptimization ?? 0),
    costWithoutOptimization:
      base.costWithoutOptimization + (cost.costWithoutOptimization ?? 0),
  };
}

function addTotals(a: SavingsTotals, b: SavingsTotals): SavingsTotals {
  return {
    samples: a.samples + b.samples,
    tokensUsed: a.tokensUsed + b.tokensUsed,
    tokensAvoided: a.tokensAvoided + b.tokensAvoided,
    cachedTokensReused: a.cachedTokensReused + b.cachedTokensReused,
    cacheHits: a.cacheHits + b.cacheHits,
    compressionRatioSum: a.compressionRatioSum + b.compressionRatioSum,
    pricedSamples: a.pricedSamples + b.pricedSamples,
    costWithOptimization: a.costWithOptimization + b.costWithOptimization,
    costWithoutOptimization:
      a.costWithoutOptimization + b.costWithoutOptimization,
  };
}

/**
 * @param evicted totals of samples that are no longer kept one by one; a
 *   sample is in `samples` or in here, never in both.
 */
export function aggregateSavings(
  samples: readonly SavingsSample[],
  evicted: readonly SavingsTotals[] = [],
): SavingsSummary {
  const totals = samples.reduce<SavingsTotals>(
    addSample,
    evicted.reduce(addTotals, NO_SAVINGS),
  );
  const count = totals.samples;
  const priced = totals.pricedSamples > 0;

  return {
    samples: count,
    tokensUsed: totals.tokensUsed,
    tokensAvoided: totals.tokensAvoided,
    cachedTokensReused: totals.cachedTokensReused,
    cacheHitRate: count > 0 ? totals.cacheHits / count : 0,
    averageCompressionRatio: count > 0 ? totals.compressionRatioSum / count : 0,
    retrievalCount: count,
    costWithOptimization: priced ? totals.costWithOptimization : null,
    costWithoutOptimization: priced ? totals.costWithoutOptimization : null,
    estimatedCostAvoided: priced
      ? Math.max(
          0,
          totals.costWithoutOptimization - totals.costWithOptimization,
        )
      : null,
    hasUnpricedSamples: totals.pricedSamples < count,
  };
}

/** The calendar month evicted samples are totalled under, in local time. */
export function savingsMonthKey(at: Date): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Filters to a calendar month for the monthly rollup, in the viewer's own time
 * zone: "this month" must not empty itself on the evening of the 31st.
 */
export function filterSamplesForMonth(
  samples: readonly SavingsSample[],
  year: number,
  /** Zero-based, matching `Date.getMonth`. */
  month: number,
): SavingsSample[] {
  return samples.filter((sample) => {
    const at = new Date(sample.at);
    return at.getFullYear() === year && at.getMonth() === month;
  });
}
