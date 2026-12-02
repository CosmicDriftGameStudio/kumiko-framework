// feature.ts contract tests for subscription-stripe.

import { describe, expect, spyOn, test } from "bun:test";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import Stripe from "stripe";
import { describeSubscriptionProviderContract } from "../../billing-foundation/__tests__/subscription-provider-contract.ts";
import {
  STRIPE_PROVIDER_NAME,
  StripeEventTypes,
  SUBSCRIPTION_STRIPE_FEATURE,
} from "../constants.ts";
import { createSubscriptionStripeFeature } from "../feature.ts";
import {
  createStripeCancelSubscription,
  createStripeCheckoutSession,
  createStripePortalSession,
} from "../plugin-methods.ts";
import type { StripeCtxRuntime } from "../runtime.ts";
import { verifyAndParseStripeWebhook } from "../verify-webhook.ts";

const OPTIONS = {
  priceToTier: { price_test: "pro" },
};

describe("createSubscriptionStripeFeature — shape", () => {
  test("has the expected name", () => {
    const feature = createSubscriptionStripeFeature(OPTIONS);
    expect(feature.name).toBe(SUBSCRIPTION_STRIPE_FEATURE);
    expect(feature.name).toBe("subscription-stripe");
  });

  test("requires billing-foundation + config + secrets (runtime-keys via config/secrets)", () => {
    const feature = createSubscriptionStripeFeature(OPTIONS);
    expect(feature.requires).toContain("billing-foundation");
    // `api-key`/`webhook-secret` are config keys backed by `secrets` (values in
    // the secrets store), while `billing-live` is plain config. Both `config` and
    // `secrets` are therefore required for the store and `tenant_secrets` table.
    expect(feature.requires).toContain("config");
    expect(feature.requires).toContain("secrets");
  });
});

describe("createSubscriptionStripeFeature — mounts without mount-time credentials", () => {
  test("mounts with no options at all (keys resolved at runtime from secrets)", () => {
    // Mounting used to throw when `webhookSecret` or `apiKey` was empty. It now
    // always mounts; credentials are resolved at runtime from config/secrets, and
    // the `billing-live` gate keeps checkout inert until they are available.
    expect(() => createSubscriptionStripeFeature()).not.toThrow();
  });

  test("mounts with only priceToTier (no api/webhook keys passed)", () => {
    expect(() =>
      createSubscriptionStripeFeature({ priceToTier: { price_x: "pro" } }),
    ).not.toThrow();
  });

  test("mounts with bridge-fallback keys passed (env→secrets transition)", () => {
    expect(() =>
      createSubscriptionStripeFeature({
        apiKey: "sk_test_dummy",
        webhookSecret: "whsec_dummy",
        priceToTier: { price_x: "pro" },
      }),
    ).not.toThrow();
  });
});

describe("createSubscriptionStripeFeature — oneOffPriceIds validation", () => {
  test("mounts with a valid, non-empty oneOffPriceIds list", () => {
    expect(() =>
      createSubscriptionStripeFeature({ oneOffPriceIds: ["price_topup_a", "price_topup_b"] }),
    ).not.toThrow();
  });

  test("rejects an empty-string entry", () => {
    expect(() => createSubscriptionStripeFeature({ oneOffPriceIds: ["price_ok", ""] })).toThrow(
      /must not contain an empty string/,
    );
  });

  test("rejects a duplicate entry", () => {
    expect(() =>
      createSubscriptionStripeFeature({ oneOffPriceIds: ["price_topup_a", "price_topup_a"] }),
    ).toThrow(/duplicate oneOffPriceIds entry "price_topup_a"/);
  });
});

describe("createSubscriptionStripeFeature — quantityPriceIds validation", () => {
  test("mounts with quantity prices disjoint from the plan prices", () => {
    expect(() =>
      createSubscriptionStripeFeature({
        priceToTier: { price_plan: "pro" },
        quantityPriceIds: ["price_seat"],
      }),
    ).not.toThrow();
  });

  test("rejects a price that is both a plan and a quantity position", () => {
    expect(() =>
      createSubscriptionStripeFeature({
        priceToTier: { price_plan: "pro" },
        quantityPriceIds: ["price_seat", "price_plan"],
      }),
    ).toThrow(/"price_plan" is in both quantityPriceIds and priceToTier/);
  });
});

describe("subscription-stripe — plugin-registration", () => {
  test("registers itself under entityName 'stripe' for billing-foundation's extension", () => {
    const feature = createSubscriptionStripeFeature(OPTIONS);
    const usages = feature.extensionUsages;
    expect(
      usages.some(
        (u) => u.extensionName === "subscriptionProvider" && u.entityName === STRIPE_PROVIDER_NAME,
      ),
    ).toBe(true);
  });

  test("plugin-options have a valid SubscriptionProviderPlugin shape (drift-pin alle 4 methods)", () => {
    // More than checking that an extension usage exists: removing one of the
    // plugin methods from the plugin build would make the corresponding
    // Foundation write handler fail at runtime with a "method not supported"
    // error. Type-checking would not catch this because useExtension options are
    // passed through as `unknown`.
    // Checks the mounted feature — the contract below builds its plugin
    // by hand-wiring, so it would not catch a wiring gap here.
    const feature = createSubscriptionStripeFeature(OPTIONS);
    const usage = feature.extensionUsages.find((u) => u.entityName === STRIPE_PROVIDER_NAME);
    expect(usage).toBeDefined();
    const options = usage?.options as {
      verifyAndParseWebhook?: unknown;
      createCheckoutSession?: unknown;
      createPortalSession?: unknown;
      cancelSubscription?: unknown;
    };
    expect(typeof options?.verifyAndParseWebhook).toBe("function");
    expect(typeof options?.createCheckoutSession).toBe("function");
    expect(typeof options?.createPortalSession).toBe("function");
    expect(typeof options?.cancelSubscription).toBe("function");
  });
});

describe("constants — Stripe-event-types die wir mappen", () => {
  test("StripeEventTypes whitelist — was die Foundation verarbeitet", () => {
    // Removing an event type (for example, `invoice.paid` because "we do not use
    // it") would break tier-grace-period tracking. Adding a nonexistent Stripe
    // event type by mistake would instead be silently ignored.
    expect(Object.values(StripeEventTypes)).toEqual([
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
      "invoice.paid",
      "invoice.payment_failed",
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
    ]);
  });
});

// =============================================================================
// SubscriptionProviderPlugin contract
// =============================================================================
//
// Built directly from the plugin-method constructors (not from
// createSubscriptionStripeFeature's mounted plugin) — the mounted plugin
// resolves its Stripe client per-call from ctx.config/ctx.services.secrets, which
// can't be spied on from outside. plugin-methods.test.ts already exercises
// this same runtime-injection pattern for the individual methods.

const CONTRACT_API_KEY = "sk_test_contract_dummy";
const CONTRACT_WEBHOOK_SECRET = "whsec_contract_test_secret";

function contractCtxRuntime(stripe: Stripe): StripeCtxRuntime {
  return {
    clientForCtx: async () => stripe,
    assertBillingLive: async () => {},
    isBillingEnabled: async () => true,
  };
}

async function buildStripeContractFixture() {
  const stripe = new Stripe(CONTRACT_API_KEY);
  spyOn(stripe.checkout.sessions, "create").mockResolvedValue({
    id: "cs_contract_test",
    url: "https://checkout.stripe.com/c/pay/contract-test",
    // Only `.url` is read by createStripeCheckoutSession. mockResolvedValue
    // wants Stripe.Response<Session> (adds lastResponse metadata) — the SDK
    // wrapper type makes a structural mock impractical, so double-cast at
    // the test/SDK boundary instead of `as any`.
  } as unknown as Stripe.Response<Stripe.Checkout.Session>);
  spyOn(stripe.billingPortal.sessions, "create").mockResolvedValue({
    url: "https://billing.stripe.com/p/session/contract-test",
    // Only `.url` is read by createStripePortalSession, see above.
  } as unknown as Stripe.Response<Stripe.BillingPortal.Session>);
  spyOn(stripe.subscriptions, "cancel").mockResolvedValue({
    id: "sub_contract",
    status: "canceled",
    // Return value isn't read by createStripeCancelSubscription (fire-and-
    // forget) — double-cast at the test/SDK boundary instead of `as any`.
  } as unknown as Stripe.Response<Stripe.Subscription>);
  spyOn(stripe.subscriptions, "update").mockResolvedValue({
    id: "sub_contract",
    status: "active",
  } as unknown as Stripe.Response<Stripe.Subscription>);
  const runtime = contractCtxRuntime(stripe);

  const stripeForWebhookFixture = new Stripe(CONTRACT_API_KEY);
  spyOn(stripeForWebhookFixture.checkout.sessions, "list").mockResolvedValue({
    data: [{ id: "cs_contract_sub" }],
  } as unknown as Stripe.Response<Stripe.ApiList<Stripe.Checkout.Session>>);
  const webhookEvent = {
    id: "evt_contract_001",
    object: "event",
    api_version: "2026-04-22.dahlia",
    created: 1_770_000_000,
    type: StripeEventTypes.customerSubscriptionCreated,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: {
      object: {
        id: "sub_contract_001",
        object: "subscription",
        customer: "cus_contract_001",
        status: "active",
        metadata: { tenantId: "tenant-contract" },
        items: {
          object: "list",
          data: [
            {
              id: "si_contract",
              object: "subscription_item",
              current_period_end: 1_780_000_000,
              price: { id: "price_test", object: "price" },
            },
          ],
          has_more: false,
        },
      },
    },
  };
  const rawBody = JSON.stringify(webhookEvent);
  const signature = await stripeForWebhookFixture.webhooks.generateTestHeaderStringAsync({
    payload: rawBody,
    secret: CONTRACT_WEBHOOK_SECRET,
  });

  return {
    plugin: {
      verifyAndParseWebhook: verifyAndParseStripeWebhook(
        {
          resolve: async () => ({
            stripe: stripeForWebhookFixture,
            webhookSecret: CONTRACT_WEBHOOK_SECRET,
          }),
        },
        { priceToTier: OPTIONS.priceToTier },
      ),
      createCheckoutSession: createStripeCheckoutSession(runtime),
      createPortalSession: createStripePortalSession(runtime),
      cancelSubscription: createStripeCancelSubscription(runtime),
    },
    ctx: {} as HandlerContext,
    checkout: {
      priceId: "price_test",
      tenantId: "tenant-contract",
      successUrl: "https://example.com/success",
      cancelUrl: "https://example.com/cancel",
    },
    portal: { providerCustomerId: "cus_contract", returnUrl: "https://example.com/return" },
    cancelSubscriptionId: "sub_contract",
    webhook: {
      rawBody,
      headers: { "stripe-signature": signature },
      expectedTenantId: "tenant-contract",
      expectedTier: "pro",
    },
  };
}

describeSubscriptionProviderContract("subscription-stripe", buildStripeContractFixture, {
  hasPortal: true,
  hasCancel: true,
});
