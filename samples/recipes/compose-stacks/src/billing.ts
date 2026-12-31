// #region billing
import { aiAgentTenantDataFeature } from "@cosmicdrift/kumiko-ai-agent";
import { aiFoundationTenantDataFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { aiProviderOpenAICompatTenantDataFeature } from "@cosmicdrift/kumiko-ai-provider-openai-compat";
import { createFilesTenantDataFeature } from "@cosmicdrift/kumiko-bundled-features/files-tenant-data";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createTierResolver } from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import { composeSaasStack } from "@cosmicdrift/kumiko-dev-server/compose-stacks";
import { promptStoreTenantDataFeature } from "@cosmicdrift/kumiko-prompt-store";
import type { RunProdAppOptions } from "@cosmicdrift/kumiko-server-runtime";

// #region limits
const TIER_CAPS = { free: { seats: 1 }, pro: { seats: 25 } };
type Tier = keyof typeof TIER_CAPS;

// Reads the plan that a purchase stored.
const { resolveTier } = createTierResolver<Tier, { seats: number }>({
  capsForTier: (tier) => TIER_CAPS[tier],
  isTierName: (value): value is Tier => value in TIER_CAPS,
  defaultTier: "free",
});
// #endregion limits

export const billingFeatures = [
  ...composeSaasStack({
    billing: "stripe",
    tiers: {
      defaultTier: "free",
      tierMap: {
        free: { features: [], caps: TIER_CAPS.free },
        pro: { features: [], caps: TIER_CAPS.pro },
      },
    },
    billingFoundation: {
      baseUrl: "http://localhost:4173", // in production the public address of your app
      catalog: {
        plans: ["pro"],
        tierLabelKey: (tier) => `plan.${tier}.label`,
        benefits: (tier) => [{ labelKey: `plan.${tier}.benefit.core` }],
        resolveCurrentTier: (db) => resolveTier(db),
        viewRoles: ["TenantAdmin"],
        successPath: "/billing-plans",
        cancelPath: "/billing-plans",
      },
    },
  }),
  // Billing needs tenant-lifecycle, which deletes the data of a closed tenant.
  createTenantLifecycleFeature(),
  // They tell it how to delete the data of features a new app already has.
  aiFoundationTenantDataFeature,
  aiAgentTenantDataFeature,
  aiProviderOpenAICompatTenantDataFeature,
  promptStoreTenantDataFeature,
  createFilesTenantDataFeature(),
];

// #region price
export const billing: RunProdAppOptions["billing"] = {
  stripe: { priceToTier: { price_pro_monthly: "pro" } }, // your price id from Stripe
  defaultTier: "free",
};
// #endregion price
// #endregion billing
