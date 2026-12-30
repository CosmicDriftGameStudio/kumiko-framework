import { describe, expect, test } from "bun:test";
import {
  addUsage,
  type CostBreakdown,
  computeCost,
  emptyUsage,
  formatCostReport,
  isKnownModel,
  isPricedModel,
  type KnownModel,
  type PricingRow,
  resolvePricing,
} from "../cost.ts";
import { resolveAiCallCostUsd } from "../cost-resolution.ts";
import type { TokenUsage } from "../types.ts";

const AT = "2026-06-01T00:00:00.000Z";

function assertPriced(cost: CostBreakdown | null): CostBreakdown {
  if (!cost) throw new Error("expected a priced cost breakdown");
  return cost;
}

describe("isKnownModel", () => {
  test("true for a priced Anthropic model", () => {
    expect(isKnownModel("claude-sonnet-4-6")).toBe(true);
  });
  test("false for an unpriced model", () => {
    expect(isKnownModel("gpt-4")).toBe(false);
  });
  test("false for an alias id; it is only an exact literal guard", () => {
    expect(isKnownModel("claude-sonnet-4-6-20260615")).toBe(false);
  });
  test("KnownModel is the literal union and the guard narrows to it", () => {
    // @ts-expect-error a misspelled id is not a KnownModel
    const typo: KnownModel = "claude-sonett-4-6";
    expect<string>(typo).toBe("claude-sonett-4-6");

    const id: string = "claude-haiku-4-5";
    if (!isKnownModel(id)) throw new Error("expected a known model");
    const narrowed: KnownModel = id;
    expect(narrowed).toBe("claude-haiku-4-5");
  });
});

describe("isPricedModel", () => {
  test("true for exact, dated and anthropic-prefixed ids", () => {
    expect(isPricedModel("claude-sonnet-4-6")).toBe(true);
    expect(isPricedModel("claude-sonnet-4-6-20260615")).toBe(true);
    expect(isPricedModel("anthropic/claude-sonnet-4-6")).toBe(true);
  });
  test("false for foreign prefixes and unknown models", () => {
    expect(isPricedModel("openai/claude-sonnet-4-6")).toBe(false);
    expect(isPricedModel("gpt-4")).toBe(false);
  });
});

describe("resolvePricing provider prefix", () => {
  test("only the anthropic/ prefix is stripped", () => {
    expect(resolvePricing("openai/claude-sonnet-4-6", AT)).toBeNull();
    expect(resolvePricing("anthropic/claude-sonnet-4-6", AT)?.model).toBe("claude-sonnet-4-6");
    expect(resolvePricing("anthropic/claude-sonnet-4-6-20260615", AT)?.model).toBe(
      "claude-sonnet-4-6",
    );
  });
});

describe("emptyUsage", () => {
  test("is an all-zero aggregate", () => {
    expect(emptyUsage()).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
      callCount: 0,
    });
  });
});

describe("addUsage", () => {
  test("an undefined usage still counts the call, leaves tokens untouched", () => {
    const agg = addUsage(emptyUsage(), undefined);
    expect(agg).toEqual({ ...emptyUsage(), callCount: 1 });
  });

  test("sums every token field and increments callCount", () => {
    const usage: TokenUsage = {
      inputTokens: 100,
      outputTokens: 50,
      cacheCreationInputTokens: 10,
      cacheReadInputTokens: 5,
    };
    const agg = addUsage(addUsage(emptyUsage(), usage), usage);
    expect(agg).toEqual({
      inputTokens: 200,
      outputTokens: 100,
      cacheCreationInputTokens: 20,
      cacheReadInputTokens: 10,
      callCount: 2,
    });
  });

  test("missing optional cache fields default to 0", () => {
    const usage: TokenUsage = { inputTokens: 7, outputTokens: 3 };
    const agg = addUsage(emptyUsage(), usage);
    expect(agg.cacheCreationInputTokens).toBe(0);
    expect(agg.cacheReadInputTokens).toBe(0);
  });
});

describe("computeCost", () => {
  test("applies per-million rates and derives cache savings", () => {
    // sonnet: input $3/M, output $15/M, cacheRead 0.1x=$0.3/M, cacheWrite 1.25x=$3.75/M
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheCreationInputTokens: 1_000_000,
      cacheReadInputTokens: 1_000_000,
      callCount: 1,
    };
    const cost = assertPriced(computeCost(usage, "claude-sonnet-4-6", AT));
    expect(cost.inputCost).toBeCloseTo(3, 6);
    expect(cost.outputCost).toBeCloseTo(15, 6);
    expect(cost.cacheReadCost).toBeCloseTo(0.3, 6);
    expect(cost.cacheWriteCost).toBeCloseTo(3.75, 6);
    expect(cost.totalCost).toBeCloseTo(22.05, 6);
    // saved = full-input-rate on cache-read tokens minus what we paid: 3 - 0.3
    expect(cost.cacheSavings).toBeCloseTo(2.7, 6);
  });

  test("prices claude-sonnet-5-5 with its 0.05x cache-read rate", () => {
    // input $2/M, output $10/M, cacheRead 0.05x=$0.1/M, cacheWrite 1.25x=$2.5/M
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheCreationInputTokens: 1_000_000,
      cacheReadInputTokens: 1_000_000,
      callCount: 1,
    };
    const cost = assertPriced(computeCost(usage, "claude-sonnet-5-5", AT));
    expect(cost.cacheReadCost).toBeCloseTo(0.1, 6);
    expect(cost.cacheWriteCost).toBeCloseTo(2.5, 6);
    expect(cost.totalCost).toBeCloseTo(14.6, 6);
  });

  test.each([
    ["claude-opus-4-8", 5, 25, 0.5, 6.25],
    ["claude-opus-5", 5, 25, 0.5, 6.25],
    ["claude-fable-5", 10, 50, 1, 12.5],
    ["claude-fable-5-2", 8, 40, 0.2, 10],
    ["claude-opus-5-6", 4, 20, 0.2, 5],
    ["claude-sonnet-5-6", 2, 10, 0.1, 2.5],
  ])("prices %s as published", (model, input, output, cacheRead, cacheWrite) => {
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheCreationInputTokens: 1_000_000,
      cacheReadInputTokens: 1_000_000,
      callCount: 1,
    };
    const cost = assertPriced(computeCost(usage, model, AT));
    expect(cost.inputCost).toBeCloseTo(input, 6);
    expect(cost.outputCost).toBeCloseTo(output, 6);
    expect(cost.cacheReadCost).toBeCloseTo(cacheRead, 6);
    expect(cost.cacheWriteCost).toBeCloseTo(cacheWrite, 6);
  });

  test("a recorded claude-sonnet-5-5 call gets a costUsd instead of null", () => {
    const costUsd = resolveAiCallCostUsd({
      usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
      respondedModel: "claude-sonnet-5-5-20260915",
      requestedModel: "claude-sonnet-5-5",
      reportedCostUsd: undefined,
      createdAt: AT,
    });
    expect(costUsd).toBeCloseTo(3, 6);
  });

  test("a call without known usage has no price, never $0", () => {
    const costUsd = resolveAiCallCostUsd({
      usage: undefined,
      respondedModel: undefined,
      requestedModel: "claude-sonnet-4-6",
      reportedCostUsd: undefined,
      createdAt: AT,
    });
    expect(costUsd).toBeNull();
  });

  test("an unknown model returns null instead of a zero-cost breakdown", () => {
    const cost = computeCost({ ...emptyUsage(), inputTokens: 1_000_000 }, "mystery-model", AT);
    expect(cost).toBeNull();
  });

  test("prices Anthropic dated snapshot ids via alias rows", () => {
    const usage = { ...emptyUsage(), inputTokens: 1_000_000 };
    const cost = assertPriced(computeCost(usage, "claude-sonnet-4-6-20260615", AT));
    expect(cost.totalCost).toBeCloseTo(3, 6);
  });

  test("prices OpenRouter anthropic/ prefixed model ids", () => {
    const usage = { ...emptyUsage(), inputTokens: 1_000_000 };
    const cost = assertPriced(computeCost(usage, "anthropic/claude-sonnet-4-6", AT));
    expect(cost.totalCost).toBeCloseTo(3, 6);
  });

  test("picks the pricing row whose validFrom matches the call's timestamp across a date boundary", () => {
    const table: PricingRow[] = [
      { model: "test-model", validFrom: "2026-01-01", inputPerMillion: 1, outputPerMillion: 2 },
      { model: "test-model", validFrom: "2026-06-01", inputPerMillion: 10, outputPerMillion: 20 },
    ];
    const usage = { ...emptyUsage(), inputTokens: 1_000_000 };

    const before = assertPriced(
      computeCost(usage, "test-model", "2026-05-31T23:59:59.000Z", table),
    );
    expect(before.inputCost).toBeCloseTo(1, 6);

    const after = assertPriced(computeCost(usage, "test-model", "2026-06-01T00:00:00.000Z", table));
    expect(after.inputCost).toBeCloseTo(10, 6);

    expect(computeCost(usage, "test-model", "2025-12-31T23:59:59.000Z", table)).toBeNull();
  });

  test("prices claude-sonnet-5 at $2 input and $10 output per million from 2026-05-01", () => {
    const usage = { ...emptyUsage(), inputTokens: 1_000_000, outputTokens: 1_000_000 };
    const cost = assertPriced(computeCost(usage, "claude-sonnet-5", AT));
    expect(cost.totalCost).toBeCloseTo(12, 6);
    expect(computeCost(usage, "claude-sonnet-5", "2026-04-30T23:59:59.000Z")).toBeNull();
  });
});

describe("formatCostReport", () => {
  test("includes model, call count, total and per-call average", () => {
    const usage = { ...emptyUsage(), inputTokens: 1_000_000, callCount: 2 };
    const report = formatCostReport(
      assertPriced(computeCost(usage, "claude-sonnet-4-6", AT)),
      usage,
    );
    expect(report).toContain("claude-sonnet-4-6");
    expect(report).toContain("2 calls");
    expect(report).toContain("TOTAL");
    expect(report).toContain("Per-call avg");
  });

  test("omits cache lines when there are no cache tokens", () => {
    const usage = { ...emptyUsage(), inputTokens: 1000, callCount: 1 };
    const report = formatCostReport(
      assertPriced(computeCost(usage, "claude-sonnet-4-6", AT)),
      usage,
    );
    expect(report).not.toContain("Cache-read");
    expect(report).not.toContain("Cache-write");
  });

  test("shows the cache-read line (with savings) when cache was hit", () => {
    const usage = { ...emptyUsage(), cacheReadInputTokens: 1_000_000, callCount: 1 };
    const report = formatCostReport(
      assertPriced(computeCost(usage, "claude-sonnet-4-6", AT)),
      usage,
    );
    expect(report).toContain("Cache-read");
    expect(report).toContain("saved");
  });
});
