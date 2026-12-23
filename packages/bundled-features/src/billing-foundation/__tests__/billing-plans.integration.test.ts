// Integration-test for the catalog-derived billing-plans query + the
// start-plan-checkout/switch-plan write-handlers (createBillingFoundationFeature
// with a `catalog`). Foundation-level routing/state-machine test — provider-
// specific behavior (real Stripe price/portal calls) is covered in
// subscription-stripe's own tests.
//
// Mock-provider strategy: same as billing-foundation.integration.test.ts's
// scenario 6/7 mock, extended with a `priceToTier` catalog + mutable
// isBillingEnabled/retrievePrices toggles so every spec branch (disabled,
// price-lookup failure, legacy inactive price, ...) is reachable per-test
// without a second setupTestStack.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { subscriptionAggregateId } from "../aggregate-id.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import { subscriptionsProjectionTable } from "../projection.ts";
import type { BillingPlanCatalog, ProviderPrice, SubscriptionProviderPlugin } from "../types.ts";
import { SubscriptionFoundationHandlers, SubscriptionStatuses } from "../web/constants.ts";
import { openSubscriptionCheckout, priceIdForTier } from "./ledgered-subscription.ts";

type PlanTier = "starter" | "pro";

const PRICE_TO_TIER: Readonly<Record<string, string>> = {
  price_starter: "starter",
  price_pro: "pro",
  price_pro_legacy: "pro",
  price_pilot: "pilot",
};

function stripePrice(
  overrides: Partial<ProviderPrice> & { readonly priceId: string },
): ProviderPrice {
  return {
    unitAmount: 1900,
    currency: "usd",
    interval: "month",
    intervalCount: 1,
    active: true,
    metadata: {},
    ...overrides,
  };
}

const PRICES: readonly ProviderPrice[] = [
  stripePrice({ priceId: "price_starter", unitAmount: 900 }),
  stripePrice({ priceId: "price_pro", unitAmount: 1900 }),
  // Legacy price for the same tier as price_pro — inactive, so resolvePlanPrices
  // still picks exactly one active flat-amount price for "pro" (price_pro).
  stripePrice({ priceId: "price_pro_legacy", unitAmount: 1500, active: false }),
];

let billingEnabled = true;
let retrievePricesMode: "ok" | "throw" = "ok";
// Isolated per-test toggle for switch-plan's provider call — reset in
// beforeEach so a test that sets it never leaks into the next one.
let switchPlanErrorMode: "ok" | "plan_tiers_share_product" = "ok";
const checkoutCalls: Array<{
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  providerCustomerId?: string;
  mode?: string;
}> = [];
const switchCalls: Array<{
  providerSubscriptionId: string;
  targetPriceId: string;
  allowedPriceIds: readonly string[];
  returnUrl: string;
}> = [];
const portalCalls: Array<{ providerCustomerId: string; returnUrl: string }> = [];

const mockPlanProviderFeature = defineFeature("test-mock-plan-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    priceToTier: PRICE_TO_TIER,
    oneOffPriceIds: ["price_topup_credits"],
    isBillingEnabled: async () => billingEnabled,
    retrievePrices: async (_ctx, priceIds) => {
      if (retrievePricesMode === "throw") throw new Error("mock provider price lookup failed");
      return PRICES.filter((p) => priceIds.includes(p.priceId));
    },
    createCheckoutSession: async (_ctx, options) => {
      checkoutCalls.push({
        priceId: options.priceId,
        successUrl: options.successUrl,
        cancelUrl: options.cancelUrl,
        ...(options.providerCustomerId && { providerCustomerId: options.providerCustomerId }),
        ...(options.mode && { mode: options.mode }),
      });
      return {
        url: `https://mock.example/checkout/${options.priceId}`,
        providerCheckoutId: `cs_${options.priceId}`,
      };
    },
    createPortalSession: async (_ctx, options) => {
      portalCalls.push({
        providerCustomerId: options.providerCustomerId,
        returnUrl: options.returnUrl,
      });
      return { url: `https://mock.example/portal/${options.providerCustomerId}` };
    },
    createPlanSwitchSession: async (_ctx, options) => {
      if (switchPlanErrorMode === "plan_tiers_share_product") {
        throw new UnprocessableError("plan_tiers_share_product", {
          i18nKey: "billing-foundation.errors.planTiersShareProduct",
          message: "mock provider: allowed prices share a Stripe product",
        });
      }
      switchCalls.push(options);
      return { url: `https://mock.example/portal/switch/${options.targetPriceId}` };
    },
  };
  r.applyExtension({ name: "subscriptionProvider", entity: "mock-plan-provider", ...plugin });
});

// Second registered provider — exists only so a subscription can be created
// on a DIFFERENT provider than the catalog resolves, exercising switch-plan's
// providerMismatch conflict. Its prices only admit the ledgered checkout of the
// seeded subscription; the catalog names its provider explicitly.
const OTHER_PRICE_TO_TIER: Readonly<Record<string, string>> = {
  price_other_starter: "starter",
  price_other_pro: "pro",
};
const mockOtherProviderFeature = defineFeature("test-mock-other-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    priceToTier: OTHER_PRICE_TO_TIER,
  };
  r.applyExtension({ name: "subscriptionProvider", entity: "mock-other-provider", ...plugin });
});

/** Same shape as `BillingInfoQueryDeps.resolveTier` (spec): reads the
 *  subscription projection directly via `TenantDb`, no HandlerContext. A
 *  non-active/trialing subscription (or none at all) resolves to "free" —
 *  deliberately outside `catalog.plans`, matching a tenant that has never
 *  purchased a plan. */
async function resolveCurrentTier(db: TenantDb, tenantId: string): Promise<string> {
  const rows = await db.selectMany(
    subscriptionsProjectionTable,
    { id: subscriptionAggregateId(tenantId) },
    { limit: 1 },
  );
  const row = rows[0];
  if (!row) return "free";
  const status = row["status"] as string;
  const tier = row["tier"] as string;
  return status === SubscriptionStatuses.active || status === SubscriptionStatuses.trialing
    ? tier
    : "free";
}

function catalog(
  overrides: Partial<BillingPlanCatalog<PlanTier>> = {},
): BillingPlanCatalog<PlanTier> {
  return {
    plans: ["starter", "pro"],
    tierLabelKey: (tier) => `plan.${tier}.label`,
    benefits: (tier) => [{ labelKey: `plan.${tier}.benefit.core` }],
    resolveCurrentTier,
    viewRoles: ["TenantAdmin", "SystemAdmin"],
    successPath: "/billing/success",
    cancelPath: "/billing/cancel",
    providerName: "mock-plan-provider",
    ...overrides,
  };
}

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      ...tenantLifecycleFeatures(),
      createBillingFoundationFeature({ baseUrl: "https://app.example.com", catalog: catalog() }),
      mockPlanProviderFeature,
      mockOtherProviderFeature,
    ],
  });
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(() => {
  billingEnabled = true;
  retrievePricesMode = "ok";
  switchPlanErrorMode = "ok";
  checkoutCalls.length = 0;
  switchCalls.length = 0;
  portalCalls.length = 0;
});

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

async function createSubscription(
  tenantId: string,
  overrides: Partial<{
    providerEventId: string;
    providerName: string;
    status: string;
    tier: string;
    providerSubscriptionId: string;
    providerCustomerId: string;
    cancelAtIso: string | null;
  }> = {},
  onStack: TestStack = stack,
) {
  const admin = createTestUser({ id: 0, tenantId, roles: ["TenantAdmin", "SystemAdmin"] });
  const providerName = overrides.providerName ?? "mock-plan-provider";
  const providerSubscriptionId = overrides.providerSubscriptionId ?? `sub_${tenantId}`;
  const tier = overrides.tier ?? "starter";
  const providerCheckoutId = await openSubscriptionCheckout(
    (handler, payload) => onStack.http.writeOk(handler, payload, admin),
    {
      providerName,
      providerSubscriptionId,
      priceId: priceIdForTier(
        providerName === "mock-other-provider" ? OTHER_PRICE_TO_TIER : PRICE_TO_TIER,
        tier,
      ),
    },
  );
  return onStack.http.writeOk(
    SubscriptionFoundationHandlers.processEvent,
    {
      providerEventId: overrides.providerEventId ?? `evt_${tenantId}_create`,
      providerName,
      type: "subscription.created",
      providerCheckoutId,
      providerCustomerId: overrides.providerCustomerId ?? `cus_${tenantId}`,
      providerSubscriptionId,
      status: overrides.status ?? SubscriptionStatuses.active,
      tier,
      currentPeriodEndIso: "2026-06-01T00:00:00Z",
      ...(overrides.cancelAtIso !== undefined && { cancelAtIso: overrides.cancelAtIso }),
    },
    admin,
  );
}

const BILLING_PLANS = "billing-foundation:query:billing-plans";
const CREATE_CHECKOUT = "billing-foundation:write:create-checkout-session";

type PlansResult = {
  enabled: boolean;
  currentTier: { tier: string; benefits: Array<{ labelKey: string }> };
  canPurchase: boolean;
  subscription: unknown;
  contact?: unknown;
  priceNoteKey?: string;
  plans: Array<{
    tier: string;
    action: string;
    isCurrent: boolean;
    price: { unitAmount: number } | null;
  }>;
};

function billingPlans(user: SessionUser, on: TestStack = stack): Promise<PlansResult> {
  return on.http.queryOk<PlansResult>(BILLING_PLANS, {}, user);
}

function planOf(result: PlansResult, tier: PlanTier) {
  return result.plans.find((p) => p.tier === tier);
}

function expectAllUnavailable(result: PlansResult) {
  for (const plan of result.plans) expect(plan.action).toBe("unavailable");
}

function startCheckout(user: SessionUser, on: TestStack = stack, tier = "pro") {
  return on.http.writeOk<{ url: string }>(
    SubscriptionFoundationHandlers.startPlanCheckout,
    { tier },
    user,
  );
}

function startCheckoutErr(user: SessionUser, on: TestStack = stack, tier = "pro") {
  return on.http.writeErr(SubscriptionFoundationHandlers.startPlanCheckout, { tier }, user);
}

function switchPlanErr(user: SessionUser, tier = "pro") {
  return stack.http.writeErr(SubscriptionFoundationHandlers.switchPlan, { tier }, user);
}

function checkoutPayload(overrides: Record<string, unknown> = {}) {
  return {
    providerName: "mock-plan-provider",
    priceId: "price_pro",
    successUrl: "https://app.example.com/success",
    cancelUrl: "https://app.example.com/cancel",
    ...overrides,
  };
}

function createCheckoutErr(user: SessionUser, overrides: Record<string, unknown> = {}) {
  return stack.http.writeErr(CREATE_CHECKOUT, checkoutPayload(overrides), user);
}

type SubscriptionOverrides = Parameters<typeof createSubscription>[1];

async function subscribedAdmin(
  tenantNumber: number,
  overrides: SubscriptionOverrides = {},
  on: TestStack = stack,
) {
  const admin = adminFor(tenantNumber);
  await createSubscription(admin.tenantId, { tier: "starter", ...overrides }, on);
  return admin;
}

// =============================================================================
// 1. No subscription — enabled, priced, checkout for both, canPurchase true.
// =============================================================================

describe("billing-plans query — no subscription", () => {
  test("both plans priced with checkout action, currentTier free", async () => {
    const result = await billingPlans(adminFor(7001));

    expect(result.enabled).toBe(true);
    expect(result.currentTier.tier).toBe("free");
    // "free" is outside catalog.plans (["starter", "pro"]) — the
    // benefits lookup must not be gated on membership in catalog.plans.
    expect(result.currentTier.benefits).toEqual([{ labelKey: "plan.free.benefit.core" }]);
    expect(result.subscription).toBeNull();
    expect(result.canPurchase).toBe(true);
    expect("contact" in result).toBe(false);
    expect("priceNoteKey" in result).toBe(false);
    expect(result.plans).toHaveLength(2);
    expect(planOf(result, "starter")?.action).toBe("checkout");
    expect(planOf(result, "starter")?.price?.unitAmount).toBe(900);
    expect(planOf(result, "pro")?.action).toBe("checkout");
    expect(planOf(result, "pro")?.price?.unitAmount).toBe(1900);
  });
});

// =============================================================================
// 2. start-plan-checkout — resolves the live (non-legacy) price + builds
//    baseUrl-origin URLs, preserving a baseUrl path-prefix.
// =============================================================================

describe("start-plan-checkout — no existing subscription", () => {
  test("pro tier resolves to price_pro, not the inactive legacy price; URLs use baseUrl", async () => {
    const result = await startCheckout(adminFor(7002));

    expect(result.url).toBe("https://mock.example/checkout/price_pro");
    expect(checkoutCalls).toHaveLength(1);
    expect(checkoutCalls[0]).toEqual({
      priceId: "price_pro",
      successUrl: "https://app.example.com/billing/success",
      cancelUrl: "https://app.example.com/billing/cancel",
      mode: "subscription",
    });
  });
});

describe("start-plan-checkout — consumerProtection off", () => {
  test("start-plan-checkout without consumerProtection needs and records no consent", async () => {
    const admin = adminFor(7090);
    await startCheckout(admin);
    expect(checkoutCalls).toHaveLength(1);
    const events = await loadAggregate(
      stack.db,
      subscriptionAggregateId(admin.tenantId),
      admin.tenantId as never,
      { includeArchived: true },
    );
    expect(
      events.filter((e) => e.type === "billing-foundation:event:checkout-consent-recorded"),
    ).toEqual([]);
  });
});

// =============================================================================
// 3. Tier outside catalog.plans is rejected by the zod enum before the handler runs.
// =============================================================================

describe("start-plan-checkout / switch-plan — tier outside the catalog", () => {
  test("start-plan-checkout rejects a tier not in catalog.plans", async () => {
    const error = await startCheckoutErr(adminFor(7003), stack, "pilot");
    // Rejected by the zod z.enum(catalog.plans) schema before the handler runs.
    expect(error.httpStatus).toBe(400);
  });

  test("switch-plan rejects a tier not in catalog.plans", async () => {
    const error = await switchPlanErr(await subscribedAdmin(7004), "free");
    expect(error.httpStatus).toBe(400);
  });
});

// =============================================================================
// 4. Active non-terminal subscription — query shows current/switch, checkout
//    is blocked, payment-mode checkout on create-checkout-session stays open.
// =============================================================================

describe("active subscription — checkout blocked, switch offered", () => {
  test("query: starter is current, pro is switchable", async () => {
    const result = await billingPlans(await subscribedAdmin(7005));
    expect(planOf(result, "starter")?.isCurrent).toBe(true);
    expect(planOf(result, "starter")?.action).toBe("current");
    expect(planOf(result, "pro")?.action).toBe("switch");
  });

  test("start-plan-checkout is a conflict while a non-terminal subscription exists", async () => {
    const error = await startCheckoutErr(await subscribedAdmin(7006));
    expect(error.httpStatus).toBe(409);
  });

  test("create-checkout-session mode:subscription is rejected the same way", async () => {
    const error = await createCheckoutErr(await subscribedAdmin(7007));
    expect(error.httpStatus).toBe(409);
  });

  test("create-checkout-session mode:payment stays allowed on an active subscription", async () => {
    const result = await stack.http.writeOk<{ url: string }>(
      CREATE_CHECKOUT,
      checkoutPayload({ priceId: "price_topup_credits", mode: "payment" }),
      await subscribedAdmin(7008),
    );
    expect(result.url).toBe("https://mock.example/checkout/price_topup_credits");
    // The plugin receives mode:"payment", not silently defaulted
    // to "subscription" or dropped.
    expect(checkoutCalls[0]?.mode).toBe("payment");
  });

  test("mode:payment rejects a priceId outside the provider's oneOffPriceIds", async () => {
    const error = await createCheckoutErr(adminFor(7025), {
      priceId: "price_not_on_allowlist",
      mode: "payment",
    });
    expect(error.httpStatus).toBe(422);
    expect(error.i18nKey).toBe("billing-foundation.errors.unknownPrice");
  });

  // Ordering pin: mode:"payment" runs the billing-enabled gate BEFORE the
  // oneOffPriceIds allowlist check, same as mode:"subscription" already did.
  // Without this order, a disabled provider would leak "unknown_price" (a
  // provider-shape detail) instead of the generic "billing disabled" signal.
  test("mode:payment with billing disabled fails feature_disabled, not unknown_price", async () => {
    billingEnabled = false;
    const error = await createCheckoutErr(adminFor(7026), {
      priceId: "price_not_on_allowlist",
      mode: "payment",
    });
    expect(error.httpStatus).toBe(403);
  });
});

// =============================================================================
// 5. switch-plan — payload passed to createPlanSwitchSession, self-switch and
//    no-subscription both rejected.
// =============================================================================

describe("switch-plan", () => {
  test("pro switch passes subscription id, target price, allowed prices, returnUrl", async () => {
    const admin = await subscribedAdmin(7009, { providerSubscriptionId: "sub_switch_7009" });

    const result = await stack.http.writeOk<{ url: string }>(
      SubscriptionFoundationHandlers.switchPlan,
      { tier: "pro" },
      admin,
    );

    expect(result.url).toBe("https://mock.example/portal/switch/price_pro");
    expect(switchCalls).toHaveLength(1);
    expect(switchCalls[0]).toEqual({
      providerSubscriptionId: "sub_switch_7009",
      targetPriceId: "price_pro",
      allowedPriceIds: expect.arrayContaining(["price_starter", "price_pro"]),
      returnUrl: "https://app.example.com/billing/success",
    });
  });

  test("switching to the current tier is a conflict", async () => {
    const error = await switchPlanErr(await subscribedAdmin(7010), "starter");
    expect(error.httpStatus).toBe(409);
  });

  test("switching without any subscription is a conflict", async () => {
    const error = await switchPlanErr(adminFor(7011));
    expect(error.httpStatus).toBe(409);
  });

  test("a subscription scheduled to cancel cannot switch and is offered as unavailable", async () => {
    const admin = await subscribedAdmin(7034, {
      providerSubscriptionId: "sub_switch_7034",
      cancelAtIso: "2026-07-01T00:00:00Z",
    });

    expect(planOf(await billingPlans(admin), "pro")?.action).toBe("unavailable");

    const error = await switchPlanErr(admin);
    expect(error.httpStatus).toBe(409);
    expect(error.i18nKey).toBe("billing-foundation.errors.cancellationScheduled");
    expect(switchCalls).toHaveLength(0);
  });

  test("two tiers sharing one Stripe product surface as a 422, not a 500", async () => {
    const admin = await subscribedAdmin(7024, { providerSubscriptionId: "sub_switch_7024" });
    switchPlanErrorMode = "plan_tiers_share_product";

    const error = await switchPlanErr(admin);
    expect(error.httpStatus).toBe(422);
    expect(error.i18nKey).toBe("billing-foundation.errors.planTiersShareProduct");
    expect(error.details).toMatchObject({ reason: "plan_tiers_share_product" });
  });
});

// =============================================================================
// 6. Canceled (terminal) subscription — treated like "no subscription" for
//    checkout purposes, old provider-customer-id carried forward.
// =============================================================================

describe("canceled subscription — fresh checkout, old customer-id reused", () => {
  test("query offers checkout again; start-plan-checkout forwards providerCustomerId", async () => {
    const admin = await subscribedAdmin(7012, {
      providerEventId: "evt_7012_create",
      providerCustomerId: "cus_7012_old",
    });
    await createSubscription(admin.tenantId, {
      providerEventId: "evt_7012_cancel",
      status: SubscriptionStatuses.canceled,
      tier: "starter",
      providerCustomerId: "cus_7012_old",
    });

    expect(planOf(await billingPlans(admin), "starter")?.action).toBe("checkout");

    const checkout = await startCheckout(admin);
    expect(checkout.url).toBe("https://mock.example/checkout/price_pro");
    expect(checkoutCalls[0]?.providerCustomerId).toBe("cus_7012_old");
  });
});

// =============================================================================
// 7. isBillingEnabled false — disabled, no live prices fetched, checkout gated.
// =============================================================================

describe("isBillingEnabled: false", () => {
  test("query reports disabled with no prices; non-current plans are unavailable", async () => {
    billingEnabled = false;
    const result = await billingPlans(adminFor(7013));
    expect(result.enabled).toBe(false);
    for (const plan of result.plans) expect(plan.price).toBeNull();
    expectAllUnavailable(result);
  });

  test("start-plan-checkout throws feature_disabled", async () => {
    billingEnabled = false;
    const error = await startCheckoutErr(adminFor(7014));
    expect(error.httpStatus).toBe(403);
  });

  test("switch-plan throws feature_disabled", async () => {
    const admin = await subscribedAdmin(7017);
    billingEnabled = false;
    const error = await switchPlanErr(admin);
    expect(error.httpStatus).toBe(403);
  });
});

// =============================================================================
// 7b. switch-plan across providers — the tenant's active subscription lives
//     on a different provider than the catalog resolves.
// =============================================================================

describe("switch-plan — subscription on a different provider than the catalog", () => {
  test("rejected with a conflict instead of calling the wrong provider's plugin", async () => {
    const admin = await subscribedAdmin(7018, {
      providerName: "mock-other-provider",
      providerSubscriptionId: "sub_other_7018",
    });
    const error = await switchPlanErr(admin);
    expect(error.httpStatus).toBe(409);
    expect(error.i18nKey).toBe("billing-foundation.errors.providerMismatch");
    expect(switchCalls).toHaveLength(0);
  });
});

// =============================================================================
// 8. retrievePrices throws — query still resolves, prices null, checkout blocked.
// =============================================================================

describe("retrievePrices throws", () => {
  test("query stays ok with null prices and unavailable actions", async () => {
    retrievePricesMode = "throw";
    const result = await billingPlans(adminFor(7015));
    for (const plan of result.plans) expect(plan.price).toBeNull();
    expectAllUnavailable(result);
  });

  test("start-plan-checkout rejects with price_unavailable", async () => {
    retrievePricesMode = "throw";
    const error = await startCheckoutErr(adminFor(7016));
    expect(error.httpStatus).toBe(422);
  });
});

// =============================================================================
// 9. create-checkout-session hardening — foreign origin, unknown price,
//    a price mapping to a tier outside catalog.plans.
// =============================================================================

describe("create-checkout-session — redirect + price hardening", () => {
  test.each<[string, number, Record<string, unknown>, Record<string, unknown>]>([
    [
      "a foreign successUrl origin",
      7017,
      { successUrl: "https://evil.example/success" },
      {
        httpStatus: 422,
        i18nKey: "billing-foundation.errors.redirectOriginNotAllowed",
        details: { reason: "redirect_origin_not_allowed" },
      },
    ],
    [
      "an unknown priceId",
      7018,
      { priceId: "price_does_not_exist" },
      {
        httpStatus: 422,
        i18nKey: "billing-foundation.errors.unknownPrice",
        details: { reason: "unknown_price" },
      },
    ],
    [
      "a priceId mapping to a tier outside catalog.plans",
      7019,
      { priceId: "price_pilot" },
      { httpStatus: 422 },
    ],
  ])("%s is rejected", async (_name, tenantNumber, overrides, expected) => {
    const error = await createCheckoutErr(adminFor(tenantNumber), overrides);
    expect(error).toMatchObject(expected);
  });
});

// =============================================================================
// 10. Roles — a view-only role sees the catalog read-only, purchase-actions
//     are 403 for it.
// =============================================================================

function memberFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["Member"],
  });
}

describe("roles — view-only access without purchase rights", () => {
  const contactCard = {
    labelKey: "plan.enterprise.label",
    benefits: [{ labelKey: "plan.enterprise.benefit", params: { seats: 50 } }],
    actionLabelKey: "plan.enterprise.action",
    href: "mailto:sales@example.com",
  };

  const roleStack = setupTestStackForSuite(() => ({
    features: [
      ...tenantLifecycleFeatures(),
      createBillingFoundationFeature({
        baseUrl: "https://app.example.com",
        catalog: catalog({
          viewRoles: ["TenantAdmin", "SystemAdmin", "Member"],
          contact: contactCard,
          priceNoteKey: "plan.priceNote",
        }),
      }),
      mockPlanProviderFeature,
    ],
  }));

  test("a Member (view-only) sees canPurchase:false and unavailable actions", async () => {
    const result = await billingPlans(memberFor(7020), roleStack);
    expect(result.canPurchase).toBe(false);
    expectAllUnavailable(result);
  });

  test("a view-only Member still receives the configured contact card unchanged", async () => {
    const result = await billingPlans(memberFor(7022), roleStack);
    expect(result.contact).toEqual(contactCard);
    expect(result.priceNoteKey).toBe("plan.priceNote");
  });

  test("a Member is rejected with 403 on start-plan-checkout", async () => {
    const error = await startCheckoutErr(memberFor(7021), roleStack);
    expect(error.httpStatus).toBe(403);
  });
});

// =============================================================================
// 11. Stale-incomplete checkout gate — a separate stack with an injectable
//     `now` (the event's own modified_at/inserted_at stays real, only the
//     gate's clock is controlled) so both a fresh and a >24h-stale
//     `incomplete` subscription are reachable without waiting real time.
// =============================================================================

describe("stale-incomplete subscription — injected clock", () => {
  let clock: () => Temporal.Instant;

  const clockStack = setupTestStackForSuite(() => {
    clock = () => Temporal.Now.instant();

    return {
      features: [
        ...tenantLifecycleFeatures(),
        createBillingFoundationFeature({
          baseUrl: "https://app.example.com",
          catalog: catalog(),
          now: () => clock(),
        }),
        mockPlanProviderFeature,
      ],
    };
  });

  beforeEach(() => {
    clock = () => Temporal.Now.instant();
  });

  const incomplete = { status: SubscriptionStatuses.incomplete };

  test("(a) a fresh incomplete subscription still blocks checkout as paymentPending", async () => {
    const admin = await subscribedAdmin(7022, incomplete, clockStack);

    const result = await billingPlans(admin, clockStack);
    expect(planOf(result, "starter")?.action).toBe("paymentPending");

    const error = await startCheckoutErr(admin, clockStack);
    expect(error.httpStatus).toBe(409);
  });

  test("(b) a stale (>24h) incomplete subscription allows a fresh checkout again", async () => {
    const admin = await subscribedAdmin(7023, incomplete, clockStack);
    clock = () => Temporal.Now.instant().add({ hours: 25 });

    const result = await billingPlans(admin, clockStack);
    expect(planOf(result, "starter")?.action).toBe("checkout");

    const checkout = await startCheckout(admin, clockStack);
    expect(checkout.url).toBe("https://mock.example/checkout/price_pro");
  });
});

// =============================================================================
// 12. create-portal-session — returnUrl computation + strict payload
// =============================================================================

function openPortal(user: SessionUser, on: TestStack = stack) {
  return on.http.writeOk<{ url: string }>(
    SubscriptionFoundationHandlers.createPortalSession,
    {},
    user,
  );
}

describe("create-portal-session — returnUrl computation", () => {
  test("without catalog.returnPath, returnUrl is baseUrl alone", async () => {
    const admin = await subscribedAdmin(7027);

    const result = await openPortal(admin);
    expect(result.url).toBe(`https://mock.example/portal/cus_${admin.tenantId}`);
    expect(portalCalls).toHaveLength(1);
    expect(portalCalls[0]?.returnUrl).toBe("https://app.example.com");
  });

  // The schema is z.object({}).strict().
  test("a client-supplied returnUrl is rejected", async () => {
    const error = await stack.http.writeErr(
      SubscriptionFoundationHandlers.createPortalSession,
      { returnUrl: "https://evil.example" },
      adminFor(7028),
    );
    expect(error.httpStatus).toBe(400);
    expect(error.code).toBe("validation_error");
  });

  describe("with catalog.returnPath configured", () => {
    const returnPathStack = setupTestStackForSuite(() => ({
      features: [
        ...tenantLifecycleFeatures(),
        createBillingFoundationFeature({
          baseUrl: "https://app.example.com",
          catalog: catalog({ returnPath: "/billing/portal-return" }),
        }),
        mockPlanProviderFeature,
      ],
    }));

    test("returnUrl is baseUrl + returnPath", async () => {
      await openPortal(await subscribedAdmin(7029, {}, returnPathStack), returnPathStack);
      expect(portalCalls.at(-1)?.returnUrl).toBe("https://app.example.com/billing/portal-return");
    });
  });
});

// =============================================================================
// 13. create-portal-session — catalog.purchaseRoles gates who may open the
//     portal: only that role gets in, everyone else is 403.
// =============================================================================

describe("create-portal-session — catalog.purchaseRoles", () => {
  const purchaseRoleStack = setupTestStackForSuite(() => ({
    features: [
      ...tenantLifecycleFeatures(),
      createBillingFoundationFeature({
        baseUrl: "https://app.example.com",
        catalog: catalog({ purchaseRoles: ["Admin"] }),
      }),
      mockPlanProviderFeature,
    ],
  }));

  async function subscribedUser(tenantNumber: number, role: string) {
    const tenantId = testTenantId(tenantNumber);
    await createSubscription(tenantId, { tier: "starter" }, purchaseRoleStack);
    return createTestUser({ id: tenantNumber, tenantId, roles: [role] });
  }

  test("a user with only the configured purchase-role gets 200", async () => {
    const result = await openPortal(await subscribedUser(7030, "Admin"), purchaseRoleStack);
    expect(result.url).toBeTruthy();
  });

  test("a user without the configured purchase-role gets 403", async () => {
    const error = await purchaseRoleStack.http.writeErr(
      SubscriptionFoundationHandlers.createPortalSession,
      {},
      await subscribedUser(7031, "TenantAdmin"),
    );
    expect(error.httpStatus).toBe(403);
  });
});

// =============================================================================
// 14. No provider registered at all — billing-plans stays enabled:false,
//     every plan unavailable, start-plan-checkout fails feature_disabled.
// =============================================================================

describe("no subscription-provider mounted at all", () => {
  // Unnamed provider: nothing to resolve, so billing is simply not live yet.
  const { providerName: _providerName, ...unnamedProviderCatalog } = catalog();

  const noProviderStack = setupTestStackForSuite(() => ({
    features: [
      ...tenantLifecycleFeatures(),
      createBillingFoundationFeature({
        baseUrl: "https://app.example.com",
        catalog: unnamedProviderCatalog,
      }),
      // Deliberately no provider plugin mounted.
    ],
  }));

  test("billing-plans: enabled:false, every plan unavailable", async () => {
    const result = await billingPlans(adminFor(7032), noProviderStack);
    expect(result.enabled).toBe(false);
    expectAllUnavailable(result);
  });

  test("start-plan-checkout: feature_disabled", async () => {
    const error = await startCheckoutErr(adminFor(7033), noProviderStack);
    expect(error.httpStatus).toBe(403);
    expect(error.i18nKey).toBe("errors.feature.disabled");
  });
});

describe("catalog.providerName names a provider that is not registered", () => {
  const typoStack = setupTestStackForSuite(() => ({
    features: [
      ...tenantLifecycleFeatures(),
      createBillingFoundationFeature({
        baseUrl: "https://app.example.com",
        catalog: catalog({ providerName: "typo-provider" }),
      }),
    ],
  }));

  test("billing-plans fails unconfigured instead of rendering disabled", async () => {
    const error = await typoStack.http.queryErr(BILLING_PLANS, {}, adminFor(7034));
    expect(error.i18nKey).toBe("errors.unconfigured");
  });
});

// =============================================================================
// 14. start-plan-checkout — automaticTax and the running app trial
// =============================================================================

describe("start-plan-checkout — automaticTax and trial end", () => {
  const NOW = Temporal.Instant.from("2027-01-10T00:00:00Z");
  const DAY_MS = 24 * 60 * 60 * 1000;

  type ExtrasCall = {
    priceId: string;
    mode?: string;
    automaticTax?: boolean;
    trialEndsAtEpochMs?: number;
  };
  const extrasCalls: ExtrasCall[] = [];
  let trialEnd: number | null = null;

  function extrasProviderFeature(
    providerName: string,
    capabilities: { supportsAutomaticTax?: true; supportsTrialEnd?: true },
  ) {
    return defineFeature(`test-${providerName}`, (r) => {
      r.requires({ features: ["billing-foundation"] });
      const plugin: SubscriptionProviderPlugin = {
        verifyAndParseWebhook: async () => null,
        priceToTier: PRICE_TO_TIER,
        isBillingEnabled: async () => true,
        retrievePrices: async (_ctx, priceIds) =>
          PRICES.filter((p) => priceIds.includes(p.priceId)),
        createCheckoutSession: async (_ctx, options) => {
          extrasCalls.push({
            priceId: options.priceId,
            ...(options.mode && { mode: options.mode }),
            ...(options.automaticTax !== undefined && { automaticTax: options.automaticTax }),
            ...(options.trialEndsAtEpochMs !== undefined && {
              trialEndsAtEpochMs: options.trialEndsAtEpochMs,
            }),
          });
          return {
            url: `https://mock.example/checkout/${options.priceId}`,
            providerCheckoutId: `cs_${options.priceId}`,
          };
        },
        ...capabilities,
      };
      r.applyExtension({ name: "subscriptionProvider", entity: providerName, ...plugin });
    });
  }

  async function extrasStack(
    providerName: string,
    capabilities: { supportsAutomaticTax?: true; supportsTrialEnd?: true },
    catalogExtras: Partial<BillingPlanCatalog<PlanTier>>,
  ): Promise<TestStack> {
    return setupTestStack({
      features: [
        ...tenantLifecycleFeatures(),
        createBillingFoundationFeature({
          baseUrl: "https://app.example.com",
          catalog: catalog({ providerName, ...catalogExtras }),
          now: () => NOW,
        }),
        extrasProviderFeature(providerName, capabilities),
      ],
    });
  }

  const trialCatalog = {
    trialEndsAtEpochMs: async () => trialEnd,
  } satisfies Partial<BillingPlanCatalog<PlanTier>>;

  let fullStack: TestStack;
  let taxOnlyStack: TestStack;
  let plainStack: TestStack;

  beforeAll(async () => {
    fullStack = await extrasStack(
      "mock-full-provider",
      { supportsAutomaticTax: true, supportsTrialEnd: true },
      { automaticTax: true, ...trialCatalog },
    );
    taxOnlyStack = await extrasStack(
      "mock-tax-only-provider",
      { supportsAutomaticTax: true },
      { automaticTax: true, ...trialCatalog },
    );
    plainStack = await extrasStack("mock-plain-provider", {}, { automaticTax: true });
  });

  afterAll(async () => {
    await fullStack.cleanup();
    await taxOnlyStack.cleanup();
    await plainStack.cleanup();
  });

  beforeEach(() => {
    extrasCalls.length = 0;
    trialEnd = null;
  });

  const onTerms = { priceId: "price_pro", mode: "subscription", automaticTax: true };

  test("a catalog with automaticTax hands automaticTax to the provider", async () => {
    await startCheckout(adminFor(7301), fullStack);
    expect(extrasCalls).toEqual([onTerms]);
  });

  test("a running app trial hands its end to the provider", async () => {
    trialEnd = NOW.epochMilliseconds + 27 * DAY_MS;
    await startCheckout(adminFor(7302), fullStack);
    expect(extrasCalls).toEqual([{ ...onTerms, trialEndsAtEpochMs: trialEnd }]);
  });

  test("create-checkout-session sells a catalog plan on the same terms, whatever the caller sends", async () => {
    trialEnd = NOW.epochMilliseconds + 27 * DAY_MS;
    for (const [index, extra] of [{}, { automaticTax: false }].entries()) {
      await fullStack.http.writeOk(
        CREATE_CHECKOUT,
        checkoutPayload({ providerName: "mock-full-provider", ...extra }),
        adminFor(7310 + index),
      );
    }
    const onCatalogTerms = {
      priceId: "price_pro",
      automaticTax: true,
      trialEndsAtEpochMs: trialEnd,
    };
    expect(extrasCalls).toEqual([onCatalogTerms, onCatalogTerms]);
  });

  test("create-checkout-session refuses a catalog plan through a provider the catalog does not sell with", async () => {
    trialEnd = NOW.epochMilliseconds + 27 * DAY_MS;
    const twoProviders = await setupTestStack({
      features: [
        ...tenantLifecycleFeatures(),
        createBillingFoundationFeature({
          baseUrl: "https://app.example.com",
          catalog: catalog({
            providerName: "mock-full-provider",
            automaticTax: true,
            ...trialCatalog,
          }),
          now: () => NOW,
        }),
        extrasProviderFeature("mock-full-provider", {
          supportsAutomaticTax: true,
          supportsTrialEnd: true,
        }),
        extrasProviderFeature("mock-uncatalogued-provider", {}),
      ],
    });
    try {
      const res = await twoProviders.http.write(
        CREATE_CHECKOUT,
        checkoutPayload({ providerName: "mock-uncatalogued-provider" }),
        adminFor(7320),
      );
      expect(res.status).toBe(422);
      expect(extrasCalls).toEqual([]);
    } finally {
      await twoProviders.cleanup();
    }
  });

  test("the catalog callback gets the buyer's tenant", async () => {
    const seen: string[] = [];
    const recording = await extrasStack(
      "mock-recording-provider",
      { supportsAutomaticTax: true, supportsTrialEnd: true },
      {
        trialEndsAtEpochMs: async (_db, tenantId) => {
          seen.push(tenantId);
          return null;
        },
      },
    );
    try {
      const admin = adminFor(7303);
      await startCheckout(admin, recording);
      expect(seen).toEqual([admin.tenantId]);
    } finally {
      await recording.cleanup();
    }
  });

  test("a trial that already ended or none at all is a normal purchase", async () => {
    trialEnd = NOW.epochMilliseconds - DAY_MS;
    await startCheckout(adminFor(7304), fullStack);
    trialEnd = null;
    await startCheckout(adminFor(7305), fullStack);
    expect(extrasCalls).toHaveLength(2);
    for (const call of extrasCalls) expect(call).not.toHaveProperty("trialEndsAtEpochMs");
  });

  test("a catalog without the new fields sends neither to the provider", async () => {
    const legacy = await extrasStack(
      "mock-legacy-provider",
      { supportsAutomaticTax: true, supportsTrialEnd: true },
      {},
    );
    try {
      await startCheckout(adminFor(7306), legacy);
      expect(extrasCalls).toEqual([{ priceId: "price_pro", mode: "subscription" }]);
    } finally {
      await legacy.cleanup();
    }
  });

  test("a provider without automaticTax support answers 422", async () => {
    const error = await startCheckoutErr(adminFor(7307), plainStack);
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: "automatic_tax_not_supported" });
    expect(extrasCalls).toEqual([]);
  });

  test("a provider without trial-end support answers 422 during a trial", async () => {
    trialEnd = NOW.epochMilliseconds + 20 * DAY_MS;
    const error = await startCheckoutErr(adminFor(7308), taxOnlyStack);
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: "trial_end_not_supported" });
    expect(extrasCalls).toEqual([]);
  });

  test("a provider without trial-end support still sells when no trial is running", async () => {
    await startCheckout(adminFor(7309), taxOnlyStack);
    expect(extrasCalls).toEqual([onTerms]);
  });
});
