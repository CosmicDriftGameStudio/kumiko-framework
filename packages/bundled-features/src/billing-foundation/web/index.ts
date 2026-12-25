// Public exports for the browser side of the billing-foundation feature.
// Consumed via `@cosmicdrift/kumiko-bundled-features/billing-foundation/web` —
// the server side (createBillingFoundationFeature) lives under
// `@cosmicdrift/kumiko-bundled-features/billing-foundation` and has no React deps.

export type {
  BillingPlanBenefit,
  BillingPlanCatalog,
  BillingPlansResult,
  BillingPlanView,
  LegalLinkSet,
  PlanOffer,
} from "../types.ts";
export { BillingPlansPanel } from "./billing-plans-panel.tsx";
export {
  CheckoutConsentDialog,
  type CheckoutConsentDialogProps,
  type CheckoutConsentPayload,
  CONSENT_TEXT_OUTDATED_CODE,
} from "./checkout-consent-dialog.tsx";
export { type BillingFoundationClientOptions, billingFoundationClient } from "./client-plugin.tsx";
export {
  BILLING_PLANS_SCREEN_ID,
  type BillingPlanAction,
  BillingPlanActions,
  SubscriptionFoundationHandlers,
  SubscriptionFoundationQueries,
  type SubscriptionStatus,
  SubscriptionStatuses,
} from "./constants.ts";
export {
  CONSENT_LOCALES,
  type ConsentLocale,
  resolveConsentLocale,
} from "./consumer-protection/consent-locale.ts";
export { PlanGate, type PlanGateProps } from "./plan-gate.tsx";
