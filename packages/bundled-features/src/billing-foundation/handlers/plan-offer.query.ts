// plan-offer — the slice of billing-plans a "not in your plan" notice needs. Open to
// every signed-in member: someone who may not buy still learns which plan has the
// feature and what it costs, but nothing about the subscription.

import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { loadBillingPlansBase } from "../plan-catalog.ts";
import type { BillingPlanCatalog, PlanOffer, ResolvedBillingFoundationOptions } from "../types.ts";
import { resolveProviderPlans } from "./billing-plans.query.ts";

export function createPlanOfferQuery(
  options: ResolvedBillingFoundationOptions,
  catalog: BillingPlanCatalog,
) {
  return defineQueryHandler({
    name: "plan-offer",
    description:
      "Returns the caller's current plan name, each catalog plan with its live price, per feature whether that plan has it and from which plan on, and whether the caller may buy. No subscription data.",
    agent: { risk: "low" },
    schema: z.object({}).strict(),
    access: {
      openToAll: {
        reason:
          "plan names and list prices of the caller's own app, shown where a feature is locked",
      },
    },
    handler: async (_query, ctx): Promise<PlanOffer> => {
      const base = await loadBillingPlansBase(ctx, catalog, options.now);
      const result = await resolveProviderPlans(ctx, options, catalog, base);
      return {
        currentTierLabelKey: result.currentTier.labelKey,
        plans: result.plans.map(({ tier, labelKey, price }) => ({ tier, labelKey, price })),
        features: planFeatures(catalog, base.currentTierValue),
        canPurchase: result.canPurchase,
        ...(result.priceNoteKey !== undefined && { priceNoteKey: result.priceNoteKey }),
      };
    },
  });
}

function planFeatures(catalog: BillingPlanCatalog, currentTier: string): PlanOffer["features"] {
  const keysOf = (tier: string) => catalog.benefits(tier).map(({ labelKey }) => labelKey);
  const inPlan = new Set(keysOf(currentTier));
  const firstTier = new Map<string, string>();
  for (const tier of catalog.plans) {
    for (const key of keysOf(tier)) {
      if (!firstTier.has(key)) firstTier.set(key, tier);
    }
  }
  return [...firstTier].map(([labelKey, requiredTier]) => ({
    labelKey,
    requiredTier,
    inPlan: inPlan.has(labelKey),
  }));
}
