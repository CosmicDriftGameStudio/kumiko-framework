import {
  createBillingFoundationFeature,
  createContractTerminationRoutes,
  createSubscriptionWebhookRoute,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { createTierResolver } from "@cosmicdrift/kumiko-bundled-features/tier-engine";

// #region tier-resolver
const TIER_CAPS = { free: { seats: 1 }, pro: { seats: 25 } };
type Tier = keyof typeof TIER_CAPS;

const { resolveTier } = createTierResolver<Tier, { seats: number }>({
  capsForTier: (tier) => TIER_CAPS[tier],
  isTierName: (value): value is Tier => value in TIER_CAPS,
  defaultTier: "free",
});
// #endregion tier-resolver

export const billingFeature = createBillingFoundationFeature({
  // #region plan-catalog
  baseUrl: "https://app.example.com",
  catalog: {
    plans: ["pro"],
    tierLabelKey: (tier) => `plan.${tier}.label`,
    benefits: (tier) => [{ labelKey: `plan.${tier}.benefit.core` }],
    resolveCurrentTier: (db) => resolveTier(db),
    viewRoles: ["TenantAdmin"],
    successPath: "/billing-plans",
    cancelPath: "/billing-plans",
  },
  // #endregion plan-catalog
  consumerProtection: {
    termsTextBlock: "billing-terms",
    vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
    operatorEmail: "billing@example.com",
    legalLinks: {
      terms: "/legal/terms",
      withdrawal: "/legal/withdrawal",
      privacy: "/legal/privacy",
    },
    // #region provider-texts
    providerTexts: {
      paddle: {
        checkoutNote: {
          de: "Vertragspartner ist Paddle.",
          en: "Your contract partner is Paddle.",
        },
        vatNote: { de: "Paddle weist die Umsatzsteuer aus.", en: "Paddle charges the VAT." },
      },
    },
    // #endregion provider-texts
  },
});

export const billingRoutes = [
  createSubscriptionWebhookRoute(),
  ...createContractTerminationRoutes(),
];
