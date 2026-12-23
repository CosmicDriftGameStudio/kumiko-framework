// Unit tests for the Stripe plugin methods (createCheckoutSession,
// createPortalSession, cancelSubscription). Stripe SDK calls are mocked via
// spyOn—we test our mapping logic (arguments sent to Stripe and response
// parsing), NOT Stripe itself.
//
// **Runtime wrapper:** the methods now take a StripeCtxRuntime
// (resolves the client and billing-live state from ctx), not a raw
// Stripe client. `ctxRuntime(stripe, billingLive)` builds a test runtime
// that returns the spied client—the actual resolution logic is tested in
// runtime.test.ts.

import { describe, expect, mock, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { SubscriptionCancelTimings } from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import {
  ConflictError,
  FeatureDisabledError,
  UnprocessableError,
} from "@cosmicdrift/kumiko-framework/errors";
import Stripe from "stripe";
import { SUBSCRIPTION_STRIPE_FEATURE } from "../constants.ts";
import { createStripePlanSwitchSession } from "../plan-switch-session.ts";
import {
  createStripeCancelSubscription,
  createStripeCheckoutSession,
  createStripePortalSession,
  createStripePriceCache,
  createStripeRetrievePrices,
  createStripeRetrieveSubscription,
} from "../plugin-methods.ts";
import type { StripeCtxRuntime } from "../runtime.ts";

const TEST_API_KEY = "sk_test_dummy";

type DeepPartial<T> = { [K in keyof T]?: DeepPartial<T[K]> };

// Minimal fixtures stand in for the full Stripe objects; the single assertion lives at this mock edge.
function stripeMockResult<T>(partial: DeepPartial<T>): Stripe.Response<T> {
  return { ...partial, lastResponse: {} } as Stripe.Response<T>;
}

function buildStripe(): Stripe {
  return new Stripe(TEST_API_KEY);
}

/** Test runtime: returns the spied client and a billing-live gate
 *  that allows the call by default. */
function ctxRuntime(stripe: Stripe, billingLive = true): StripeCtxRuntime {
  return {
    clientForCtx: async () => stripe,
    assertBillingLive: async (_ctx, handlerName = "create-checkout-session") => {
      if (!billingLive) {
        throw new FeatureDisabledError(SUBSCRIPTION_STRIPE_FEATURE, handlerName);
      }
    },
    isBillingEnabled: async () => billingLive,
  };
}

const stubCtx = { obs: { log: { warn() {} } } } as unknown as HandlerContext;

// =============================================================================
// createCheckoutSession
// =============================================================================

type CheckoutConfig = Parameters<typeof createStripeCheckoutSession>[1];
type CheckoutOptions = Parameters<ReturnType<typeof createStripeCheckoutSession>>[1];

const REDIRECTS = {
  successUrl: "https://example.com/success",
  cancelUrl: "https://example.com/cancel",
};
const SHORT_REDIRECTS = { successUrl: "https://x/s", cancelUrl: "https://x/c" };

function checkoutSetup(
  config?: CheckoutConfig,
  session: DeepPartial<Stripe.Checkout.Session> = { url: "https://x" },
  billingLive = true,
) {
  const stripe = buildStripe();
  const createMock = spyOn(stripe.checkout.sessions, "create").mockResolvedValue(
    stripeMockResult<Stripe.Checkout.Session>(session),
  );
  const checkout = createStripeCheckoutSession(ctxRuntime(stripe, billingLive), config);
  const run = (options: Partial<CheckoutOptions> = {}) =>
    checkout(stubCtx, {
      priceId: "price_x",
      tenantId: "tenant-1",
      ...SHORT_REDIRECTS,
      ...options,
    });
  return { createMock, run };
}

function resourceMissing(param: string, message = "No such customer: 'cus_stale'") {
  return new Stripe.errors.StripeInvalidRequestError({
    type: "invalid_request_error",
    code: "resource_missing",
    param,
    message,
  });
}

describe("createStripeCheckoutSession", () => {
  test("calls stripe.checkout.sessions.create with mode=subscription + tenant metadata", async () => {
    const { createMock, run } = checkoutSetup(undefined, {
      id: "cs_test_sub",
      url: "https://checkout.stripe.com/c/pay/test",
    });

    const result = await run({
      priceId: "price_pro_monthly",
      tenantId: "tenant-001",
      ...REDIRECTS,
    });

    expect(result).toEqual({
      url: "https://checkout.stripe.com/c/pay/test",
      providerCheckoutId: "cs_test_sub",
    });
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock).toHaveBeenCalledWith({
      mode: "subscription",
      line_items: [{ price: "price_pro_monthly", quantity: 1 }],
      success_url: "https://example.com/success",
      cancel_url: "https://example.com/cancel",
      // Drift-Pin: metadata.tenantId MUST LAND on the subscription, NOT
      // directly on the checkout session; otherwise verifyAndParse-
      // Webhook cannot resolve the tenant in the subsequent webhook.
      subscription_data: {
        metadata: { tenantId: "tenant-001" },
      },
    });
  });

  async function createdParams(options: Partial<CheckoutOptions>) {
    const { createMock, run } = checkoutSetup();
    await run(options);
    return createMock.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams; // @cast-boundary test-mock
  }

  test("maps app locale: region falls back to language, unknown → auto, none → omitted", async () => {
    expect((await createdParams({ locale: "de-AT" })).locale).toBe("de");
    expect((await createdParams({ locale: "en-GB" })).locale).toBe("en-GB");
    expect((await createdParams({ locale: "xx" })).locale).toBe("auto");
    expect(await createdParams({})).not.toHaveProperty("locale");
  });

  test("submitMessage lands in custom_text.submit.message, capped at 1200 chars", async () => {
    const short = await createdParams({ submitMessage: "Zahlungspflichtig bestellen" });
    expect(short.custom_text).toEqual({ submit: { message: "Zahlungspflichtig bestellen" } });
    const long = await createdParams({ submitMessage: "a".repeat(1500) });
    expect(long.custom_text?.submit).toEqual({ message: "a".repeat(1200) });
    expect(await createdParams({})).not.toHaveProperty("custom_text");
  });

  test("only tenantId rides on subscription_data (subscription) / payment_intent_data (payment)", async () => {
    const subscription = await createdParams({});
    expect(subscription).not.toHaveProperty("submit_type");
    expect(subscription.subscription_data?.metadata).toEqual({ tenantId: "tenant-1" });
    const payment = await createdParams({ mode: "payment" });
    expect(payment.submit_type).toBe("pay");
    expect(payment.payment_intent_data?.metadata).toEqual({ tenantId: "tenant-1" });
    expect(payment).not.toHaveProperty("subscription_data");
  });

  test("throws FeatureDisabledError and does NOT call Stripe when billing-live is off", async () => {
    const { createMock, run } = checkoutSetup(undefined, undefined, false);

    await expect(run()).rejects.toBeInstanceOf(FeatureDisabledError);
    // No Stripe call—the gate runs BEFORE any session is created.
    expect(createMock).not.toHaveBeenCalled();
  });

  test("passes existing customer-id when set (plan switch flow)", async () => {
    const { createMock, run } = checkoutSetup();

    await run({ tenantId: "tenant-002", providerCustomerId: "cus_existing_123" });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_existing_123" }),
    );
  });

  test("mode='payment': calls stripe.checkout.sessions.create with mode=payment + payment_intent_data.metadata (NO subscription_data)", async () => {
    const { createMock, run } = checkoutSetup(undefined, {
      id: "cs_test_topup",
      url: "https://checkout.stripe.com/c/pay/topup",
    });

    const result = await run({
      priceId: "price_credits_topup",
      tenantId: "tenant-003",
      ...REDIRECTS,
      mode: "payment",
    });

    expect(result).toEqual({
      url: "https://checkout.stripe.com/c/pay/topup",
      providerCheckoutId: "cs_test_topup",
    });
    expect(createMock).toHaveBeenCalledWith({
      mode: "payment",
      line_items: [{ price: "price_credits_topup", quantity: 1 }],
      success_url: "https://example.com/success",
      cancel_url: "https://example.com/cancel",
      submit_type: "pay",
      // Drift-Pin: payment-mode carries tenantId via payment_intent_data and session metadata,
      // NOT subscription_data — Stripe rejects subscription_data outside
      // subscription-mode.
      metadata: { tenantId: "tenant-003" },
      payment_intent_data: {
        metadata: { tenantId: "tenant-003" },
      },
      // Default-on: without the runtime option, mode:"payment" gets a
      // Stripe invoice.
      invoice_creation: { enabled: true },
      // Guest checkouts would leave the webhook without a customer id.
      customer_creation: "always",
    });
  });

  test("allowPromotionCodes:true: checkout shows the promotion-code field", async () => {
    const { createMock, run } = checkoutSetup({ allowPromotionCodes: true });

    await run({ priceId: "price_team", tenantId: "tenant-004" });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ allow_promotion_codes: true }),
    );
  });

  test("allowPromotionCodes:true in mode='payment': promotion-code field next to payment_intent_data and invoice_creation", async () => {
    const { createMock, run } = checkoutSetup({ allowPromotionCodes: true });

    await run({ priceId: "price_once", tenantId: "tenant-005", mode: "payment" });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "payment",
        allow_promotion_codes: true,
        payment_intent_data: { metadata: { tenantId: "tenant-005" } },
        invoice_creation: { enabled: true },
      }),
    );
  });

  test("mode='payment' sets tenantId on the session metadata too", async () => {
    const { createMock, run } = checkoutSetup();

    await run({ priceId: "price_once", tenantId: "tenant-meta", mode: "payment" });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { tenantId: "tenant-meta" } }),
    );
  });

  test("default: no allow_promotion_codes in the session params", async () => {
    expect(await createdParams({})).not.toHaveProperty("allow_promotion_codes");
  });

  test("requireCompanyDetails: company name and full address are mandatory, an existing customer is updated", async () => {
    const required = checkoutSetup({ requireCompanyDetails: true });
    const plain = checkoutSetup();

    await required.run();
    await required.run({ providerCustomerId: "cus_existing" });
    await plain.run();

    const companyFields = {
      billing_address_collection: "required",
      name_collection: { business: { enabled: true, optional: false } },
    };
    const [fresh, existing] = required.createMock.mock.calls;
    expect(fresh?.[0]).toMatchObject(companyFields);
    expect(fresh?.[0]).not.toHaveProperty("customer_update");
    expect(existing?.[0]).toMatchObject({
      ...companyFields,
      customer_update: { address: "auto", name: "auto" },
    });
    expect(plain.createMock.mock.calls[0]?.[0]).not.toHaveProperty("billing_address_collection");
    expect(plain.createMock.mock.calls[0]?.[0]).not.toHaveProperty("name_collection");
  });

  test("mode='payment' + paymentInvoiceCreation:false: invoice_creation.enabled is false", async () => {
    const { createMock, run } = checkoutSetup({ paymentInvoiceCreation: false });

    await run({ priceId: "price_credits_topup", tenantId: "tenant-003", mode: "payment" });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ invoice_creation: { enabled: false } }),
    );
  });

  test("mode='subscription': NEVER invoice_creation — Stripe rejects it outside payment mode", async () => {
    expect(await createdParams({ mode: "subscription" })).not.toHaveProperty("invoice_creation");
  });

  test("mode omitted defaults to 'subscription' (regression pin for existing callers)", async () => {
    const { createMock, run } = checkoutSetup();

    await run({ tenantId: "tenant-004" });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "subscription", subscription_data: expect.anything() }),
    );
  });

  describe("trialEndsAtEpochMs", () => {
    const NOW_MS = Date.UTC(2027, 0, 10, 12, 0, 0);
    const HOUR_MS = 60 * 60 * 1000;

    async function createSession(options: Partial<CheckoutOptions>) {
      const { createMock, run } = checkoutSetup({ now: () => NOW_MS });
      await run({ tenantId: "tenant-trial", ...options });
      return createMock;
    }

    const subscriptionData = (extra: Record<string, unknown> = {}) =>
      expect.objectContaining({
        subscription_data: { metadata: { tenantId: "tenant-trial" }, ...extra },
      });

    test("lands as trial_end in whole seconds, rounded up", async () => {
      const endsAt = NOW_MS + 27 * 24 * HOUR_MS + 400;
      const createMock = await createSession({ trialEndsAtEpochMs: endsAt });
      expect(createMock).toHaveBeenCalledWith(
        subscriptionData({ trial_end: Math.ceil(endsAt / 1000) }),
      );
    });

    test("an end 47 hours ahead is raised to 48 hours plus 5 minutes", async () => {
      const createMock = await createSession({ trialEndsAtEpochMs: NOW_MS + 47 * HOUR_MS });
      const raisedMs = NOW_MS + 48 * HOUR_MS + 5 * 60 * 1000;
      expect(raisedMs).toBeGreaterThan(NOW_MS + 48 * HOUR_MS);
      expect(createMock).toHaveBeenCalledWith(subscriptionData({ trial_end: raisedMs / 1000 }));
    });

    test("without a value the field is absent", async () => {
      const createMock = await createSession({});
      expect(createMock).toHaveBeenCalledWith(subscriptionData());
      expect(createMock.mock.calls[0]?.[0]).not.toHaveProperty("subscription_data.trial_end");
    });

    test("mode payment never carries it", async () => {
      const createMock = await createSession({
        mode: "payment",
        trialEndsAtEpochMs: NOW_MS + 30 * 24 * HOUR_MS,
      });
      expect(createMock.mock.calls[0]?.[0]).not.toHaveProperty("subscription_data");
      expect(JSON.stringify(createMock.mock.calls[0]?.[0])).not.toContain("trial_end");
    });

    test("the retry without the stale customer keeps it", async () => {
      const { createMock, run } = checkoutSetup({ now: () => NOW_MS });
      createMock.mockRejectedValueOnce(resourceMissing("customer"));
      const endsAt = NOW_MS + 20 * 24 * HOUR_MS;

      await run({
        tenantId: "tenant-trial",
        providerCustomerId: "cus_stale",
        trialEndsAtEpochMs: endsAt,
      });

      expect(createMock).toHaveBeenCalledTimes(2);
      const trial = { subscription_data: { trial_end: endsAt / 1000 } };
      expect(createMock.mock.calls[0]?.[0]).toMatchObject(trial);
      expect(createMock.mock.calls[1]?.[0]).toMatchObject(trial);
      expect(createMock.mock.calls[1]?.[0]).not.toHaveProperty("customer");
    });
  });

  test("throws when Stripe returns no url (defensive — should never happen with mode=subscription)", async () => {
    const { run } = checkoutSetup(undefined, { url: null });

    await expect(run()).rejects.toThrow(/returned no url/);
  });

  describe("stored customer unknown to Stripe", () => {
    const stale = { tenantId: "tenant-stale", providerCustomerId: "cus_stale" };

    test("subscription-mode: retries once without customer and returns the url", async () => {
      const { createMock, run } = checkoutSetup(undefined, {
        id: "cs_test_fresh",
        url: "https://checkout.stripe.com/c/pay/fresh",
      });
      createMock.mockRejectedValueOnce(resourceMissing("customer"));

      const result = await run(stale);

      expect(result).toEqual({
        url: "https://checkout.stripe.com/c/pay/fresh",
        providerCheckoutId: "cs_test_fresh",
      });
      expect(createMock).toHaveBeenCalledTimes(2);
      expect(createMock.mock.calls[0]?.[0]).toHaveProperty("customer", "cus_stale");
      expect(createMock.mock.calls[1]?.[0]).not.toHaveProperty("customer");
    });

    test("payment-mode: retry creates a customer via customer_creation=always", async () => {
      const { createMock, run } = checkoutSetup(undefined, { url: "https://x/fresh" });
      createMock.mockRejectedValueOnce(resourceMissing("customer"));

      await run({ ...stale, mode: "payment" });

      expect(createMock).toHaveBeenCalledTimes(2);
      const retryParams = createMock.mock.calls[1]?.[0];
      expect(retryParams).not.toHaveProperty("customer");
      expect(retryParams).toHaveProperty("customer_creation", "always");
    });

    test.each<[string, string, Partial<CheckoutOptions>]>([
      ["resource_missing on another param", "line_items[0][price]", stale],
      ["without providerCustomerId the error", "customer", { tenantId: "tenant-stale" }],
    ])("%s is rethrown without retry", async (_name, param, options) => {
      const { createMock, run } = checkoutSetup();
      createMock.mockRejectedValue(resourceMissing(param));

      await expect(run(options)).rejects.toBeInstanceOf(Stripe.errors.StripeInvalidRequestError);
      expect(createMock).toHaveBeenCalledTimes(1);
    });
  });

  test("Stripe API failure (e.g. 500 / network) → propagated to caller (Foundation maps to 500)", async () => {
    // Drift-Pin: The plugin does NOT swallow Stripe errors. Foundation
    // relies on create-checkout-session-handler receiving a thrown error
    // and mapping it to HTTP 500 (transient—Provider/Stripe should be
    // retried instead of silently succeeding with an empty URL).
    const { createMock, run } = checkoutSetup();
    createMock.mockRejectedValue(new Error("Stripe API: Internal server error"));

    await expect(run()).rejects.toThrow(/Internal server error/);
  });
});

// =============================================================================
// createPortalSession
// =============================================================================

describe("createStripePortalSession", () => {
  const returnUrl = "https://example.com/return";
  const options = { providerCustomerId: "cus_001", returnUrl };

  function portalSetup() {
    const stripe = buildStripe();
    const createMock = spyOn(stripe.billingPortal.sessions, "create");
    return { createMock, portal: createStripePortalSession(ctxRuntime(stripe)) };
  }

  test("calls stripe.billingPortal.sessions.create with customer + return_url", async () => {
    const { createMock, portal } = portalSetup();
    createMock.mockResolvedValue(
      stripeMockResult<Stripe.BillingPortal.Session>({
        url: "https://billing.stripe.com/p/session/test",
      }),
    );

    const result = await portal(stubCtx, options);

    expect(result).toEqual({ url: "https://billing.stripe.com/p/session/test" });
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock).toHaveBeenCalledWith({ customer: "cus_001", return_url: returnUrl });
  });

  test("unknown customer → UnprocessableError instead of the raw Stripe error", async () => {
    const { createMock, portal } = portalSetup();
    createMock.mockRejectedValue(resourceMissing("customer"));

    const error = await portal(stubCtx, { providerCustomerId: "cus_stale", returnUrl }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(UnprocessableError);
    expect(error).toMatchObject({
      i18nKey: "billing-foundation.errors.providerCustomerUnknown",
      details: { reason: "provider_customer_unknown" },
    });
  });

  test.each<[string, Error]>([
    ["another Stripe error", new Error("Stripe API: Internal server error")],
    [
      "a resource_missing error for another param (not read as a stale customer)",
      resourceMissing("configuration", "No such configuration: 'bpc_x'"),
    ],
  ])("%s is propagated unchanged", async (_name, failure) => {
    const { createMock, portal } = portalSetup();
    createMock.mockRejectedValue(failure);

    await expect(portal(stubCtx, options)).rejects.toBe(failure);
  });
});

// =============================================================================
// cancelSubscription
// =============================================================================

describe("createStripeCancelSubscription", () => {
  function cancelSetup() {
    const stripe = buildStripe();
    const answer = stripeMockResult<Stripe.Subscription>({ id: "sub_001" });
    const updateMock = spyOn(stripe.subscriptions, "update").mockResolvedValue(answer);
    const cancelMock = spyOn(stripe.subscriptions, "cancel").mockResolvedValue(answer);
    const cancel = createStripeCancelSubscription(ctxRuntime(stripe));
    return { updateMock, cancelMock, cancel };
  }

  test("when=period-end: stripe.subscriptions.update with cancel_at_period_end, no cancel", async () => {
    const { updateMock, cancelMock, cancel } = cancelSetup();

    await cancel(stubCtx, {
      providerSubscriptionId: "sub_001",
      when: SubscriptionCancelTimings.periodEnd,
    });

    expect(updateMock).toHaveBeenCalledWith("sub_001", { cancel_at_period_end: true });
    expect(cancelMock).not.toHaveBeenCalled();
  });

  test("when=immediately: calls stripe.subscriptions.cancel with subscription-id", async () => {
    const { cancelMock, cancel } = cancelSetup();

    await cancel(stubCtx, {
      providerSubscriptionId: "sub_001",
      when: SubscriptionCancelTimings.immediately,
    });

    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(cancelMock).toHaveBeenCalledWith("sub_001");
  });
});

// =============================================================================
// retrievePrices + the price cache — each test constructs its own cache
// instances (createStripePriceCache()/new Map() for the portal-configuration
// cache) rather than sharing module state, mirroring how feature.ts
// constructs one cache pair per factory mount.
// =============================================================================

function stripePrice(overrides: DeepPartial<Stripe.Price> = {}): Stripe.Response<Stripe.Price> {
  return stripeMockResult<Stripe.Price>({
    id: "price_pro",
    unit_amount: 999,
    currency: "usd",
    recurring: { interval: "month", interval_count: 1 },
    active: true,
    metadata: {},
    product: "prod_pro",
    ...overrides,
  });
}

// prices.retrieve answers every id with a price carrying that id.
function mockPrices(stripe: Stripe, overrides: (id: string) => DeepPartial<Stripe.Price>) {
  return spyOn(stripe.prices, "retrieve").mockImplementation((async (id: string) =>
    stripePrice({ id, ...overrides(id) })) as never);
}

const mappedPrice = (priceId: string) => ({
  priceId,
  unitAmount: 999,
  currency: "usd",
  interval: "month" as const,
  intervalCount: 1,
  active: true,
  metadata: {},
});

describe("createStripeRetrievePrices", () => {
  function pricesSetup(overrides: DeepPartial<Stripe.Price> = {}) {
    const stripe = buildStripe();
    const retrieveMock = mockPrices(stripe, () => overrides);
    const retrieve = createStripeRetrievePrices(ctxRuntime(stripe), createStripePriceCache());
    return { retrieveMock, retrieve };
  }

  // stripe >= 22.5 types Recurring.Interval as a forward-compatible union
  // (known literals | string); a future Stripe interval isn't one of
  // KNOWN_RECURRING_INTERVALS and must map to null, not widen ProviderPrice.
  const unknownInterval = { recurring: { interval: "biannual", interval_count: 1 } };

  test("maps Stripe prices to ProviderPrice", async () => {
    const { retrieve } = pricesSetup();

    expect(await retrieve(stubCtx, ["price_pro"])).toEqual([mappedPrice("price_pro")]);
  });

  test.each(["day", "week", "month", "year"] as const)(
    "passes a known recurring interval %s through",
    async (interval) => {
      const { retrieve } = pricesSetup({ recurring: { interval, interval_count: 1 } });
      const [result] = await retrieve(stubCtx, ["price_pro"]);
      expect(result?.interval).toBe(interval);
    },
  );

  test("maps an interval unknown to ProviderPrice to null — forward-compat with stripe's open Interval union", async () => {
    const { retrieve } = pricesSetup(unknownInterval);
    const [result] = await retrieve(stubCtx, ["price_pro"]);
    expect(result?.interval).toBeNull();
    expect(result?.intervalCount).toBeNull();
  });

  test("warns once per priceId about an unknown interval", async () => {
    const { retrieve } = pricesSetup(unknownInterval);
    const warn = mock(() => {});
    const ctx = { obs: { log: { warn } } } as unknown as HandlerContext;

    await retrieve(ctx, ["price_pro"]);
    await retrieve(ctx, ["price_pro"]);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.any(String), {
      priceId: "price_pro",
      interval: "biannual",
    });
  });

  test("a cache-hit skips clientForCtx entirely — no Stripe SDK call fires", async () => {
    const stripe = buildStripe();
    const retrieveMock = spyOn(stripe.prices, "retrieve");
    let clientForCtxCalls = 0;
    const runtime: StripeCtxRuntime = {
      ...ctxRuntime(stripe),
      clientForCtx: async () => {
        clientForCtxCalls++;
        return stripe;
      },
    };
    const cache = createStripePriceCache();
    cache.set("price_cached", stripePrice({ id: "price_cached" }));

    const result = await createStripeRetrievePrices(runtime, cache)(stubCtx, ["price_cached"]);

    expect(result).toEqual([mappedPrice("price_cached")]);
    expect(retrieveMock).not.toHaveBeenCalled();
    expect(clientForCtxCalls).toBe(0);
  });

  test("a cache entry expires after ttlMs, per an injected clock", async () => {
    const stripe = buildStripe();
    const retrieveMock = mockPrices(stripe, () => ({}));
    let now = 0;
    const cache = createStripePriceCache({ ttlMs: 1000, now: () => now });
    const retrieve = createStripeRetrievePrices(ctxRuntime(stripe), cache);

    await retrieve(stubCtx, ["price_ttl"]);
    now = 500;
    await retrieve(stubCtx, ["price_ttl"]);
    expect(retrieveMock).toHaveBeenCalledTimes(1);

    now = 1500;
    await retrieve(stubCtx, ["price_ttl"]);
    expect(retrieveMock).toHaveBeenCalledTimes(2);
  });

  test("a failed lookup is excluded from the result and not cached — retried on the next call", async () => {
    const stripe = buildStripe();
    const retrieveMock = spyOn(stripe.prices, "retrieve").mockRejectedValueOnce(
      new Error("No such price"),
    );
    const cache = createStripePriceCache();
    const retrieve = createStripeRetrievePrices(ctxRuntime(stripe), cache);

    expect(await retrieve(stubCtx, ["price_missing"])).toEqual([]);

    retrieveMock.mockResolvedValueOnce(stripePrice({ id: "price_missing" }));
    expect(await retrieve(stubCtx, ["price_missing"])).toHaveLength(1);
    expect(retrieveMock).toHaveBeenCalledTimes(2);
  });
});

// =============================================================================
// createPlanSwitchSession
// =============================================================================

function subscriptionItem(id: string, priceId: string, quantity = 1) {
  return { id, price: stripePrice({ id: priceId }), quantity };
}

function stripeSubscription(
  overrides: DeepPartial<Stripe.Subscription> = {},
): Stripe.Response<Stripe.Subscription> {
  return stripeMockResult<Stripe.Subscription>({
    id: "sub_switch_001",
    customer: "cus_switch_001",
    items: { data: [subscriptionItem("si_001", "price_switch_current")] },
    ...overrides,
  });
}

describe("createStripePlanSwitchSession", () => {
  const returnUrl = "https://example.com/return";

  const switchTo = (targetPriceId: string, allowed = ["price_switch_current", targetPriceId]) => ({
    providerSubscriptionId: "sub_switch_001",
    targetPriceId,
    allowedPriceIds: allowed,
    returnUrl,
  });

  function planSwitchSetup(items?: ReturnType<typeof subscriptionItem>[], billingLive = true) {
    const stripe = buildStripe();
    const retrieveMock = spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
      stripeSubscription(items && { items: { data: items } }),
    );
    const configCache = new Map<string, string>();
    const planSwitch = createStripePlanSwitchSession(
      ctxRuntime(stripe, billingLive),
      createStripePriceCache(),
      configCache,
    );
    return { stripe, retrieveMock, configCache, planSwitch };
  }

  // The current price and every other price sit on their own products.
  function ownProducts(stripe: Stripe) {
    mockPrices(stripe, (id) => ({
      product: id === "price_switch_current" ? "prod_switch_a" : "prod_switch_b",
    }));
  }

  function mockPortal(stripe: Stripe, existing: object[], createdId: string, url: string) {
    const listMock = spyOn(stripe.billingPortal.configurations, "list").mockResolvedValue({
      data: existing,
    } as never);
    const createConfigMock = spyOn(stripe.billingPortal.configurations, "create").mockResolvedValue(
      { id: createdId } as never,
    );
    const createSessionMock = spyOn(stripe.billingPortal.sessions, "create").mockResolvedValue({
      url,
    } as never);
    return { listMock, createConfigMock, createSessionMock };
  }

  test("builds the subscription_update_confirm flow_data payload and creates a portal configuration", async () => {
    const { stripe, planSwitch } = planSwitchSetup();
    ownProducts(stripe);
    const { createConfigMock, createSessionMock } = mockPortal(
      stripe,
      [],
      "bpc_switch_new",
      "https://billing.stripe.com/p/session/switch",
    );

    const result = await planSwitch(stubCtx, switchTo("price_switch_target"));

    expect(result).toEqual({ url: "https://billing.stripe.com/p/session/switch" });
    expect(createConfigMock).toHaveBeenCalledWith({
      features: {
        subscription_update: {
          enabled: true,
          default_allowed_updates: ["price"],
          proration_behavior: "create_prorations",
          products: [
            { product: "prod_switch_a", prices: ["price_switch_current"] },
            { product: "prod_switch_b", prices: ["price_switch_target"] },
          ],
        },
        payment_method_update: { enabled: true },
        invoice_history: { enabled: true },
      },
      metadata: { kumikoPlanSwitch: expect.any(String) },
    });
    expect(createSessionMock).toHaveBeenCalledWith({
      customer: "cus_switch_001",
      configuration: "bpc_switch_new",
      flow_data: {
        type: "subscription_update_confirm",
        subscription_update_confirm: {
          subscription: "sub_switch_001",
          items: [{ id: "si_001", price: "price_switch_target", quantity: 1 }],
        },
        after_completion: { type: "redirect", redirect: { return_url: returnUrl } },
      },
    });
  });

  test.each<[string, ReturnType<typeof subscriptionItem>[]]>([
    [
      "several positions with seat quantities",
      [
        subscriptionItem("si_seat", "price_seat", 7),
        subscriptionItem("si_plan", "price_switch_current"),
      ],
    ],
    [
      "two single-quantity items",
      [subscriptionItem("si_001", "price_a"), subscriptionItem("si_002", "price_b")],
    ],
  ])("with %s the switch is rejected before any portal call", async (_name, items) => {
    const { stripe, planSwitch } = planSwitchSetup(items);
    const createSessionMock = spyOn(stripe.billingPortal.sessions, "create");
    const listConfigsMock = spyOn(stripe.billingPortal.configurations, "list");

    const rejection = await planSwitch(stubCtx, switchTo("price_switch_target")).catch(
      (error: unknown) => error,
    );

    expect(rejection).toBeInstanceOf(UnprocessableError);
    expect(rejection).toMatchObject({
      i18nKey: "billing-foundation.errors.planSwitchWithQuantities",
    });
    expect(createSessionMock).not.toHaveBeenCalled();
    expect(listConfigsMock).not.toHaveBeenCalled();
  });

  test("a second call for the same price set reuses the in-process configuration cache", async () => {
    const { stripe, planSwitch } = planSwitchSetup();
    ownProducts(stripe);
    const { listMock, createConfigMock } = mockPortal(
      stripe,
      [],
      "bpc_switch_reused",
      "https://billing.stripe.com/p/session/switch-reuse",
    );
    const options = switchTo("price_switch_reuse_target");

    await planSwitch(stubCtx, options);
    await planSwitch(stubCtx, options);

    expect(listMock).toHaveBeenCalledTimes(1);
    expect(createConfigMock).toHaveBeenCalledTimes(1);
  });

  test("list() finding a configuration with a matching metadata hash skips create() entirely", async () => {
    const { stripe, planSwitch } = planSwitchSetup();
    ownProducts(stripe);
    // Content-addressed hash: same algorithm as priceSetHash() in
    // plan-switch-session.ts (not exported), computed here so the mocked list()
    // response can carry a metadata value the code will actually match on.
    const productPricePairs = [
      "prod_switch_a:price_switch_current",
      "prod_switch_b:price_switch_list_target",
    ].sort();
    const matchingHash = createHash("sha256")
      .update(productPricePairs.join(","))
      .digest("hex")
      .slice(0, 16);
    const { listMock, createConfigMock, createSessionMock } = mockPortal(
      stripe,
      [{ id: "bpc_switch_existing", metadata: { kumikoPlanSwitch: matchingHash } }],
      "bpc_must_not_be_created",
      "https://billing.stripe.com/p/session/switch-existing",
    );

    const result = await planSwitch(stubCtx, switchTo("price_switch_list_target"));

    expect(result).toEqual({ url: "https://billing.stripe.com/p/session/switch-existing" });
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(createConfigMock).not.toHaveBeenCalled();
    expect(createSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({ configuration: "bpc_switch_existing" }),
    );
  });

  test("a sessions.create failure evicts the cached configuration id so the next call re-resolves it", async () => {
    const { stripe, configCache, planSwitch } = planSwitchSetup();
    ownProducts(stripe);
    const { listMock, createConfigMock, createSessionMock } = mockPortal(
      stripe,
      [],
      "bpc_switch_evict",
      "https://billing.stripe.com/p/session/switch-recovered",
    );
    createSessionMock.mockRejectedValueOnce(new Error("Stripe: no such configuration"));
    const options = switchTo("price_switch_evict_target");

    await expect(planSwitch(stubCtx, options)).rejects.toThrow("Stripe: no such configuration");
    expect(configCache.size).toBe(0);

    const result = await planSwitch(stubCtx, options);
    expect(result).toEqual({ url: "https://billing.stripe.com/p/session/switch-recovered" });
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(createConfigMock).toHaveBeenCalledTimes(2);
    expect(createSessionMock).toHaveBeenCalledTimes(2);
  });

  test("two allowed prices sharing a product+interval throw UnprocessableError('plan_tiers_share_product') before any Stripe portal call", async () => {
    const { stripe, planSwitch } = planSwitchSetup();
    mockPrices(stripe, () => ({
      product: "prod_switch_collision",
      recurring: { interval: "month", interval_count: 1 },
    }));
    const listMock = spyOn(stripe.billingPortal.configurations, "list");

    const promise = planSwitch(
      stubCtx,
      switchTo("price_switch_collision_b", [
        "price_switch_collision_a",
        "price_switch_collision_b",
      ]),
    );

    await expect(promise).rejects.toThrow(/every plan tier needs its own Stripe product/);
    await expect(promise).rejects.toBeInstanceOf(UnprocessableError);
    await expect(promise).rejects.toMatchObject({
      httpStatus: 422,
      i18nKey: "billing-foundation.errors.planTiersShareProduct",
      details: { reason: "plan_tiers_share_product" },
    });
    expect(listMock).not.toHaveBeenCalled();
  });

  test("an allowed price whose prices.retrieve fails throws UnprocessableError('price_unavailable') before any portal configuration is listed or created", async () => {
    const { stripe, planSwitch } = planSwitchSetup();
    spyOn(stripe.prices, "retrieve").mockImplementation((async (id: string) => {
      if (id === "price_switch_flaky") throw new Error("stripe 503");
      return stripePrice({ id, product: "prod_switch_ok" });
    }) as never);
    const listMock = spyOn(stripe.billingPortal.configurations, "list");
    const createConfigMock = spyOn(stripe.billingPortal.configurations, "create");

    const promise = planSwitch(stubCtx, switchTo("price_switch_flaky"));

    await expect(promise).rejects.toBeInstanceOf(UnprocessableError);
    await expect(promise).rejects.toMatchObject({
      httpStatus: 422,
      i18nKey: "billing-foundation.errors.priceUnavailable",
      details: { reason: "price_unavailable" },
    });
    expect(listMock).not.toHaveBeenCalled();
    expect(createConfigMock).not.toHaveBeenCalled();
  });

  test("a StripeInvalidRequestError from configurations.create() concerning subscription_update products becomes UnprocessableError('plan_tiers_share_product')", async () => {
    const { stripe, planSwitch } = planSwitchSetup();
    ownProducts(stripe);
    spyOn(stripe.billingPortal.configurations, "list").mockResolvedValue({ data: [] } as never);
    spyOn(stripe.billingPortal.configurations, "create").mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({
        message: "Invalid subscription_update.products",
        param: "features[subscription_update][products][1][prices]",
      }),
    );
    const createSessionMock = spyOn(stripe.billingPortal.sessions, "create");

    const promise = planSwitch(stubCtx, switchTo("price_switch_config_target"));

    await expect(promise).rejects.toBeInstanceOf(UnprocessableError);
    await expect(promise).rejects.toMatchObject({
      i18nKey: "billing-foundation.errors.planTiersShareProduct",
      details: { reason: "plan_tiers_share_product" },
    });
    expect(createSessionMock).not.toHaveBeenCalled();
  });

  test("a StripeInvalidRequestError from sessions.create() for the flow items is NOT mapped to plan_tiers_share_product and still evicts the cached configuration", async () => {
    const { stripe, configCache, planSwitch } = planSwitchSetup();
    ownProducts(stripe);
    const { createSessionMock } = mockPortal(stripe, [], "bpc_switch_session_err", "unused");
    createSessionMock.mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({
        message: "The price is not active",
        param: "flow_data.subscription_update_confirm.items[0].price",
      }),
    );

    const promise = planSwitch(stubCtx, switchTo("price_switch_session_target"));

    await expect(promise).rejects.toBeInstanceOf(Stripe.errors.StripeInvalidRequestError);
    await expect(promise).rejects.not.toBeInstanceOf(UnprocessableError);
    expect(configCache.size).toBe(0);
  });

  test("switching to the currently-active price throws ConflictError('alreadyOnPlan')", async () => {
    const { planSwitch } = planSwitchSetup([subscriptionItem("si_001", "price_already")]);

    await expect(
      planSwitch(stubCtx, switchTo("price_already", ["price_already"])),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  test("a target price outside allowedPriceIds throws", async () => {
    const { planSwitch } = planSwitchSetup();

    await expect(
      planSwitch(stubCtx, switchTo("price_not_in_catalog", ["price_switch_current"])),
    ).rejects.toThrow(/not one of the catalog's allowed prices/);
  });

  test("throws FeatureDisabledError when billing-live is off", async () => {
    const { retrieveMock, planSwitch } = planSwitchSetup(undefined, false);

    await expect(planSwitch(stubCtx, switchTo("price_switch_target"))).rejects.toBeInstanceOf(
      FeatureDisabledError,
    );
    expect(retrieveMock).not.toHaveBeenCalled();
  });
});

// =============================================================================
// retrieveSubscription — sync-subscriptions backfill, same status/tier/
// period-end/cancel_at mapping as verify-webhook.ts's mapStripeSubscriptionState.
// =============================================================================

function stripeSubscriptionForRetrieve(
  overrides: Record<string, unknown> = {},
  priceId = "price_retrieve_pro",
) {
  const item = { ...subscriptionItem("si_001", priceId), current_period_end: 1_800_000_000 };
  return stripeSubscription({
    status: "active",
    items: { data: [item] },
    cancel_at: null,
    cancel_at_period_end: false,
    ...overrides,
  });
}

describe("createStripeRetrieveSubscription", () => {
  function retrieveSetup() {
    const stripe = buildStripe();
    const retrieveMock = spyOn(stripe.subscriptions, "retrieve");
    const retrieve = createStripeRetrieveSubscription(ctxRuntime(stripe), {
      priceToTier: { price_retrieve_pro: "pro" },
    });
    return { retrieveMock, retrieve };
  }

  const invalidRequest = (message: string, code: "resource_missing" | "rate_limit") =>
    new Stripe.errors.StripeInvalidRequestError({ message, code });

  test("maps a live subscription to a ProviderSubscriptionSnapshot", async () => {
    const { retrieveMock, retrieve } = retrieveSetup();
    retrieveMock.mockResolvedValue(stripeSubscriptionForRetrieve());

    const result = await retrieve(stubCtx, "sub_switch_001");

    expect(result).toEqual({
      providerCustomerId: "cus_switch_001",
      providerSubscriptionId: "sub_switch_001",
      status: "active",
      tier: "pro",
      currentPeriodEnd: "2027-01-15T08:00:00Z",
      cancelAt: null,
      items: [{ priceId: "price_retrieve_pro", quantity: 1 }],
    });
  });

  test("a resource_missing StripeInvalidRequestError resolves to null instead of throwing", async () => {
    const { retrieveMock, retrieve } = retrieveSetup();
    retrieveMock.mockRejectedValue(
      invalidRequest("No such subscription: 'sub_gone'", "resource_missing"),
    );

    expect(await retrieve(stubCtx, "sub_gone")).toBeNull();
  });

  test("an unmapped priceId resolves to null (same as verify-webhook's silent-drop)", async () => {
    const { retrieveMock, retrieve } = retrieveSetup();
    retrieveMock.mockResolvedValue(stripeSubscriptionForRetrieve({}, "price_unmapped"));

    expect(await retrieve(stubCtx, "sub_switch_001")).toBeNull();
  });

  test("a non-resource_missing Stripe error rethrows", async () => {
    const { retrieveMock, retrieve } = retrieveSetup();
    retrieveMock.mockRejectedValue(invalidRequest("rate limited", "rate_limit"));

    await expect(retrieve(stubCtx, "sub_switch_001")).rejects.toBeInstanceOf(
      Stripe.errors.StripeInvalidRequestError,
    );
  });

  test("a scheduled cancel_at is mapped through", async () => {
    const { retrieveMock, retrieve } = retrieveSetup();
    retrieveMock.mockResolvedValue(stripeSubscriptionForRetrieve({ cancel_at: 1_850_000_000 }));

    const result = await retrieve(stubCtx, "sub_switch_001");
    expect(result?.cancelAt).toBe("2028-08-16T00:53:20Z");
  });
});
