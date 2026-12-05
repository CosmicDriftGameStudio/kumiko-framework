// Domain events for subscription-foundation.
//
// **Pattern:** event-sourced — each provider webhook (after plugin
// verification) becomes a domain event on the subscription stream
// (= one stream per tenant via subscriptionAggregateId(tenantId)).
// The read model is an inline projection in the `subscriptions` table.
//
// Five fine-grained event types instead of a generic "webhook-received"
// bucket — events are business facts: future consumers (billing-history,
// accounting-export, churn-analytics) listen directly for the event type
// without a payload discriminator.

import { piiCiphertextMaxLengthFor } from "@cosmicdrift/kumiko-framework/crypto";
import * as z from "zod";
import { BILLING_FOUNDATION_FEATURE, SubscriptionStatuses } from "./web/constants.ts";
import { CONSENT_LOCALES } from "./web/consumer-protection/consent-locale.ts";

export const PROVIDER_ID_MAX_CHARS = 200;

// Aggregate type for the event store. One subscription per tenant is
// one stream; the subscriptionAggregateId helper provides the stream ID.
export const SUBSCRIPTION_AGGREGATE_TYPE = "subscription" as const;

// Event-name constants — short form (for r.defineEvent) and qualified
// FQN (for ctx.events.unsafeAppend and projection-apply keys).
export const SUBSCRIPTION_CREATED_EVENT_SHORT = "subscription-created" as const;
export const SUBSCRIPTION_UPDATED_EVENT_SHORT = "subscription-updated" as const;
export const SUBSCRIPTION_CANCELED_EVENT_SHORT = "subscription-canceled" as const;
export const INVOICE_PAID_EVENT_SHORT = "invoice-paid" as const;
export const INVOICE_PAYMENT_FAILED_EVENT_SHORT = "invoice-payment-failed" as const;

export const SUBSCRIPTION_CREATED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${SUBSCRIPTION_CREATED_EVENT_SHORT}` as const;
export const SUBSCRIPTION_UPDATED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${SUBSCRIPTION_UPDATED_EVENT_SHORT}` as const;
export const SUBSCRIPTION_CANCELED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${SUBSCRIPTION_CANCELED_EVENT_SHORT}` as const;
export const INVOICE_PAID_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${INVOICE_PAID_EVENT_SHORT}` as const;
export const INVOICE_PAYMENT_FAILED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${INVOICE_PAYMENT_FAILED_EVENT_SHORT}` as const;

// Events that set the subscription's state; late-event and pending-switch detection both stop at the newest one.
export const SUBSCRIPTION_STATE_EVENT_QNS: ReadonlySet<string> = new Set([
  SUBSCRIPTION_CREATED_EVENT_QN,
  SUBSCRIPTION_UPDATED_EVENT_QN,
  SUBSCRIPTION_CANCELED_EVENT_QN,
]);

// Status enum for event payloads (= the provider's subscription-state snapshot).
const statusEnum = z.enum([
  SubscriptionStatuses.active,
  SubscriptionStatuses.trialing,
  SubscriptionStatuses.pastDue,
  SubscriptionStatuses.canceled,
  SubscriptionStatuses.incomplete,
]);

// Stripe allows 20 items per subscription.
export const SUBSCRIPTION_ITEMS_MAX = 20;
export const subscriptionLineItemSchema = z.object({
  priceId: z.string().min(1).max(200),
  quantity: z.number().int().nonnegative(),
});
export const subscriptionItemsSchema = z
  .array(subscriptionLineItemSchema)
  .max(SUBSCRIPTION_ITEMS_MAX);

// Common payload — all five events carry the same subscription-state
// snapshot. The event type identifies what happened; the payload contains
// the resulting state.
// The raw provider event is deliberately not stored: it carries plaintext
// PII, and event headers cannot be crypto-shredded.
export const subscriptionEventPayloadSchema = z.object({
  providerName: z.string().min(1).max(50),
  // Ciphertext, not the raw id: the plaintext id is limited to PROVIDER_ID_MAX_CHARS.
  providerCustomerId: z.string().min(1).max(piiCiphertextMaxLengthFor(PROVIDER_ID_MAX_CHARS)),
  providerSubscriptionId: z.string().min(1).max(piiCiphertextMaxLengthFor(PROVIDER_ID_MAX_CHARS)),
  status: statusEnum,
  tier: z.string().min(1).max(50),
  currentPeriodEndIso: z.string().min(1),
  // Optional (not required): existing events (Mollie-style providers, or
  // events appended before this field existed) stay valid without an
  // upcaster. null = the subscription renews; undefined = the provider
  // doesn't report cancelAt at all — projection.ts tells the two apart.
  cancelAtIso: z.string().min(1).nullable().optional(),
  // Optional for the same reason as cancelAtIso: events stored before positions existed stay
  // valid, and undefined = the provider reports none, so the projection keeps its positions.
  items: subscriptionItemsSchema.optional(),
  consentId: z.string().min(1).max(100).optional(),
  // When the provider emitted the event; lets process-event drop late deliveries.
  providerEventAtIso: z.iso.datetime().optional(),
});
export type SubscriptionEventPayload = z.infer<typeof subscriptionEventPayloadSchema>;

// Header shape — persisted in the event store as event.metadata.headers
// (an open-shape JSONB column containing primitives only).
// Idempotency anchor: providerEventId is checked per provider before append
// to determine whether it has already been seen.
export type SubscriptionEventHeaders = {
  readonly providerEventId: string;
  readonly providerName: string;
};

// =============================================================================
// payment-received — one-off-payments (checkout mode "payment")
// =============================================================================
//
// Own aggregate-type + event, separate from the 5 subscription events above.
// A one-off-payment is not a subscription-state transition (no status/tier/
// currentPeriodEnd) — it materializes as its own `read_payments` row (one
// row per payment) via the payment-aggregate stream (one stream per tenant,
// see aggregate-id.ts).

export const PAYMENT_AGGREGATE_TYPE = "payment" as const;

export const PAYMENT_RECEIVED_EVENT_SHORT = "payment-received" as const;
export const PAYMENT_RECEIVED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${PAYMENT_RECEIVED_EVENT_SHORT}` as const;

export const paymentEventPayloadSchema = z.object({
  providerName: z.string().min(1).max(50),
  // Ciphertext, not the raw id (plaintext limit PROVIDER_ID_MAX_CHARS).
  providerCustomerId: z.string().min(1).max(piiCiphertextMaxLengthFor(PROVIDER_ID_MAX_CHARS)),
  priceId: z.string().min(1).max(200),
  // Optional so payloads stored before quantity existed still parse; absent = 1.
  quantity: z.number().int().positive().optional(),
  consentId: z.string().min(1).max(100).optional(),
});
export type PaymentEventPayload = z.infer<typeof paymentEventPayloadSchema>;

export type PaymentEventHeaders = {
  readonly providerEventId: string;
  readonly providerName: string;
  readonly providerCheckoutId?: string;
};

// =============================================================================
// checkout-opened — the server's checkout ledger
// =============================================================================
//
// Appended onto the subscription- or payment-stream (by checkout mode) right
// after the provider handed out a checkout. Webhooks are only accepted for
// checkouts listed here, so a checkout opened client-side (public provider
// tokens) cannot mint payments or subscriptions. No projection applies it.

export const CHECKOUT_OPENED_EVENT_SHORT = "checkout-opened" as const;
export const CHECKOUT_OPENED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${CHECKOUT_OPENED_EVENT_SHORT}` as const;

export const CHECKOUT_MODES = ["subscription", "payment"] as const;

export const checkoutOpenedPayloadSchema = z.object({
  providerName: z.string().min(1).max(50),
  providerCheckoutId: z.string().min(1).max(200),
  priceId: z.string().min(1).max(200),
  mode: z.enum(CHECKOUT_MODES),
  consentId: z.string().min(1).max(100).optional(),
});
export type CheckoutOpenedPayload = z.infer<typeof checkoutOpenedPayloadSchema>;

// =============================================================================
// plan-switch-requested — in-app plan switch in flight
// =============================================================================
//
// Appended onto the subscription stream when switch-plan applied a switch at the provider; the
// tier only changes once the provider's webhook arrives. No projection applies it. It blocks a
// second switch until a state event follows or the window runs out.

export const PLAN_SWITCH_REQUESTED_EVENT_SHORT = "plan-switch-requested" as const;
export const PLAN_SWITCH_REQUESTED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${PLAN_SWITCH_REQUESTED_EVENT_SHORT}` as const;

export const planSwitchRequestedPayloadSchema = z.object({
  tier: z.string().min(1).max(50),
  priceId: z.string().min(1).max(200),
  requestedAtIso: z.iso.datetime(),
});
export type PlanSwitchRequestedPayload = z.infer<typeof planSwitchRequestedPayloadSchema>;

// =============================================================================
// checkout-consent-recorded — consumer-protection consent
// =============================================================================
//
// Appended onto the subscription- or payment-stream (by checkout mode) after
// the provider handed out the checkout URL. No projection applies it. Carries
// no email or IP: the consenting user is identified by `actorUserId` only.

export const CHECKOUT_CONSENT_RECORDED_EVENT_SHORT = "checkout-consent-recorded" as const;
export const CHECKOUT_CONSENT_RECORDED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${CHECKOUT_CONSENT_RECORDED_EVENT_SHORT}` as const;

export const checkoutConsentRecordedPayloadSchema = z.object({
  consentId: z.string().min(1).max(100),
  mode: z.enum(["subscription", "payment"]),
  tier: z.string().min(1).max(50).nullable(),
  priceId: z.string().min(1).max(200),
  unitAmount: z.number().nullable(),
  currency: z.string().nullable(),
  interval: z.string().nullable(),
  intervalCount: z.number().nullable(),
  consentTextVersion: z.string().min(1).max(64),
  documentsAcknowledged: z.boolean().optional(),
  termsHash: z.string().length(64),
  termsTemplateVersion: z.number(),
  locale: z.string().min(2).max(35),
  actorUserId: z.string().min(1),
  providerName: z.string().min(1).max(100).optional(),
  itemLabelKey: z.string().min(1).max(200).optional(),
  itemLabelParams: z.record(z.string(), z.union([z.string().max(100), z.number()])).optional(),
  // Set for a charge on an already running contract (requireChargeConsent): no later
  // subscription event carries this consentId, so the consent event itself triggers the mail.
  isChargeOnRunningContract: z.boolean().optional(),
});
export type CheckoutConsentRecordedPayload = z.infer<typeof checkoutConsentRecordedPayloadSchema>;

// =============================================================================
// contract-confirmation-issued — § 312f confirmation mail sent
// =============================================================================
//
// Appended onto the stream that carries the consent, BEFORE the mail is
// handed to delivery: the append is the optimistic-concurrency guard that
// keeps a concurrent or replayed run from sending a second mail.

export const CONTRACT_CONFIRMATION_ISSUED_EVENT_SHORT = "contract-confirmation-issued" as const;
export const CONTRACT_CONFIRMATION_ISSUED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${CONTRACT_CONFIRMATION_ISSUED_EVENT_SHORT}` as const;

export const contractConfirmationIssuedPayloadSchema = z.object({
  consentId: z.string().min(1).max(100),
  issuedAtIso: z.string().min(1),
  locale: z.string().min(2).max(35),
  termsTemplateVersion: z.number(),
});
export type ContractConfirmationIssuedPayload = z.infer<
  typeof contractConfirmationIssuedPayloadSchema
>;

// =============================================================================
// contract-termination-requested / -unmatched — § 312k cancellation
// =============================================================================
//
// Payloads carry no name, email or reason: those only travel in the mails.
// `requested` goes onto the tenant's subscription stream; `unmatched` onto a
// system-tenant stream of its own, keyed by the request id.

export const CONTRACT_TERMINATION_DECLARATION_TYPES = ["termination", "withdrawal"] as const;
export type ContractTerminationDeclarationType =
  (typeof CONTRACT_TERMINATION_DECLARATION_TYPES)[number];
export const CONTRACT_TERMINATION_KINDS = ["ordinary", "extraordinary"] as const;
export type ContractTerminationKind = (typeof CONTRACT_TERMINATION_KINDS)[number];
export const CONTRACT_TERMINATION_CHANNELS = ["public", "account"] as const;
export const PROVIDER_CANCEL_OUTCOMES = ["period-end", "immediately", "none"] as const;
export type ProviderCancelOutcome = (typeof PROVIDER_CANCEL_OUTCOMES)[number];

export const CONTRACT_TERMINATION_REQUESTED_EVENT_SHORT = "contract-termination-requested" as const;
export const CONTRACT_TERMINATION_REQUESTED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${CONTRACT_TERMINATION_REQUESTED_EVENT_SHORT}` as const;

export const contractTerminationRequestedPayloadSchema = z.object({
  requestId: z.string().min(1).max(100),
  declarationType: z.enum(CONTRACT_TERMINATION_DECLARATION_TYPES),
  terminationKind: z.enum(CONTRACT_TERMINATION_KINDS),
  channel: z.enum(CONTRACT_TERMINATION_CHANNELS),
  receivedAtIso: z.string().min(1),
  effectiveAtIso: z.string().min(1).nullable(),
  providerCancel: z.enum(PROVIDER_CANCEL_OUTCOMES),
});
export type ContractTerminationRequestedPayload = z.infer<
  typeof contractTerminationRequestedPayloadSchema
>;

// A public declaration matched to this tenant. The provider cancel runs in a
// job triggered by this event, so the request itself only looks up and appends.
export const CONTRACT_TERMINATION_DECLARED_EVENT_SHORT = "contract-termination-declared" as const;
export const CONTRACT_TERMINATION_DECLARED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${CONTRACT_TERMINATION_DECLARED_EVENT_SHORT}` as const;

export const contractTerminationDeclaredPayloadSchema = z.object({
  requestId: z.string().min(1).max(100),
  declarationType: z.enum(CONTRACT_TERMINATION_DECLARATION_TYPES),
  terminationKind: z.enum(CONTRACT_TERMINATION_KINDS),
  receivedAtIso: z.string().min(1),
  locale: z.enum(CONSENT_LOCALES),
  // sha256 hex of the "this was not me" link token; events written before the
  // link existed carry none and cannot be revoked.
  revocationTokenHash: z.string().length(64).optional(),
});
export type ContractTerminationDeclaredPayload = z.infer<
  typeof contractTerminationDeclaredPayloadSchema
>;

// The mailbox owner took a public declaration back ("this was not me").
export const CONTRACT_TERMINATION_REVOKED_EVENT_SHORT = "contract-termination-revoked" as const;
export const CONTRACT_TERMINATION_REVOKED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${CONTRACT_TERMINATION_REVOKED_EVENT_SHORT}` as const;

export const contractTerminationRevokedPayloadSchema = z.object({
  requestId: z.string().min(1).max(100),
  revokedAtIso: z.string().min(1),
});
export type ContractTerminationRevokedPayload = z.infer<
  typeof contractTerminationRevokedPayloadSchema
>;

export const CONTRACT_TERMINATION_UNMATCHED_AGGREGATE_TYPE =
  "contract-termination-unmatched" as const;
export const CONTRACT_TERMINATION_UNMATCHED_EVENT_SHORT = "contract-termination-unmatched" as const;
export const CONTRACT_TERMINATION_UNMATCHED_EVENT_QN =
  `${BILLING_FOUNDATION_FEATURE}:event:${CONTRACT_TERMINATION_UNMATCHED_EVENT_SHORT}` as const;

export const contractTerminationUnmatchedPayloadSchema = z.object({
  requestId: z.string().min(1).max(100),
  declarationType: z.enum(CONTRACT_TERMINATION_DECLARATION_TYPES),
  terminationKind: z.enum(CONTRACT_TERMINATION_KINDS),
  channel: z.literal("public"),
  receivedAtIso: z.string().min(1),
  matchResult: z.enum(["none", "ambiguous"]),
});
export type ContractTerminationUnmatchedPayload = z.infer<
  typeof contractTerminationUnmatchedPayloadSchema
>;
