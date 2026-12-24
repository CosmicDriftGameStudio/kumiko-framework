// Paddle plugin -> billing-foundation -> database, plus the Default Payment Link page, over HTTP.

import { beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
} from "@cosmicdrift/kumiko-framework/crypto";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { BASE_URL, planCatalog } from "../../billing-foundation/__tests__/billing-stage.ts";
import { PAYMENT_RECEIVED_EVENT_QN } from "../../billing-foundation/events.ts";
import { PADDLE_INIT_SCRIPT } from "../checkout-page.ts";
import { PADDLE_CHECKOUT_PATH } from "../constants.ts";
import { ONE_OFF_PRICE, paddleSuite, purchase } from "./paddle-stage.ts";
import { subscriptionData, TEST_API_KEY } from "./paddle-test-kit.ts";

// Without a providerName: with one provider mounted the catalog finds it by itself.
const { providerName: _stripe, ...catalog } = planCatalog();
const { stack, as, transactions, configure, deliver } = paddleSuite({ billing: { catalog } });

const CLIENT_TOKEN = "test-only-client-token";
type Billing = ReturnType<typeof as>;

beforeEach(() => configure("billing-live", true));

const checkoutIdIn = (url: unknown) => new URL(String(url)).searchParams.get("_ptxn") ?? "";
const planCheckout = async ({ startPlan }: Billing, tier: string) =>
  checkoutIdIn((await startPlan(tier))["url"]);

const subscriptionOf = ({ tenantId }: Billing, transaction_id: string, tier: string) =>
  subscriptionData({
    id: `sub_${transaction_id}`,
    transaction_id,
    customer_id: `ctm_${tenantId}`,
    items: [{ price: { id: `pri_${tier}` } }],
    custom_data: { tenantId },
  });

describe("checkout page", () => {
  const page = async (query: Record<string, string>) => {
    const path = `${PADDLE_CHECKOUT_PATH}?${new URLSearchParams(query)}`;
    const response = await stack.app.request(path);
    return { status: response.status, headers: response.headers, html: await response.text() };
  };

  test("answers 503 while no client token is configured", async () => {
    const { status, headers, html } = await page({ _ptxn: "txn_1" });
    expect(status).toBe(503);
    expect(headers.get("cache-control")).toBe("no-store");
    expect(html).not.toContain("<script");
  });

  describe("with a client token in the config", () => {
    beforeEach(() => configure("client-token", CLIENT_TOKEN));

    test("serves the page with the token, a matching CSP hash and strict headers", async () => {
      const { status, headers, html } = await page({
        _ptxn: "txn_REFLECTED_MARKER",
        success: "/billing/success",
        cancel: "/billing/cancel",
        locale: "de",
      });
      expect(status).toBe(200);
      for (const fragment of [
        `data-client-token="${CLIENT_TOKEN}"`,
        'data-success-url="/billing/success"',
        'data-cancel-url="/billing/cancel"',
        'data-locale="de"',
        'data-environment="sandbox"',
        `<script>${PADDLE_INIT_SCRIPT}</script>`,
        '<script src="https://cdn.paddle.com/paddle/v2/paddle.js"></script>',
      ]) {
        expect(html).toContain(fragment);
      }
      expect(html).not.toContain("integrity=");
      expect(html).not.toContain("txn_REFLECTED_MARKER");

      const hash = createHash("sha256").update(PADDLE_INIT_SCRIPT).digest("base64");
      const csp = headers.get("content-security-policy");
      expect(csp).toContain(`script-src 'sha256-${hash}' https://cdn.paddle.com`);
      expect(csp).toContain("frame-ancestors 'none'");
      expect(headers.get("cache-control")).toBe("no-store");
      expect(headers.get("referrer-policy")).toBe("no-referrer");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("content-type")).toContain("text/html");
    });

    test.each(["//evil.com", "https://evil.com", "/\\evil.com", "javascript:alert(1)"])(
      "falls back to / for the redirect target %s, which leaves the origin",
      async (target) => {
        const { html } = await page({ success: target, cancel: target });
        expect(html).toContain('data-success-url="/"');
        expect(html).toContain('data-cancel-url="/"');
        expect(html).not.toContain("evil.com");
      },
    );

    test("escapes attribute values and drops malformed locales", async () => {
      const success = '/ok"><script>alert(1)</script>';
      const { html } = await page({ success, locale: 'x"><b>' });
      expect(html).not.toContain('"><script>alert(1)');
      expect(html).toContain("&quot;");
      expect(html).not.toContain("data-locale");
    });

    test("start-plan-checkout opens a transaction and returns the url of the served page", async () => {
      const { tenantId, startPlan } = as();
      const url = new URL(String((await startPlan("pro"))["url"]));
      const [transaction] = transactions("POST");
      expect(transaction?.authorization).toBe(`Bearer ${TEST_API_KEY}`);
      expect(transaction?.body).toMatchObject({
        items: [{ price_id: "pri_pro", quantity: 1 }],
        custom_data: { tenantId },
      });
      expect(transaction?.body).not.toHaveProperty("checkout");
      expect(url.origin).toBe(BASE_URL);
      expect(url.pathname).toBe(PADDLE_CHECKOUT_PATH);
      const targets = { success: "/billing/success", cancel: "/billing/cancel" };
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ _ptxn: "txn_1", ...targets });

      const { status, html } = await page(Object.fromEntries(url.searchParams));
      expect(status).toBe(200);
      expect(html).toContain('data-success-url="/billing/success"');
    });
  });
});

describe("webhook of a checkout the server opened", () => {
  test("subscription.created writes the subscription", async () => {
    const buyer = as();
    const bought = subscriptionOf(buyer, await planCheckout(buyer, "starter"), "starter");
    expect((await deliver("subscription.created", bought)).status).toBe(200);
    expect(await buyer.subscriptions()).toMatchObject([
      {
        providerName: "paddle",
        providerSubscriptionId: bought.id,
        providerCustomerId: bought.customer_id,
        tier: "starter",
        status: "active",
      },
    ]);
  });

  test("a wrong signature is rejected with 401 and writes nothing", async () => {
    const buyer = as();
    const bought = subscriptionOf(buyer, await planCheckout(buyer, "pro"), "pro");
    const forged = { secret: "not-the-secret" };
    expect((await deliver("subscription.created", bought, forged)).status).toBe(401);
    expect(await buyer.subscriptions()).toEqual([]);
  });

  test.each([
    ["the bought quantity", { quantity: 3 }, 3],
    ["quantity 1 when Paddle names none", {}, 1],
  ])("transaction.completed writes the payment with %s", async (_case, item, quantity) => {
    const { tenantId, checkout, payments, paymentEvents } = as();
    const oneOff = { providerName: "paddle", priceId: ONE_OFF_PRICE, mode: "payment" };
    const id = checkoutIdIn((await checkout(oneOff)).url);
    const paid = purchase(id, { tenantId }, item);
    expect((await deliver("transaction.completed", paid)).status).toBe(200);
    const stored = await payments();
    expect(stored).toMatchObject([{ providerName: "paddle" }]);
    const kms = configuredPiiSubjectKms();
    if (!kms) throw new Error("expected a configured subject key store");
    const readable = await decryptPiiFieldValues({ ...stored[0] }, ["providerCustomerId"], kms, {
      requestId: "test:paddle-payment",
    });
    expect(readable["providerCustomerId"]).toBe(paid.customer_id);
    expect(await paymentEvents()).toMatchObject([
      { type: PAYMENT_RECEIVED_EVENT_QN, payload: { priceId: ONE_OFF_PRICE, quantity } },
    ]);
  });
});

// Every event below has a valid Paddle signature, as if Paddle.js opened a checkout with forged
// customData.
describe("webhook of a checkout the server never opened for that tenant", () => {
  test.each(["subscription.updated", "subscription.created"])(
    "%s naming a foreign tenant is ignored",
    async (type) => {
      const [victim, attacker] = [as(), as()];
      const bought = subscriptionOf(victim, await planCheckout(victim, "starter"), "starter");
      await deliver("subscription.created", bought);
      const before = await victim.subscriptions();
      expect(before).toMatchObject([{ tier: "starter", providerSubscriptionId: bought.id }]);

      const forged = subscriptionOf(victim, await planCheckout(attacker, "pro"), "pro");
      expect((await deliver(type, forged)).status).toBe(200);
      expect(await victim.subscriptions()).toEqual(before);
      expect(await attacker.subscriptions()).toEqual([]);
    },
  );

  /** The custom_data of a real checkout, which the buyer can read and replay. */
  async function replayableCustomData(buyer: Billing) {
    await planCheckout(buyer, "pro");
    const customData = propertyOf(transactions("POST")[0]?.body, "custom_data");
    if (!isPlainObject(customData)) throw new Error("checkout transaction carried no custom_data");
    return customData;
  }

  test("transaction.completed with replayed custom_data writes no payment", async () => {
    const buyer = as();
    const custom_data = { ...(await replayableCustomData(buyer)), consentId: "forged-consent" };
    const forged = purchase("txn_forged", custom_data);
    expect((await deliver("transaction.completed", forged)).status).toBe(200);
    expect(await buyer.payments()).toEqual([]);
    expect(await buyer.paymentEvents()).toEqual([]);
  });

  test("subscription.created with replayed custom_data writes no subscription", async () => {
    const buyer = as();
    const custom_data = await replayableCustomData(buyer);
    const forged = { ...subscriptionOf(buyer, "txn_forged", "pro"), custom_data };
    expect((await deliver("subscription.created", forged)).status).toBe(200);
    expect(await buyer.subscriptions()).toEqual([]);
  });
});
