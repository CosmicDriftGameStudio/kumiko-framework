// Stripe plugin methods for the POST-tenant-resolution phase:
// createCheckoutSession, createPortalSession, resumeSubscription, setQuantities,
// cancelSubscription, retrieveSubscription and retrievePrices. The plan switch
// lives in plan-switch-session.ts.
//
// The plugin build (`feature.ts`) registers these as methods on
// `SubscriptionProviderPlugin`. Unlike verifyAndParseWebhook (= pre-tenant),
// they receive the full HandlerContext and resolve the Stripe client from
// the runtime at call time (using the audited api-key from system-secrets),
// rather than from a mount-time closure. Key rotation therefore works
// without a redeploy.
//
// **Type derivation:** method option shapes are derived **directly from the
// plugin contract** (`Parameters<NonNullable
// <SubscriptionProviderPlugin["...method"]>>[1]`). If Foundation extends the
// contract (for example, with a new optional field), the Stripe plugin detects
// it at TypeScript compile time rather than at runtime.

import {
  createTtlPriceCache,
  KNOWN_RECURRING_INTERVALS,
  type ProviderBillingSummary,
  type ProviderPrice,
  type ProviderSubscriptionSnapshot,
  type RecurringInterval,
  SubscriptionCancelTimings,
  type SubscriptionProviderPlugin,
  type TtlPriceCache,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import type Stripe from "stripe";
import type { StripeCtxRuntime } from "./runtime.ts";
import { isResourceMissingStripeError, mapStripeSubscriptionState } from "./verify-webhook.ts";

// Create a Stripe Checkout Session and return its hosted-page URL for the
// app builder to redirect the tenant admin. After checkout, Stripe sends
// `customer.subscription.created` with `metadata.tenantId`; the subsequent
// webhook uses it to resolve the tenant.

export type StripeCheckoutOptions = Parameters<
  NonNullable<SubscriptionProviderPlugin["createCheckoutSession"]>
>[1];

export type StripeCheckoutSessionRuntimeOptions = {
  /** Whether a mode:"payment" checkout gets a Stripe invoice. Default true.
   *  Never applied in mode:"subscription" — Stripe rejects invoice_creation there. */
  readonly paymentInvoiceCreation?: boolean;
  /** Shows Stripe's promotion-code field in checkout. Default false. */
  readonly allowPromotionCodes?: boolean;
  /** Requires company name and full billing address in checkout. Default false. */
  readonly requireCompanyDetails?: boolean;
  /** Clock for the trial-end floor. Default `Date.now`. */
  readonly now?: () => number;
};

// Stripe's own Locale union also accepts arbitrary strings, so the known set
// is spelled out here to pick a value Stripe actually renders.
const STRIPE_CHECKOUT_LOCALES = [
  "bg",
  "cs",
  "da",
  "de",
  "el",
  "en",
  "en-GB",
  "es",
  "es-419",
  "et",
  "fi",
  "fil",
  "fr",
  "fr-CA",
  "hr",
  "hu",
  "id",
  "it",
  "ja",
  "ko",
  "lt",
  "lv",
  "ms",
  "mt",
  "nb",
  "nl",
  "pl",
  "pt",
  "pt-BR",
  "ro",
  "ru",
  "sk",
  "sl",
  "sv",
  "th",
  "tr",
  "vi",
  "zh",
  "zh-HK",
  "zh-TW",
] as const satisfies readonly Stripe.Checkout.SessionCreateParams.Locale[];

// Stripe rejects custom_text.submit.message above 1200 characters.
const STRIPE_CUSTOM_TEXT_MAX_LENGTH = 1200;

export function mapAppLocaleToStripeLocale(
  locale: string,
): Stripe.Checkout.SessionCreateParams.Locale {
  const normalized = locale.replace("_", "-");
  const knownLocales: readonly string[] = STRIPE_CHECKOUT_LOCALES;
  const exact = knownLocales.find((known) => known.toLowerCase() === normalized.toLowerCase());
  if (exact) return exact;
  const language = normalized.split("-")[0]?.toLowerCase();
  return knownLocales.find((known) => known === language) ?? "auto";
}

// Stripe rejects a trial_end less than 48 hours ahead. A nearer end is raised to this floor
// (plus a margin for the request's travel time) so the buyer is charged later, never earlier.
const STRIPE_TRIAL_END_MIN_LEAD_MS = (48 * 60 + 5) * 60 * 1000;

function stripeTrialEndSeconds(trialEndsAtEpochMs: number, nowMs: number): number {
  return Math.ceil(Math.max(trialEndsAtEpochMs, nowMs + STRIPE_TRIAL_END_MIN_LEAD_MS) / 1000);
}

function isUnknownCustomerStripeError(
  error: unknown,
): error is Stripe.errors.StripeInvalidRequestError {
  return isResourceMissingStripeError(error) && error.param === "customer";
}

// Checkout carries the tax setting over to the subscription it creates. An existing customer's
// address and name must be updatable for tax, tax-id and company collection.
function taxAndCompanyParams({
  automaticTax,
  requireCompanyDetails,
  hasCustomer,
}: {
  readonly automaticTax: boolean;
  readonly requireCompanyDetails: boolean;
  readonly hasCustomer: boolean;
}): Partial<Stripe.Checkout.SessionCreateParams> {
  if (!automaticTax && !requireCompanyDetails) return {};
  return {
    ...(automaticTax && {
      automatic_tax: { enabled: true },
      tax_id_collection: { enabled: true },
    }),
    ...(requireCompanyDetails && {
      billing_address_collection: "required",
      name_collection: { business: { enabled: true, optional: false } },
    }),
    ...(hasCustomer && { customer_update: { address: "auto", name: "auto" } }),
  };
}

export function createStripeCheckoutSession(
  runtime: StripeCtxRuntime,
  {
    paymentInvoiceCreation = true,
    allowPromotionCodes = false,
    requireCompanyDetails = false,
    now = () => Date.now(),
  }: StripeCheckoutSessionRuntimeOptions = {},
) {
  const sessionParams = (
    options: StripeCheckoutOptions,
    providerCustomerId: string | undefined,
  ): Stripe.Checkout.SessionCreateParams => {
    const mode = options.mode ?? "subscription";
    const metadata = { tenantId: options.tenantId };
    const extraLineItems = (options.lineItems ?? []).map((item) => ({
      price: item.priceId,
      quantity: item.quantity,
    }));
    return {
      mode,
      line_items: [{ price: options.priceId, quantity: 1 }, ...extraLineItems],
      success_url: options.successUrl,
      cancel_url: options.cancelUrl,
      // Stripe rejects submit_type in subscription mode; the button reads "Subscribe" there anyway.
      ...(mode === "payment" && { submit_type: "pay" as const }),
      ...(allowPromotionCodes && { allow_promotion_codes: true }),
      ...taxAndCompanyParams({
        automaticTax: options.automaticTax === true,
        requireCompanyDetails,
        hasCustomer: Boolean(providerCustomerId),
      }),
      ...(options.locale && { locale: mapAppLocaleToStripeLocale(options.locale) }),
      ...(options.submitMessage && {
        custom_text: {
          submit: { message: options.submitMessage.slice(0, STRIPE_CUSTOM_TEXT_MAX_LENGTH) },
        },
      }),
      // subscription_data is subscription-mode-only (Stripe rejects it in payment-mode) — the
      // subsequent webhook reads metadata.tenantId off the subscription it creates. payment-mode
      // has no subscription, so tenantId travels via payment_intent_data.metadata instead.
      // invoice_creation is payment-mode-only for the same reason — Stripe rejects it in
      // subscription-mode, which invoices via the subscription itself.
      ...(mode === "subscription"
        ? {
            subscription_data: {
              metadata,
              ...(options.trialEndsAtEpochMs !== undefined && {
                trial_end: stripeTrialEndSeconds(options.trialEndsAtEpochMs, now()),
              }),
            },
          }
        : {
            // Session metadata too: a 100% promotion code completes without a PaymentIntent.
            metadata,
            payment_intent_data: { metadata },
            invoice_creation: { enabled: paymentInvoiceCreation },
            // Without a customer, Stripe's default "if_required" makes a guest
            // checkout when invoice_creation is off; the webhook then has no
            // customer id and drops the paid payment as ignored.
            ...(!providerCustomerId && { customer_creation: "always" as const }),
          }),
      ...(providerCustomerId && { customer: providerCustomerId }),
    };
  };

  return async (
    ctx: HandlerContext,
    options: StripeCheckoutOptions,
  ): Promise<{ url: string; providerCheckoutId: string }> => {
    // Invariant: without billing-live, no Stripe session may be created
    // (sk_test_-keys in production would otherwise create a test-mode checkout).
    // Throw before every Stripe call. The guard used to be provided by the
    // unmounted plugin; Stripe is now always mounted, so the
    // billing-live-config-key gates the write side.
    await runtime.assertBillingLive(ctx);
    const stripe = await runtime.clientForCtx(ctx);
    const createSession = (providerCustomerId: string | undefined) =>
      stripe.checkout.sessions.create(sessionParams(options, providerCustomerId));

    let session: Stripe.Checkout.Session;
    try {
      session = await createSession(options.providerCustomerId);
    } catch (error) {
      if (!options.providerCustomerId || !isUnknownCustomerStripeError(error)) throw error;
      // Stripe account switch (test -> live) or a customer deleted in the dashboard leaves a
      // stored customer id Stripe no longer knows; checkout creates a fresh customer instead.
      ctx.obs.log?.warn(
        "subscription-stripe: stored customer unknown to Stripe, retrying without it",
      );
      session = await createSession(undefined);
    }

    if (!session.url) {
      // Defensive: Stripe returns a hosted url for both modes today —
      // guards against future API drift.
      throw new Error("subscription-stripe: checkout.sessions.create returned no url");
    }
    return { url: session.url, providerCheckoutId: session.id };
  };
}

// =============================================================================
// createPortalSession
// =============================================================================
//
// Stripe Customer-Portal-Session — Tenant verwaltet seine subscription
// selbst (cancel, payment-method, invoice-history).

export type StripePortalOptions = Parameters<
  NonNullable<SubscriptionProviderPlugin["createPortalSession"]>
>[1];

export function createStripePortalSession(runtime: StripeCtxRuntime) {
  return async (ctx: HandlerContext, options: StripePortalOptions): Promise<{ url: string }> => {
    const stripe = await runtime.clientForCtx(ctx);
    try {
      const session = await stripe.billingPortal.sessions.create({
        customer: options.providerCustomerId,
        return_url: options.returnUrl,
      });
      return { url: session.url };
    } catch (error) {
      // A portal needs an existing customer, so unlike checkout there is no retry without one.
      if (!isUnknownCustomerStripeError(error)) throw error;
      throw new UnprocessableError("provider_customer_unknown", {
        i18nKey: "billing-foundation.errors.providerCustomerUnknown",
        message: `subscription-stripe: Stripe does not know customer "${options.providerCustomerId}" (account switch or customer deleted).`,
        cause: error,
      });
    }
  };
}

// =============================================================================
// resumeSubscription
// =============================================================================
//
// Takes back a period-end cancel; the following `customer.subscription.updated`
// carries cancel_at null, which the projection stores as "renews".

export function createStripeResumeSubscription(runtime: StripeCtxRuntime) {
  return async (
    ctx: HandlerContext,
    options: { readonly providerSubscriptionId: string },
  ): Promise<void> => {
    const stripe = await runtime.clientForCtx(ctx);
    await stripe.subscriptions.update(options.providerSubscriptionId, {
      cancel_at_period_end: false,
    });
  };
}

// =============================================================================
// setQuantities
// =============================================================================
//
// One subscriptions.update with every changed position, so Stripe books a single prorated
// invoice item set. The following `customer.subscription.updated` webhook projects the result.

export type StripeSetQuantitiesOptions = Parameters<
  NonNullable<SubscriptionProviderPlugin["setQuantities"]>
>[1];

export function planStripeItemChanges(
  existingItems: readonly Stripe.SubscriptionItem[],
  quantities: StripeSetQuantitiesOptions["quantities"],
): Stripe.SubscriptionUpdateParams.Item[] {
  return quantities.flatMap((target): Stripe.SubscriptionUpdateParams.Item[] => {
    const existing = existingItems.find((item) => item.price.id === target.priceId);
    if (!existing) {
      return target.quantity > 0 ? [{ price: target.priceId, quantity: target.quantity }] : [];
    }
    if (target.quantity === 0) return [{ id: existing.id, deleted: true }];
    if ((existing.quantity ?? 1) === target.quantity) return [];
    return [{ id: existing.id, quantity: target.quantity }];
  });
}

export function createStripeSetQuantities(runtime: StripeCtxRuntime) {
  return async (ctx: HandlerContext, options: StripeSetQuantitiesOptions): Promise<void> => {
    await runtime.assertBillingLive(ctx, "set-subscription-quantities");
    const stripe = await runtime.clientForCtx(ctx);
    const subscription = await stripe.subscriptions.retrieve(options.providerSubscriptionId);
    const items = planStripeItemChanges(subscription.items.data, options.quantities);
    // skip: the subscription already holds the target quantities
    if (items.length === 0) return;
    await stripe.subscriptions.update(options.providerSubscriptionId, {
      items,
      proration_behavior: "create_prorations",
    });
  };
}

// =============================================================================
// cancelSubscription
// =============================================================================
//
// Stripe sends `customer.subscription.updated` (period-end) or
// `customer.subscription.deleted` (immediately) afterwards — the state
// update runs through the normal webhook path. This only triggers the API call.

export type StripeCancelOptions = Parameters<
  NonNullable<SubscriptionProviderPlugin["cancelSubscription"]>
>[1];

export function createStripeCancelSubscription(runtime: StripeCtxRuntime) {
  return async (ctx: HandlerContext, options: StripeCancelOptions): Promise<void> => {
    const stripe = await runtime.clientForCtx(ctx);
    if (options.when === SubscriptionCancelTimings.periodEnd) {
      await stripe.subscriptions.update(options.providerSubscriptionId, {
        cancel_at_period_end: true,
      });
    } else {
      await stripe.subscriptions.cancel(options.providerSubscriptionId);
    }
  };
}

// =============================================================================
// retrieveSubscription — live provider-side snapshot for the
// sync-subscriptions backfill job
// =============================================================================
//
// Same status/tier/period-end/cancel_at mapping as verify-webhook.ts, via
// the shared mapStripeSubscriptionState — the sync path and the webhook path
// must never disagree on what a given Stripe subscription object means.

export type StripeRetrieveSubscriptionOptions = {
  readonly priceToTier: Readonly<Record<string, string>>;
};

export function createStripeRetrieveSubscription(
  runtime: StripeCtxRuntime,
  { priceToTier }: StripeRetrieveSubscriptionOptions,
) {
  return async (
    ctx: HandlerContext,
    providerSubscriptionId: string,
  ): Promise<ProviderSubscriptionSnapshot | null> => {
    const stripe = await runtime.clientForCtx(ctx);
    let subscription: Stripe.Subscription;
    try {
      subscription = await stripe.subscriptions.retrieve(providerSubscriptionId);
    } catch (error) {
      if (isResourceMissingStripeError(error)) return null;
      throw error;
    }

    const state = mapStripeSubscriptionState(subscription, priceToTier);
    if (!state) return null;

    return {
      providerCustomerId:
        typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer.id,
      providerSubscriptionId: subscription.id,
      ...state,
    };
  };
}

// =============================================================================
// retrievePrices — bulk price lookup for the billing-plans catalog
// =============================================================================

// stripe >= 22.5 widened Recurring.Interval to an open union; an interval Stripe adds later narrows to null here instead of widening ProviderPrice.
function isKnownRecurringInterval(interval: string | undefined): interval is RecurringInterval {
  return KNOWN_RECURRING_INTERVALS.some((known) => known === interval);
}

function mapStripePrice(price: Stripe.Price): ProviderPrice {
  const interval = price.recurring?.interval;
  const knownInterval = isKnownRecurringInterval(interval) ? interval : null;
  return {
    priceId: price.id,
    unitAmount: price.unit_amount,
    currency: price.currency,
    interval: knownInterval,
    // Kept consistent with `interval`: a count without an interval would read as a half-recurring price.
    intervalCount: knownInterval ? (price.recurring?.interval_count ?? null) : null,
    active: price.active,
    metadata: price.metadata ?? {},
  };
}

// A cache-hit skips clientForCtx entirely — no audited secret-read fires for
// requests the billing-plans catalog re-renders on every page load. Keyed by
// priceId alone: Stripe priceIds are account-wide unique. Failed lookups are
// never cached, so a transient Stripe outage self-heals on the next call.
export type StripePriceCache = TtlPriceCache<Stripe.Price>;

export type StripePriceCacheOptions = {
  readonly ttlMs?: number;
  readonly now?: () => number;
};

export function createStripePriceCache({
  ttlMs,
  now = () => Date.now(),
}: StripePriceCacheOptions = {}): StripePriceCache {
  return createTtlPriceCache<Stripe.Price>({ ttlMs, now });
}

/** Fills `cache` for every priceId not already resolved — the only place
 *  that ever calls `stripe.prices.retrieve`, shared by retrievePrices and
 *  createPlanSwitchSession so both benefit from the same TTL cache. */
export async function resolvePricesViaCache(
  runtime: StripeCtxRuntime,
  cache: StripePriceCache,
  ctx: HandlerContext,
  priceIds: readonly string[],
): Promise<void> {
  const misses = priceIds.filter((priceId) => cache.get(priceId) === undefined);
  // skip: every price is already cached, nothing to retrieve.
  if (misses.length === 0) return;
  const stripe = await runtime.clientForCtx(ctx);
  const settled = await Promise.allSettled(
    misses.map(async (priceId) => ({ priceId, price: await stripe.prices.retrieve(priceId) })),
  );
  for (const outcome of settled) {
    if (outcome.status === "fulfilled") {
      cache.set(outcome.value.priceId, outcome.value.price);
    } else {
      ctx.obs.log?.warn("subscription-stripe: prices.retrieve failed", {
        message: errorMessageOf(outcome.reason),
      });
    }
  }
}

export function createStripeRetrievePrices(runtime: StripeCtxRuntime, cache: StripePriceCache) {
  const warnedUnknownIntervalPriceIds = new Set<string>();
  return async (
    ctx: HandlerContext,
    priceIds: readonly string[],
  ): Promise<readonly ProviderPrice[]> => {
    await resolvePricesViaCache(runtime, cache, ctx, priceIds);
    return priceIds.flatMap((priceId) => {
      const price = cache.get(priceId);
      if (!price) return [];
      const mapped = mapStripePrice(price);
      const rawInterval = price.recurring?.interval;
      if (rawInterval && mapped.interval === null && !warnedUnknownIntervalPriceIds.has(priceId)) {
        warnedUnknownIntervalPriceIds.add(priceId);
        ctx.obs.log?.warn("subscription-stripe: price has an unknown recurring interval", {
          priceId,
          interval: rawInterval,
        });
      }
      return [mapped];
    });
  };
}

export function createStripeRetrieveBillingSummary(runtime: StripeCtxRuntime) {
  return async (
    ctx: HandlerContext,
    options: { readonly providerCustomerId: string; readonly providerSubscriptionId: string },
  ): Promise<ProviderBillingSummary> => {
    const stripe = await runtime.clientForCtx(ctx);
    // Settled one by one: a canceled subscription has no upcoming invoice, and one missing
    // detail must not hide the others.
    const [subscription, upcoming, invoices] = await Promise.allSettled([
      stripe.subscriptions.retrieve(options.providerSubscriptionId, {
        expand: ["default_payment_method", "customer.invoice_settings.default_payment_method"],
      }),
      stripe.invoices.createPreview({ subscription: options.providerSubscriptionId }),
      stripe.invoices.list({ customer: options.providerCustomerId, limit: 3 }),
    ]);
    const current = subscription.status === "fulfilled" ? subscription.value : undefined;
    // A canceled subscription has no preview, so that rejection is expected and stays quiet.
    const unexpected = [
      ["subscriptions.retrieve", subscription],
      ["invoices.createPreview", current?.status === "canceled" ? undefined : upcoming],
      ["invoices.list", invoices],
    ] as const;
    for (const [call, outcome] of unexpected) {
      if (outcome?.status !== "rejected") continue;
      ctx.obs.log?.warn(`subscription-stripe: ${call} failed`, {
        message: errorMessageOf(outcome.reason),
      });
    }
    const next = upcoming.status === "fulfilled" ? upcoming.value : undefined;
    const last =
      invoices.status === "fulfilled"
        ? invoices.value.data.find((invoice) => invoice.status !== "draft")
        : undefined;
    const method = current ? paymentMethodOf(current) : undefined;
    return {
      ...(current?.cancel_at_period_end === false &&
        next?.next_payment_attempt && {
          nextCharge: {
            amount: next.amount_due,
            currency: next.currency,
            atIso: isoFromSeconds(next.next_payment_attempt),
          },
        }),
      ...(method !== undefined && { paymentMethod: method }),
      ...(last && {
        lastInvoice: {
          atIso: isoFromSeconds(last.created),
          amount: last.amount_due,
          currency: last.currency,
          open: last.status === "open",
        },
      }),
      ...(current?.canceled_at && {
        cancellationReceivedAtIso: isoFromSeconds(current.canceled_at),
      }),
    };
  };
}

function isoFromSeconds(seconds: number): string {
  return Temporal.Instant.fromEpochMilliseconds(seconds * 1000).toString();
}

function paymentMethodOf(
  subscription: Stripe.Subscription,
): ProviderBillingSummary["paymentMethod"] {
  const { customer } = subscription;
  const method =
    subscription.default_payment_method ??
    (typeof customer !== "string" && !customer.deleted
      ? customer.invoice_settings.default_payment_method
      : null);
  if (!method || typeof method === "string") return undefined;
  if (method.card) return { brand: method.card.brand, last4: method.card.last4 };
  const last4 = method.sepa_debit?.last4;
  return last4 ? { brand: "SEPA", last4 } : undefined;
}
