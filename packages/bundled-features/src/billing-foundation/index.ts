// Public API of the subscription-foundation bundled-feature.

export { paymentAggregateId, subscriptionAggregateId } from "./aggregate-id.ts";
export {
  type BillingInfo,
  type BillingInfoQueryDeps,
  createBillingInfoQueryConfig,
} from "./billing-info-query.ts";
export {
  type CancelSubscriptionForTenantInput,
  type CancelSubscriptionForTenantResult,
  cancelSubscriptionForTenant,
} from "./cancel-subscription-for-tenant.ts";
export {
  isBillingEnabled,
  type ResolvedProvider,
  resolveProviderPlugin,
} from "./checkout-core.ts";
export type { ConsumerAddressForm } from "./consumer-protection/address-form.ts";
export {
  type ChargeDetails,
  type ConsentPayload,
  consentPayloadSchema,
  type OrderItem,
  requireChargeConsent,
} from "./consumer-protection/consent-gate.ts";
export {
  type ContractTerminationRoutesOptions,
  createContractTerminationRoutes,
  terminationPagePath,
} from "./consumer-protection/termination-pages.ts";
export { paymentEntity, subscriptionEntity } from "./entities.ts";
export {
  INVOICE_PAID_EVENT_QN,
  INVOICE_PAID_EVENT_SHORT,
  INVOICE_PAYMENT_FAILED_EVENT_QN,
  INVOICE_PAYMENT_FAILED_EVENT_SHORT,
  PAYMENT_AGGREGATE_TYPE,
  PAYMENT_RECEIVED_EVENT_QN,
  PAYMENT_RECEIVED_EVENT_SHORT,
  type PaymentEventHeaders,
  type PaymentEventPayload,
  paymentEventPayloadSchema,
  SUBSCRIPTION_AGGREGATE_TYPE,
  SUBSCRIPTION_CANCELED_EVENT_QN,
  SUBSCRIPTION_CANCELED_EVENT_SHORT,
  SUBSCRIPTION_CREATED_EVENT_QN,
  SUBSCRIPTION_CREATED_EVENT_SHORT,
  SUBSCRIPTION_UPDATED_EVENT_QN,
  SUBSCRIPTION_UPDATED_EVENT_SHORT,
  type SubscriptionEventHeaders,
  type SubscriptionEventPayload,
  subscriptionEventPayloadSchema,
} from "./events.ts";
export { createBillingFoundationFeature } from "./feature.ts";
export { getSubscriptionForTenant, type SubscriptionView } from "./get-subscription-for-tenant.ts";
export { defineBillingPlanFit } from "./plan-fit.ts";
export { paymentsProjectionTable, subscriptionsProjectionTable } from "./projection.ts";
export { hasSeenProviderEvent } from "./provider-event-seen.ts";
export {
  createTtlPriceCache,
  parseStoredSecret,
  type TtlPriceCache,
  type TtlPriceCacheOptions,
  validateOneOffPriceIds,
} from "./provider-shared.ts";
export { billingPlansPanel, billingSplitPanels, createBillingPlansScreen } from "./screens.ts";
export {
  type SetSubscriptionQuantitiesInput,
  setSubscriptionQuantities,
} from "./set-subscription-quantities.ts";
export {
  createSubscriptionTierSync,
  effectiveTierFromSubscription,
  SUBSCRIPTION_WEBHOOK_PATH,
  type SubscriptionTierSyncDeps,
  type TierSyncResult,
} from "./subscription-tier-sync.ts";
export {
  type BillingFoundationOptions,
  type BillingPlanBenefit,
  type BillingPlanCatalog,
  type BillingPlanContactCard,
  type BillingPlanFit,
  type BillingPlanPrice,
  type BillingPlansResult,
  type BillingPlanView,
  type BillingProviderView,
  type ConsumerProtectionOptions,
  type DesiredQuantities,
  KNOWN_RECURRING_INTERVALS,
  type LegalLinkSet,
  type OneOffCheckoutRequest,
  type OneOffCheckoutVerdict,
  type PaymentEvent,
  type PlanOffer,
  type PlanSwitchPreview,
  type ProviderBillingSummary,
  type ProviderPrice,
  type ProviderSubscriptionSnapshot,
  type RecurringInterval,
  type SubscriptionEvent,
  type SubscriptionLineItem,
  type SubscriptionProviderPlugin,
} from "./types.ts";
export {
  BILLING_FOUNDATION_FEATURE,
  BILLING_PLANS_PANEL_COMPONENT,
  BILLING_PLANS_SCREEN_ID,
  type BillingEventKind,
  BillingEventKinds,
  type BillingPlanAction,
  BillingPlanActions,
  DEFAULT_PURCHASE_ROLES,
  isSwitchableSubscriptionStatus,
  isTerminalSubscriptionStatus,
  parseProviderConsentId,
  SUBSCRIPTION_PROVIDER_EXTENSION,
  type SubscriptionCancelTiming,
  SubscriptionCancelTimings,
  type SubscriptionEventType,
  SubscriptionEventTypes,
  SubscriptionFoundationHandlers,
  SubscriptionFoundationQueries,
  type SubscriptionStatus,
  SubscriptionStatuses,
} from "./web/constants.ts";
export {
  CONSENT_LOCALES,
  type ConsentLocale,
  resolveConsentLocale,
} from "./web/consumer-protection/consent-locale.ts";
export {
  createSubscriptionWebhookRoute,
  type SubscriptionWebhookRouteOptions,
} from "./webhook-handler.ts";
