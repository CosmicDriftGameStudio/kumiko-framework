import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import {
  BillingPlanOfferPanel,
  BillingPlansPanel,
  BillingSubscriptionPanel,
} from "./billing-plans-panel.tsx";
import {
  BILLING_FOUNDATION_FEATURE,
  BILLING_PLAN_OFFER_PANEL_COMPONENT,
  BILLING_PLANS_PANEL_COMPONENT,
  BILLING_SUBSCRIPTION_PANEL_COMPONENT,
} from "./constants.ts";

export type BillingFoundationClientOptions = {
  readonly translations?: TranslationsByLocale;
};

export function billingFoundationClient(
  options?: BillingFoundationClientOptions,
): ClientFeatureDefinition {
  return {
    name: BILLING_FOUNDATION_FEATURE,
    extensionSectionComponents: {
      [BILLING_PLANS_PANEL_COMPONENT]: BillingPlansPanel,
      [BILLING_SUBSCRIPTION_PANEL_COMPONENT]: BillingSubscriptionPanel,
      [BILLING_PLAN_OFFER_PANEL_COMPONENT]: BillingPlanOfferPanel,
    },
    ...(options?.translations !== undefined && { translations: options.translations }),
  };
}
