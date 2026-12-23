// create-checkout-session and create-portal-session without a plan catalog: which provider is
// asked, with which customer and return addresses, and which checkouts are turned away before it.

import { describe, expect, test } from "bun:test";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { CHECKOUT_START_RATE_LIMIT } from "../checkout-core.ts";
import type { OneOffCheckoutRequest } from "../types.ts";
import { SubscriptionFoundationHandlers, SubscriptionStatuses } from "../web/constants.ts";
import {
  BASE_URL,
  billingSuite,
  planCatalog,
  stageProvider,
  TOPUP_PRICE,
} from "./billing-stage.ts";

const topUp = { priceId: TOPUP_PRICE, mode: "payment" };
const subscriptionUrl = "https://mock.example/checkout/price_pro";
const topUpUrl = `https://mock.example/checkout/${TOPUP_PRICE}`;

describe("create-checkout-session", () => {
  const { stack, as } = billingSuite();

  test("the provider gets every field and its url is passed on, without any mode", async () => {
    const buyer = as();
    expect(await buyer.checkout()).toEqual({ url: subscriptionUrl, providerName: "stripe" });
    expect(buyer.sessions("createCheckoutSession")).toEqual([
      {
        priceId: "price_pro",
        tenantId: buyer.tenantId,
        successUrl: `${BASE_URL}/success`,
        cancelUrl: `${BASE_URL}/cancel`,
      },
    ]);
  });

  test("an unknown provider is named as not registered", async () => {
    const refusal = await as().checkoutRefusal({ providerName: "non-existent-provider" });
    expect(JSON.stringify(refusal)).toMatch(/not registered/);
  });

  test("without consumer protection both modes need no consent and record none", async () => {
    const buyer = as();
    expect((await buyer.checkout({ mode: "subscription" })).url).toBe(subscriptionUrl);
    expect((await buyer.checkout(topUp)).url).toBe(topUpUrl);
    const modes = buyer.sessions("createCheckoutSession").map(({ mode }) => mode);
    expect(modes).toEqual(["subscription", "payment"]);
    expect(await buyer.subscriptionEvents({ includeArchived: true })).toEqual([]);
    expect(await buyer.paymentEvents({ includeArchived: true })).toEqual([]);
  });

  test("the customer id of the tenant's own, even canceled subscription is passed on", async () => {
    const buyer = as();
    const providerCustomerId = "cus_existing";
    await buyer.send({ providerCustomerId, status: SubscriptionStatuses.canceled });
    await buyer.checkout({ priceId: "price_team", providerCustomerId });
    expect(buyer.sessions("createCheckoutSession")).toEqual([
      expect.objectContaining({ providerCustomerId }),
    ]);
  });

  test("another tenant's customer id is refused in both modes", async () => {
    const [owner, buyer] = [as(), as()];
    await owner.send();
    const providerCustomerId = `cus_${owner.tenantId}`;
    for (const change of [{}, topUp]) {
      expect(await buyer.checkoutRefusal({ providerCustomerId, ...change })).toMatchObject({
        httpStatus: 422,
        i18nKey: "billing-foundation.errors.foreignProviderCustomer",
      });
    }
    expect(buyer.sessions("createCheckoutSession")).toEqual([]);
  });

  test("a one-off purchase reuses the customer of the subscription, if there is one", async () => {
    const [subscriber, stranger] = [as(), as()];
    await subscriber.send();
    await subscriber.checkout(topUp);
    await stranger.checkout(topUp);
    const customersOf = ({ sessions }: typeof subscriber) =>
      sessions("createCheckoutSession").map((session) => session["providerCustomerId"]);
    expect(customersOf(subscriber)).toEqual([`cus_${subscriber.tenantId}`]);
    expect(customersOf(stranger)).toEqual([undefined]);
  });

  // Each start appends an event to the tenant's stream.
  test("the start beyond the hourly limit is refused, another tenant is untouched", async () => {
    const start = async ({ user }: ReturnType<typeof as>) => {
      const urls = { successUrl: `${BASE_URL}/success`, cancelUrl: `${BASE_URL}/cancel` };
      const payload = { providerName: "stripe", ...topUp, ...urls };
      const { createCheckoutSession } = SubscriptionFoundationHandlers;
      return (await stack.http.write(createCheckoutSession, payload, user)).status;
    };
    const [busy, other] = [as(), as()];
    for (let started = 0; started < CHECKOUT_START_RATE_LIMIT.limit; started++) {
      expect(await start(busy)).toBe(200);
    }
    expect(await start(busy)).toBe(429);
    expect(await start(other)).toBe(200);
  });
});

describe("create-checkout-session with an authorizeOneOffCheckout hook", () => {
  const priceLookups: string[] = [];
  const requests: OneOffCheckoutRequest[] = [];
  const allowed = new Set<string>();
  const { as } = billingSuite({
    billing: {
      authorizeOneOffCheckout: async (_ctx, request) => {
        requests.push(request);
        if (allowed.has(request.tenantId)) return { allowed: true };
        const i18nKey = "test.errors.packRequiresPaidTier";
        return { allowed: false, reason: "pack_requires_paid_tier", i18nKey };
      },
    },
    providers: [
      stageProvider("stripe", {
        retrievePrices: async ({ user }) => {
          priceLookups.push(user.tenantId);
          return [];
        },
      }),
    ],
  });
  const askedFor = (tenantId: string) =>
    requests.filter((request) => request.tenantId === tenantId);

  test("a denial answers with the hook's code and never reaches the provider", async () => {
    const buyer = as();
    const { tenantId } = buyer;
    const refusal = await buyer.checkoutRefusal(topUp);
    expect(refusal.httpStatus).toBe(422);
    expect(JSON.stringify(refusal)).toContain("pack_requires_paid_tier");
    expect(JSON.stringify(refusal)).not.toContain(TOPUP_PRICE);
    expect(buyer.sessions("createCheckoutSession")).toEqual([]);
    expect(priceLookups).not.toContain(tenantId);
    expect(askedFor(tenantId)).toEqual([
      { tenantId, providerName: "stripe", priceId: TOPUP_PRICE },
    ]);
  });

  test("an allowed purchase opens one checkout and asks the provider nothing else", async () => {
    const buyer = as();
    const { tenantId } = buyer;
    allowed.add(tenantId);
    expect((await buyer.checkout(topUp)).url).toBe(topUpUrl);
    expect(buyer.sessions("createCheckoutSession")).toHaveLength(1);
    expect(priceLookups).not.toContain(tenantId);
    expect(askedFor(tenantId)).toEqual([
      { tenantId, providerName: "stripe", priceId: TOPUP_PRICE },
    ]);
  });

  test("a subscription checkout never asks the hook", async () => {
    const buyer = as();
    expect((await buyer.checkout({ mode: "subscription" })).url).toBe(subscriptionUrl);
    expect(askedFor(buyer.tenantId)).toEqual([]);
  });
});

describe("create-portal-session", () => {
  const { as } = billingSuite();

  // The customer comes from the stored subscription, so nobody opens another tenant's portal.
  test("it opens the stored customer's portal and returns to the base url", async () => {
    const buyer = as();
    await buyer.send();
    const providerCustomerId = `cus_${buyer.tenantId}`;
    expect(await buyer.portal()).toEqual({
      url: `https://mock.example/portal/${providerCustomerId}`,
      providerName: "stripe",
    });
    expect(buyer.sessions("createPortalSession")).toEqual([
      { providerCustomerId, returnUrl: BASE_URL },
    ]);
  });

  test("without a subscription there is no portal", async () => {
    expect(JSON.stringify(await as().portalRefusal())).toMatch(/no active subscription/);
  });

  test("a return url from the client is refused", async () => {
    const refusal = await as().portalRefusal({ returnUrl: "https://evil.example" });
    expect(refusal).toMatchObject({ httpStatus: 400, code: "validation_error" });
  });
});

describe("create-portal-session with a catalog", () => {
  const catalog = planCatalog({ returnPath: "/billing/portal-return", purchaseRoles: ["Admin"] });
  const { as } = billingSuite({ billing: { catalog } });

  test("only a purchase role opens it, and it returns to the catalog's path", async () => {
    const buyer = as(userOfNewTenant(["Admin"]));
    await buyer.send();
    const { url } = await buyer.portal();
    expect(url).toBe(`https://mock.example/portal/cus_${buyer.tenantId}`);
    const [session] = buyer.sessions("createPortalSession");
    expect(session?.["returnUrl"]).toBe(`${BASE_URL}/billing/portal-return`);

    const tenantAdmin = as(colleagueOf(buyer.user, ["TenantAdmin"]));
    expect((await tenantAdmin.portalRefusal()).httpStatus).toBe(403);
  });
});
