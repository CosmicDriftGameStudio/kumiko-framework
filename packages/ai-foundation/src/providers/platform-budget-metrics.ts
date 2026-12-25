import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import type { MetricsHandle } from "@cosmicdrift/kumiko-types/observability";
import { FEATURE_NAME } from "../foundation-options.ts";

export const PLATFORM_BUDGET_CROSSED_METRIC = "platform_budget_crossed_total";
export const PLATFORM_BUDGET_BLOCKED_METRIC = "platform_budget_blocked_total";

export const BUDGET_THRESHOLDS = [
  { label: "80", percent: 80 },
  { label: "100", percent: 100 },
] as const;

export type BudgetThresholdLabel = (typeof BUDGET_THRESHOLDS)[number]["label"];

// Integer math: a float 0.8 * limit would misplace the edge for some limits.
export function crossedBudgetThresholds(
  before: number,
  after: number,
  limit: number,
): BudgetThresholdLabel[] {
  if (limit <= 0) return [];
  return BUDGET_THRESHOLDS.filter(
    ({ percent }) => before * 100 < percent * limit && after * 100 >= percent * limit,
  ).map(({ label }) => label);
}

// The observability members a handler and a job context share.
type MetricsContext = { readonly obs: Pick<HandlerContext["obs"], "log" | "metricsFor"> };

export function aiFoundationMetrics(ctx: MetricsContext): MetricsHandle {
  return ctx.obs.metricsFor(FEATURE_NAME);
}

// The metered call must never fail on an observability problem.
function safely(ctx: MetricsContext, emit: (metrics: MetricsHandle) => void): void {
  try {
    emit(aiFoundationMetrics(ctx));
  } catch (err) {
    ctx.obs.log.warn("ai-foundation: emitting platform budget metric threw", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function reportBudgetCrossings(
  ctx: MetricsContext,
  tenantId: string,
  before: number,
  after: number,
  limit: number,
): void {
  const crossed = crossedBudgetThresholds(before, after, limit);
  // skip: no threshold crossed by this call
  if (crossed.length === 0) return;
  safely(ctx, (metrics) => {
    for (const threshold of crossed) {
      metrics.inc(PLATFORM_BUDGET_CROSSED_METRIC, { tenant_id: tenantId, threshold });
    }
  });
}

export function reportBudgetBlocked(ctx: MetricsContext, tenantId: string): void {
  safely(ctx, (metrics) => metrics.inc(PLATFORM_BUDGET_BLOCKED_METRIC, { tenant_id: tenantId }));
}
