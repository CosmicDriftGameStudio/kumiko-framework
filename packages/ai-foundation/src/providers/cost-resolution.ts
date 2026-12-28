// Per-call cost resolution — turns one recorded ai-call event into a USD
// figure, or null when it genuinely can't be priced.

import { addUsage, computeCost, emptyUsage } from "./cost.ts";
import type { TokenUsage } from "./types.ts";

export type CostableAiCall = {
  readonly usage: TokenUsage | undefined;
  /** Model that actually answered — always preferred over requestedModel,
   *  since a routed/aliased swap must be priced (and reported) at what ran. */
  readonly respondedModel: string | undefined;
  readonly requestedModel: string | undefined;
  /** Provider-reported billed cost (e.g. OpenRouter). Depends on the routed
   *  upstream and can't be reconstructed from tokens — wins outright. */
  readonly reportedCostUsd: number | undefined;
  readonly createdAt: string;
};

/** Null means "not priceable" — caller must count this separately, never as $0. */
export function resolveAiCallCostUsd(call: CostableAiCall): number | null {
  if (call.reportedCostUsd !== undefined) return call.reportedCostUsd;

  const model = call.respondedModel ?? call.requestedModel;
  // Unknown usage is unknown cost: a failed call may still have been billed.
  if (!model || call.usage === undefined) return null;

  const usage = addUsage(emptyUsage(), call.usage);
  const cost = computeCost(usage, model, call.createdAt);
  return cost ? cost.totalCost : null;
}
