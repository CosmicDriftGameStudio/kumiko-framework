// The plan catalog: what the billing-plans query offers and what start-plan-checkout and
// switch-plan do with it, by subscription, role, provider state and clock.

import { afterEach, describe, expect, test } from "bun:test";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { BillingPlansResult } from "../types.ts";
import { SubscriptionEventTypes, SubscriptionStatuses } from "../web/constants.ts";
import {
  actionsOf,
  BASE_URL,
  BILLING_PLANS,
  billingSuite,
  planCatalog,
  stageProvider,
  TOPUP_PRICE,
} from "./billing-stage.ts";
import { priceRow } from "./ledgered-subscription.ts";

const ALL_UNAVAILABLE = { starter: "unavailable", pro: "unavailable" };
const pricesOf = ({ plans }: BillingPlansResult) => plans.map(({ price }) => price);

describe("one catalog for everyone", () => {
  let now = () => Temporal.Now.instant();
  afterEach(() => {
    now = () => Temporal.Now.instant();
  });
  const priceless = new Set<string>();
  const stripe = stageProvider("stripe", {
    // The catalog sells no pilot tier; the legacy price is inactive, so pro has one live price.
    priceToTier: {
      price_starter: "starter",
      price_pro: "pro",
      price_pro_legacy: "pro",
      price_pilot: "pilot",
    },
    retrievePrices: async ({ user }, priceIds) => {
      if (priceless.has(user.tenantId)) throw new Error("mock provider price lookup failed");
      const prices = [
        priceRow("price_starter", 900, "month"),
        priceRow("price_pro", 1900, "month"),
        { ...priceRow("price_pro_legacy", 1500, "month"), active: false },
      ];
      return prices.filter(({ priceId }) => priceIds.includes(priceId));
    },
  });
  const { as } = billingSuite({
    billing: { catalog: planCatalog(), now: () => now() },
    providers: [stripe, stageProvider("paypal")],
  });

  async function subscriber(change: Parameters<ReturnType<typeof as>["send"]>[0] = {}) {
    const buyer = as();
    await buyer.send({ tier: "starter", ...change });
    return buyer;
  }

  test("without a subscription both plans can be bought at their live price", async () => {
    const plans = await as().plans();
    expect(plans).toMatchObject({
      enabled: true,
      // Outside the catalog's plans, and still described.
      currentTier: { tier: "free", benefits: [{ labelKey: "plan.free.benefit.core" }] },
      subscription: null,
      canPurchase: true,
    });
    expect(plans).not.toHaveProperty("contact");
    expect(plans).not.toHaveProperty("priceNoteKey");
    expect(actionsOf(plans)).toEqual({ starter: "checkout", pro: "checkout" });
    expect(pricesOf(plans)).toMatchObject([{ unitAmount: 900 }, { unitAmount: 1900 }]);
  });

  test("start-plan-checkout opens the live price and needs no consent", async () => {
    const buyer = as();
    expect((await buyer.startPlan("pro"))["url"]).toBe("https://mock.example/checkout/price_pro");
    expect(buyer.sessions("createCheckoutSession")).toEqual([
      {
        priceId: "price_pro",
        tenantId: buyer.tenantId,
        successUrl: `${BASE_URL}/billing/success`,
        cancelUrl: `${BASE_URL}/billing/cancel`,
        mode: "subscription",
      },
    ]);
    expect(await buyer.subscriptionEvents({ includeArchived: true })).toEqual([]);
  });

  test("a tier outside the catalog is refused by start and switch", async () => {
    expect((await as().startPlanRefusal("pilot")).httpStatus).toBe(400);
    expect((await (await subscriber()).switchPlanRefusal("free")).httpStatus).toBe(400);
  });

  test("a subscriber can switch, not buy a second plan, and still buy one-off", async () => {
    const buyer = await subscriber();
    const plans = await buyer.plans();
    expect(actionsOf(plans)).toEqual({ starter: "current", pro: "switch" });
    expect(plans.plans.map(({ isCurrent }) => isCurrent)).toEqual([true, false]);

    expect((await buyer.startPlanRefusal()).httpStatus).toBe(409);
    expect((await buyer.checkoutRefusal()).httpStatus).toBe(409);

    const { url } = await buyer.checkout({ priceId: TOPUP_PRICE, mode: "payment" });
    expect(url).toBe(`https://mock.example/checkout/${TOPUP_PRICE}`);
    expect(buyer.sessions("createCheckoutSession")).toEqual([
      expect.objectContaining({ mode: "payment" }),
    ]);

    // The catalog names no return path of its own.
    await buyer.portal();
    expect(buyer.sessions("createPortalSession")).toEqual([
      { providerCustomerId: `cus_${buyer.tenantId}`, returnUrl: BASE_URL },
    ]);
  });

  test("switch-plan hands subscription, target and allowed prices to the provider", async () => {
    const buyer = await subscriber();
    expect((await buyer.switchPlan("pro"))["url"]).toBe("https://mock.example/switch/price_pro");
    expect(buyer.sessions("createPlanSwitchSession")).toEqual([
      {
        providerSubscriptionId: `sub_${buyer.tenantId}`,
        targetPriceId: "price_pro",
        allowedPriceIds: expect.arrayContaining(["price_starter", "price_pro"]),
        returnUrl: `${BASE_URL}/billing/success`,
      },
    ]);
  });

  test("a switch to the current tier or without a subscription is a conflict", async () => {
    expect((await (await subscriber()).switchPlanRefusal("starter")).httpStatus).toBe(409);
    expect((await as().switchPlanRefusal()).httpStatus).toBe(409);
  });

  test("a subscription scheduled to cancel cannot switch", async () => {
    const buyer = await subscriber({ cancelAt: "2026-07-01T00:00:00Z" });
    expect(actionsOf(await buyer.plans())["pro"]).toBe("unavailable");
    expect(await buyer.switchPlanRefusal()).toMatchObject({
      httpStatus: 409,
      i18nKey: "billing-foundation.errors.cancellationScheduled",
    });
    expect(buyer.sessions("createPlanSwitchSession")).toEqual([]);
  });

  test("a subscription at another provider cannot switch here", async () => {
    const buyer = await subscriber({ providerName: "paypal" });
    expect(await buyer.switchPlanRefusal()).toMatchObject({
      httpStatus: 409,
      i18nKey: "billing-foundation.errors.providerMismatch",
    });
    expect(buyer.sessions("createPlanSwitchSession")).toEqual([]);
  });

  test("two tiers sharing one product surface as a 422, not a 500", async () => {
    const buyer = await subscriber();
    const i18nKey = "billing-foundation.errors.planTiersShareProduct";
    const reason = "plan_tiers_share_product";
    const message = "mock provider: allowed prices share a product";
    stripe.refusing.set(buyer.tenantId, new UnprocessableError(reason, { i18nKey, message }));
    const expected = { httpStatus: 422, i18nKey, details: { reason } };
    expect(await buyer.switchPlanRefusal()).toMatchObject(expected);
  });

  test("after a cancellation the plan can be bought again as the same customer", async () => {
    const providerCustomerId = "cus_old";
    const buyer = await subscriber({ providerCustomerId });
    await buyer.send({
      type: SubscriptionEventTypes.canceled,
      status: SubscriptionStatuses.canceled,
      tier: "starter",
      providerCustomerId,
    });
    expect(actionsOf(await buyer.plans())["starter"]).toBe("checkout");
    expect((await buyer.startPlan())["url"]).toBe("https://mock.example/checkout/price_pro");
    expect(buyer.sessions("createCheckoutSession")).toEqual([
      expect.objectContaining({ providerCustomerId }),
    ]);
  });

  test("with billing switched off nothing is priced, sold or switched", async () => {
    const [buyer, subscribed] = [as(), await subscriber()];
    for (const { tenantId } of [buyer, subscribed]) stripe.setBillingEnabled(tenantId, false);
    const plans = await buyer.plans();
    expect(plans.enabled).toBe(false);
    expect(pricesOf(plans)).toEqual([null, null]);
    expect(actionsOf(plans)).toEqual(ALL_UNAVAILABLE);
    expect((await buyer.startPlanRefusal()).httpStatus).toBe(403);
    expect((await subscribed.switchPlanRefusal()).httpStatus).toBe(403);
    // Not unknown_price: that would tell what the switched-off provider sells.
    const unknown = { priceId: "price_not_on_allowlist", mode: "payment" };
    expect((await buyer.checkoutRefusal(unknown)).httpStatus).toBe(403);
  });

  test("when the price lookup fails the plans stay listed, without price or sale", async () => {
    const buyer = as();
    priceless.add(buyer.tenantId);
    const plans = await buyer.plans();
    expect(pricesOf(plans)).toEqual([null, null]);
    expect(actionsOf(plans)).toEqual(ALL_UNAVAILABLE);
    expect((await buyer.startPlanRefusal()).httpStatus).toBe(422);
  });

  const unknownPrice = {
    i18nKey: "billing-foundation.errors.unknownPrice",
    details: { reason: "unknown_price" },
  };
  test.each([
    [
      "a foreign return origin",
      { successUrl: "https://evil.example/success" },
      {
        i18nKey: "billing-foundation.errors.redirectOriginNotAllowed",
        details: { reason: "redirect_origin_not_allowed" },
      },
    ],
    ["an unknown price", { priceId: "price_does_not_exist" }, unknownPrice],
    ["a one-off price off the allowlist", { priceId: "price_x", mode: "payment" }, unknownPrice],
    ["the price of a tier outside the catalog", { priceId: "price_pilot" }, {}],
  ])("create-checkout-session refuses %s", async (_name, change, expected) => {
    const refusal = await as().checkoutRefusal(change);
    expect(refusal).toMatchObject({ httpStatus: 422, ...expected });
  });

  test("an unpaid first payment blocks a new checkout for a day", async () => {
    const buyer = await subscriber({ status: SubscriptionStatuses.incomplete });
    expect(actionsOf(await buyer.plans())["starter"]).toBe("paymentPending");
    expect((await buyer.startPlanRefusal()).httpStatus).toBe(409);

    now = () => Temporal.Now.instant().add({ hours: 25 });
    expect(actionsOf(await buyer.plans())["starter"]).toBe("checkout");
    expect((await buyer.startPlan())["url"]).toBe("https://mock.example/checkout/price_pro");
  });
});

describe("roles of the catalog", () => {
  const contact = {
    labelKey: "plan.enterprise.label",
    benefits: [{ labelKey: "plan.enterprise.benefit", params: { seats: 50 } }],
    actionLabelKey: "plan.enterprise.action",
    href: "mailto:sales@example.com",
  };
  const catalog = planCatalog({
    viewRoles: ["Admin", "Member"],
    purchaseRoles: ["Admin"],
    contact,
    priceNoteKey: "plan.priceNote",
  });
  const { stack, as } = billingSuite({ billing: { catalog } });

  test("a view role sees plans, contact card and price note, and buys nothing", async () => {
    const member = as(userOfNewTenant(["Member"]));
    const plans = await member.plans();
    expect(plans.canPurchase).toBe(false);
    expect(actionsOf(plans)).toEqual(ALL_UNAVAILABLE);
    expect(plans.contact).toEqual(contact);
    expect(plans.priceNoteKey).toBe("plan.priceNote");
    expect((await member.startPlanRefusal()).httpStatus).toBe(403);
  });

  test("a purchase role buys, the default admin role neither sees nor buys", async () => {
    const admin = as(userOfNewTenant(["Admin"]));
    const plans = await admin.plans();
    expect(plans.canPurchase).toBe(true);
    expect(actionsOf(plans)).toEqual({ starter: "checkout", pro: "checkout" });
    expect((await admin.startPlan())["url"]).toBe("https://mock.example/checkout/price_pro");
    expect(admin.sessions("createCheckoutSession")).toEqual([
      expect.objectContaining({ priceId: "price_pro" }),
    ]);

    const tenantAdmin = as(colleagueOf(admin.user, ["TenantAdmin"]));
    const refusal = await stack.http.queryErr(BILLING_PLANS, {}, tenantAdmin.user);
    expect(refusal.httpStatus).toBe(403);
    expect((await tenantAdmin.startPlanRefusal()).httpStatus).toBe(403);
  });
});

describe("a catalog without its provider", () => {
  const { providerName: _providerName, ...unnamed } = planCatalog();
  const nobody = billingSuite({ billing: { catalog: unnamed }, providers: [] });
  const typo = billingSuite({
    billing: { catalog: planCatalog({ providerName: "typo-provider" }) },
    providers: [],
  });

  test("no provider at all means billing is not live yet", async () => {
    const buyer = nobody.as();
    const plans = await buyer.plans();
    expect(plans.enabled).toBe(false);
    expect(actionsOf(plans)).toEqual(ALL_UNAVAILABLE);
    expect(await buyer.startPlanRefusal()).toMatchObject({
      httpStatus: 403,
      i18nKey: "errors.feature.disabled",
    });
  });

  test("a named provider that is not registered is a configuration error", async () => {
    const refusal = await typo.stack.http.queryErr(BILLING_PLANS, {}, typo.as().user);
    expect(refusal.i18nKey).toBe("errors.unconfigured");
  });
});

describe("plan-offer", () => {
  const benefit = (name: string) => ({ labelKey: `plan.benefit.${name}` });
  const { stack, as } = billingSuite({
    billing: {
      catalog: planCatalog({
        benefits: (tier) => [
          benefit("core"),
          ...(tier === "free" ? [] : [benefit("domain")]),
          ...(tier === "pro" ? [benefit("tokens")] : []),
        ],
      }),
    },
  });

  test("says per feature from which plan it exists, without subscription data", async () => {
    const member = as(userOfNewTenant(["Member"]));
    const offer = await stack.http.queryOk("billing-foundation:query:plan-offer", {}, member.user);
    expect(offer).toMatchObject({
      currentTierLabelKey: "plan.free.label",
      canPurchase: false,
      features: [
        { labelKey: "plan.benefit.core", requiredTier: "starter", inPlan: true },
        { labelKey: "plan.benefit.domain", requiredTier: "starter", inPlan: false },
        { labelKey: "plan.benefit.tokens", requiredTier: "pro", inPlan: false },
      ],
    });
    expect(offer).not.toHaveProperty("subscription");
  });
});
