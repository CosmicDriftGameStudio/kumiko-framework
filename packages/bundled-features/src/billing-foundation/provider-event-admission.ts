// Which provider events may touch a tenant's subscription: admission against the checkout ledger,
// the guard against a second provider subscription, and the clock skew limit on provider timestamps.

import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { findProviderPlugin } from "./checkout-core.ts";
import {
  findCheckoutOpened,
  type IgnoredEventReason,
  IgnoredEventReasons,
} from "./checkout-ledger.ts";
import {
  CHECKOUT_CONSENT_RECORDED_EVENT_QN,
  type CheckoutOpenedPayload,
  checkoutConsentRecordedPayloadSchema,
  SUBSCRIPTION_STATE_EVENT_QNS,
} from "./events.ts";
import type { SubscriptionView } from "./get-subscription-for-tenant.ts";
import type { ProcessEventPayload } from "./handlers/process-event.write.ts";
import {
  isSubscriptionBlockingCheckout,
  isSwitchableSubscriptionStatus,
  SubscriptionEventTypes,
} from "./web/constants.ts";

export type SubscriptionStreamEvent = Awaited<ReturnType<HandlerContext["events"]["load"]>>[number];

// A provider timestamp far in the future would make every later, genuine event look late.
const PROVIDER_EVENT_CLOCK_SKEW_SECONDS = 300;

export function clampProviderEventAt(
  payload: ProcessEventPayload,
  now: Temporal.Instant,
): ProcessEventPayload {
  if (payload.providerEventAtIso === undefined) return payload;
  const ceiling = now.add({ seconds: PROVIDER_EVENT_CLOCK_SKEW_SECONDS });
  return Temporal.Instant.compare(Temporal.Instant.from(payload.providerEventAtIso), ceiling) > 0
    ? { ...payload, providerEventAtIso: ceiling.toString() }
    : payload;
}

function isSameProviderSubscription(
  current: SubscriptionView,
  payload: ProcessEventPayload,
): boolean {
  return (
    current.providerName === payload.providerName &&
    current.providerSubscriptionId === payload.providerSubscriptionId
  );
}

// One subscription aggregate exists per tenant, but a tenant can legitimately hold two provider
// subscriptions over time (a stale `incomplete` one superseded by a fresh checkout). A late or
// retried event of the old subscription must not overwrite the row of the live one, so an event of a
// different provider subscription only replaces a row that no longer blocks a checkout. The exception
// is a `created` of a subscription that is itself live (a provider switch); a late `created` of a
// never-completed `incomplete` one stays stale, since delivery order is not guaranteed.
export function isStaleSubscriptionEvent(
  current: SubscriptionView | null,
  payload: ProcessEventPayload,
  now: Temporal.Instant,
): boolean {
  if (current === null) return false;
  if (isSameProviderSubscription(current, payload)) return false;
  if (!isSubscriptionBlockingCheckout(current, now)) return false;
  const supersedesCurrent =
    payload.type === SubscriptionEventTypes.created &&
    isSwitchableSubscriptionStatus(payload.status);
  return !supersedesCurrent;
}

type Admission =
  | { readonly admitted: true; readonly consentId?: string }
  | { readonly admitted: false; readonly reason: IgnoredEventReason; readonly retry?: true };

function isBoundToLedgerEntry(
  ctx: HandlerContext,
  entry: CheckoutOpenedPayload,
  payload: ProcessEventPayload,
): boolean {
  const plugin = findProviderPlugin(ctx, payload.providerName)?.plugin;
  return plugin?.priceToTier?.[entry.priceId] === payload.tier;
}

// A plan switch has no checkout of its own: its consent is the newest one recorded for the target
// tier, as long as no stored subscription event carries it yet. No window by state events: another
// state event (renewal, status change) may arrive between the consent and the tier change. The age
// limit keeps an abandoned consent from being attached to a portal switch months later.
const SWITCH_CONSENT_MAX_AGE_HOURS = 24;

function providerEventInstant(payload: ProcessEventPayload, now: Temporal.Instant) {
  const iso = clampProviderEventAt(payload, now).providerEventAtIso;
  return iso === undefined ? now : Temporal.Instant.from(iso);
}

function pendingSwitchConsentId(
  storedEvents: readonly SubscriptionStreamEvent[],
  payload: ProcessEventPayload,
  now: Temporal.Instant,
): string | undefined {
  const referenceAt = providerEventInstant(payload, now);
  const oldestAcceptedAt = referenceAt.subtract({ hours: SWITCH_CONSENT_MAX_AGE_HOURS });
  // Only subscription state events can carry a consent.
  const carried = new Set(
    storedEvents
      .filter((stored) => SUBSCRIPTION_STATE_EVENT_QNS.has(stored.type))
      .map((stored) => propertyOf(stored.payload, "consentId")),
  );
  for (const stored of storedEvents.toReversed()) {
    if (stored.type !== CHECKOUT_CONSENT_RECORDED_EVENT_QN) continue;
    if (Temporal.Instant.compare(stored.createdAt, oldestAcceptedAt) < 0) continue;
    const parsed = checkoutConsentRecordedPayloadSchema.safeParse(stored.payload);
    if (!parsed.success) continue;
    const consent = parsed.data;
    if (
      consent.mode === "subscription" &&
      consent.tier === payload.tier &&
      (consent.providerName === undefined || consent.providerName === payload.providerName) &&
      !carried.has(consent.consentId)
    ) {
      return consent.consentId;
    }
  }
  return undefined;
}

// A `created` that never comes (subscription from before the ledger, foreign custom_data, deleted
// subscription) would otherwise answer 503 until the provider gives up, and Stripe disables an
// endpoint that keeps failing. Only a young event may still be overtaken by its `created`.
// A provider that sends no event time (mollie) cannot be aged and keeps retrying.
const MISSING_SUBSCRIPTION_RETRY_WINDOW_MINUTES = 60;

function isWithinMissingSubscriptionRetryWindow(
  payload: ProcessEventPayload,
  now: Temporal.Instant,
): boolean {
  if (payload.providerEventAtIso === undefined) return true;
  const oldestRetriedAt = now.subtract({ minutes: MISSING_SUBSCRIPTION_RETRY_WINDOW_MINUTES });
  return Temporal.Instant.compare(providerEventInstant(payload, now), oldestRetriedAt) >= 0;
}

export function admitProviderEvent(
  ctx: HandlerContext,
  storedEvents: readonly SubscriptionStreamEvent[],
  current: SubscriptionView | null,
  payload: ProcessEventPayload,
  now: Temporal.Instant,
): Admission {
  const entry =
    payload.providerCheckoutId === undefined
      ? undefined
      : findCheckoutOpened(storedEvents, {
          providerName: payload.providerName,
          providerCheckoutId: payload.providerCheckoutId,
          mode: "subscription",
        });
  if (entry !== undefined && isBoundToLedgerEntry(ctx, entry, payload)) {
    return { admitted: true, ...(entry.consentId !== undefined && { consentId: entry.consentId }) };
  }
  if (payload.type === SubscriptionEventTypes.created) {
    return { admitted: false, reason: IgnoredEventReasons.checkoutNotInLedger };
  }
  // The provider does not guarantee order: an update that beats the `created` of its
  // subscription must be redelivered, not dropped.
  if (current === null) {
    return {
      admitted: false,
      reason: IgnoredEventReasons.subscriptionNotYetCreated,
      ...(isWithinMissingSubscriptionRetryWindow(payload, now) && { retry: true }),
    };
  }
  if (!isSameProviderSubscription(current, payload)) {
    return { admitted: false, reason: IgnoredEventReasons.foreignSubscription };
  }
  const switchConsentId =
    payload.type === SubscriptionEventTypes.updated && current.tier !== payload.tier
      ? pendingSwitchConsentId(storedEvents, payload, now)
      : undefined;
  return { admitted: true, ...(switchConsentId !== undefined && { consentId: switchConsentId }) };
}
