// Cost estimation for AI calls.
//
// Why not read costs from the Anthropic dashboard:
//   1. Per-call feedback instead of a monthly aggregate: the cost diff of an
//      optimization is visible within minutes, not weeks.
//   2. It measures exactly the calls of this app instead of everything on the key.
//   3. It stays comparable if we switch to another provider (OpenAI, Ollama).
//
// Pricing is dated (PricingRow.validFrom) because historical AI-calls must
// keep costing what they actually cost when a rate changes later — resolution
// picks the newest row with validFrom <= the call's timestamp.

import type { TokenUsage } from "./types.ts";

// =============================================================================
// Pricing table — $ per 1M tokens
// =============================================================================
//
// Source: https://platform.claude.com/docs/en/about-claude/pricing. Cache pricing:
// cacheRead = 0.1x input unless the model row overrides it, cacheWrite = 1.25x
// input (5-minute ttl) vs. 2x (1-hour ttl) — we use 1.25 as a pragmatic default
// since ttl isn't set explicitly at build time.
//
// claude-haiku-5-5 stays unpriced: its rates jump for prompts over 100k tokens,
// and a single flat row would underprice those calls instead of showing them as
// unpriced.

export type PricingRow = {
  readonly model: string;
  readonly validFrom: string;
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
  /** cache-read factor of inputPerMillion, default 0.1. */
  readonly cacheReadFactor?: number;
  /** cache-write factor of inputPerMillion, default 1.25 (5min-ttl). */
  readonly cacheWriteFactor?: number;
};

export const ANTHROPIC_PRICING = [
  { model: "claude-opus-4-7", validFrom: "2026-05-01", inputPerMillion: 5, outputPerMillion: 25 },
  { model: "claude-sonnet-4-6", validFrom: "2026-05-01", inputPerMillion: 3, outputPerMillion: 15 },
  { model: "claude-haiku-4-5", validFrom: "2026-05-01", inputPerMillion: 1, outputPerMillion: 5 },
  { model: "claude-opus-4-8", validFrom: "2026-05-01", inputPerMillion: 5, outputPerMillion: 25 },
  { model: "claude-opus-5", validFrom: "2026-05-01", inputPerMillion: 5, outputPerMillion: 25 },
  { model: "claude-sonnet-5", validFrom: "2026-05-01", inputPerMillion: 2, outputPerMillion: 10 },
  { model: "claude-fable-5", validFrom: "2026-05-01", inputPerMillion: 10, outputPerMillion: 50 },
  {
    model: "claude-fable-5-1",
    validFrom: "2026-05-01",
    inputPerMillion: 10,
    outputPerMillion: 50,
    cacheReadFactor: 0.025,
  },
  {
    model: "claude-opus-5-5",
    validFrom: "2026-05-01",
    inputPerMillion: 4,
    outputPerMillion: 20,
    cacheReadFactor: 0.05,
  },
  {
    model: "claude-sonnet-5-5",
    validFrom: "2026-05-01",
    inputPerMillion: 2,
    outputPerMillion: 10,
    cacheReadFactor: 0.05,
  },
  {
    model: "claude-fable-5-2",
    validFrom: "2026-05-01",
    inputPerMillion: 8,
    outputPerMillion: 40,
    cacheReadFactor: 0.025,
  },
  {
    model: "claude-opus-5-6",
    validFrom: "2026-05-01",
    inputPerMillion: 4,
    outputPerMillion: 20,
    cacheReadFactor: 0.05,
  },
  {
    model: "claude-sonnet-5-6",
    validFrom: "2026-05-01",
    inputPerMillion: 2,
    outputPerMillion: 10,
    cacheReadFactor: 0.05,
  },
] as const satisfies readonly PricingRow[];

export type KnownModel = (typeof ANTHROPIC_PRICING)[number]["model"];

/** Exact literal guard: true only for the ids in the pricing table, not for aliases. */
export function isKnownModel(model: string): model is KnownModel {
  return ANTHROPIC_PRICING.some((row) => row.model === model);
}

/** Unlike the exact `isKnownModel`, also true for alias ids (dated snapshots, `anthropic/` prefix) that resolve to a pricing row. */
export function isPricedModel(model: string): boolean {
  return pricingModelCandidates(model).some((candidate) =>
    ANTHROPIC_PRICING.some((row) => row.model === candidate),
  );
}

// Only this prefix is known to route to the same Anthropic model; stripping
// any other (e.g. `openai/`) would price a foreign model with Anthropic rates.
const ANTHROPIC_ROUTE_PREFIX = "anthropic/";

/**
 * Anthropic returns dated snapshot ids (`claude-sonnet-4-6-20260615`); OpenRouter
 * prefixes with `anthropic/`. Pricing rows are aliases only — try exact, then
 * strip the `anthropic/` prefix, then strip `-YYYYMMDD`.
 */
function pricingModelCandidates(model: string): string[] {
  const out: string[] = [model];
  const bare = model.startsWith(ANTHROPIC_ROUTE_PREFIX)
    ? model.slice(ANTHROPIC_ROUTE_PREFIX.length)
    : model;
  if (bare !== model) out.push(bare);
  const undated = bare.replace(/-\d{8}$/, "");
  if (undated !== bare) out.push(undated);
  return out;
}

/** Newest row with validFrom <= at, or null if the model or time window is unpriced. */
export function resolvePricing(
  model: string,
  at: string,
  table: readonly PricingRow[] = ANTHROPIC_PRICING,
): PricingRow | null {
  const atMs = Date.parse(at);
  for (const candidate of pricingModelCandidates(model)) {
    let best: PricingRow | null = null;
    for (const row of table) {
      if (row.model !== candidate) continue;
      const validFromMs = Date.parse(row.validFrom);
      if (validFromMs > atMs) continue;
      if (!best || validFromMs > Date.parse(best.validFrom)) best = row;
    }
    if (best) return best;
  }
  return null;
}

// =============================================================================
// Aggregate usage over multiple calls
// =============================================================================

export type AggregateUsage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly cacheReadInputTokens: number;
  /** Number of calls aggregated here, for mean and per-call cost. */
  readonly callCount: number;
};

export function emptyUsage(): AggregateUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
    callCount: 0,
  };
}

export function addUsage(agg: AggregateUsage, usage: TokenUsage | undefined): AggregateUsage {
  if (!usage) return { ...agg, callCount: agg.callCount + 1 };
  return {
    inputTokens: agg.inputTokens + usage.inputTokens,
    outputTokens: agg.outputTokens + usage.outputTokens,
    cacheCreationInputTokens: agg.cacheCreationInputTokens + (usage.cacheCreationInputTokens ?? 0),
    cacheReadInputTokens: agg.cacheReadInputTokens + (usage.cacheReadInputTokens ?? 0),
    callCount: agg.callCount + 1,
  };
}

// =============================================================================
// Cost-Computation
// =============================================================================

export type CostBreakdown = {
  readonly inputCost: number;
  readonly outputCost: number;
  readonly cacheReadCost: number;
  readonly cacheWriteCost: number;
  readonly totalCost: number;
  readonly model: string;
  /** Savings from the cache: cacheRead tokens times the normal input rate
   *  minus the cacheRead rate actually paid. Feeds "without cache would have
   *  cost X more". */
  readonly cacheSavings: number;
};

/** Null means "no price known for this model at this time" — never fall back to $0, that would hide unpriced calls in a cost sum. */
export function computeCost(
  usage: AggregateUsage,
  model: string,
  at: string,
  table: readonly PricingRow[] = ANTHROPIC_PRICING,
): CostBreakdown | null {
  const pricing = resolvePricing(model, at, table);
  if (!pricing) return null;

  const cacheReadRate = pricing.inputPerMillion * (pricing.cacheReadFactor ?? 0.1);
  const cacheWriteRate = pricing.inputPerMillion * (pricing.cacheWriteFactor ?? 1.25);

  const inputCost = (usage.inputTokens / 1_000_000) * pricing.inputPerMillion;
  const outputCost = (usage.outputTokens / 1_000_000) * pricing.outputPerMillion;
  const cacheReadCost = (usage.cacheReadInputTokens / 1_000_000) * cacheReadRate;
  const cacheWriteCost = (usage.cacheCreationInputTokens / 1_000_000) * cacheWriteRate;
  const totalCost = inputCost + outputCost + cacheReadCost + cacheWriteCost;
  const wouldHaveBeen = (usage.cacheReadInputTokens / 1_000_000) * pricing.inputPerMillion;
  const cacheSavings = wouldHaveBeen - cacheReadCost;

  return {
    model,
    inputCost,
    outputCost,
    cacheReadCost,
    cacheWriteCost,
    totalCost,
    cacheSavings,
  };
}

// =============================================================================
// Human-readable report
// =============================================================================

export function formatCostReport(cost: CostBreakdown, usage: AggregateUsage): string {
  const lines: string[] = [];
  lines.push(`\nCost report (${cost.model}, ${usage.callCount} calls):`);
  lines.push(
    `  Input tokens:        ${formatTokens(usage.inputTokens).padStart(12)}  $${cost.inputCost.toFixed(4)}`,
  );
  if (usage.cacheReadInputTokens > 0) {
    lines.push(
      `  Cache-read tokens:   ${formatTokens(usage.cacheReadInputTokens).padStart(12)}  $${cost.cacheReadCost.toFixed(4)}   (saved $${cost.cacheSavings.toFixed(4)} vs no-cache)`,
    );
  }
  if (usage.cacheCreationInputTokens > 0) {
    lines.push(
      `  Cache-write tokens:  ${formatTokens(usage.cacheCreationInputTokens).padStart(12)}  $${cost.cacheWriteCost.toFixed(4)}`,
    );
  }
  lines.push(
    `  Output tokens:       ${formatTokens(usage.outputTokens).padStart(12)}  $${cost.outputCost.toFixed(4)}`,
  );
  lines.push(`  ─────────────────────────────────────────────────`);
  lines.push(
    `  TOTAL:               ${`(${usage.callCount} calls)`.padStart(12)}  $${cost.totalCost.toFixed(4)}`,
  );
  if (usage.callCount > 0) {
    lines.push(
      `  Per-call avg:                       $${(cost.totalCost / usage.callCount).toFixed(4)}`,
    );
  }
  return lines.join("\n");
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}
