// A signed Stripe event through the webhook, the plugin and billing-foundation into the database,
// and the plugin's system config: runtime secrets and the billing-live switch.

import { beforeAll, describe, expect, test } from "bun:test";
import { subscriptionAggregateId } from "../../billing-foundation/aggregate-id.ts";
import {
  BUSINESS_PRICE,
  CHECKOUT_URL,
  PLAN_PRICE,
  stripeSuite,
  WEBHOOK_SECRET,
} from "./stripe-stage.ts";

const { api, configure, ...suite } = stripeSuite();

describe("a signed subscription event", () => {
  test("becomes the subscription and one event with only Stripe's ids as headers", async () => {
    const tenant = suite.as();
    await tenant.subscribe({ eventId: "evt_create", positions: { [BUSINESS_PRICE]: 1 } });

    expect(await tenant.subscriptions()).toMatchObject([
      {
        id: subscriptionAggregateId(tenant.tenantId),
        providerName: "stripe",
        providerSubscriptionId: tenant.subscriptionId,
        providerCustomerId: `cus_${tenant.tenantId}`,
        tier: "business",
        status: "active",
      },
    ]);
    const [event, ...more] = await tenant.subscriptionEvents();
    expect(more).toEqual([]);
    expect(event?.type).toBe("billing-foundation:event:subscription-created");
    expect(event?.headers).toEqual({ providerName: "stripe", providerEventId: "evt_create" });
  });

  test("is stored without its raw payload and without personal data of the customer", async () => {
    const tenant = suite.as();
    const address = { line1: "Datenschutzweg 7", city: "Privatstadt", postal_code: "99999" };
    const email = "pii.person@example.test";
    const customer = { email, name: "Pia Personenbezug", phone: "+49 170 5550199", address };
    const vatId = "DE123456789";
    await tenant.subscribe({
      customer_details: customer,
      custom_fields: [{ key: "vat", text: { value: vatId } }],
    });

    const events = await tenant.subscriptionEvents();
    expect(events).toHaveLength(1);
    const stored = JSON.stringify(events);
    expect(stored).toContain("providerEventId");
    const personal = [customer.email, customer.name, customer.phone, address.line1, vatId];
    for (const secret of ["rawPayload", ...personal]) expect(stored).not.toContain(secret);
  });

  test("signed with another secret answers 401 and stores nothing", async () => {
    const tenant = suite.as();
    await tenant.openCheckout();
    const event = tenant.stripeEvent("subscription.created");
    const response = await tenant.post(event, "another-webhook-secret");

    expect(response.status).toBe(401);
    // Whatever verify() throws, except an ExtraRouteRejection, is answered with this code.
    expect(await response.json()).toMatchObject({
      error: { code: "extra_route_signature_invalid" },
    });
    expect(await tenant.subscriptions()).toEqual([]);

    expect(await tenant.deliver(event)).toMatchObject({ duplicate: false });
  });

  test("sent twice is stored once", async () => {
    const tenant = suite.as();
    await tenant.openCheckout();
    const event = tenant.stripeEvent("subscription.created");
    expect(await tenant.deliver(event)).toMatchObject({ duplicate: false });
    expect(await tenant.deliver(event)).toMatchObject({ duplicate: true });
    expect(await tenant.subscriptionEvents()).toHaveLength(1);
  });

  // Stripe does not guarantee delivery order.
  test("an update from before the cancellation, delivered after it, changes nothing", async () => {
    const tenant = suite.as();
    await tenant.subscribe({ created: 1_770_000_100 });
    await tenant.cancel({ created: 1_770_000_300 });
    await tenant.update({ created: 1_770_000_200, positions: { [BUSINESS_PRICE]: 1 } });

    const subscriptions = await tenant.subscriptions();
    expect(subscriptions).toHaveLength(1);
    expect(subscriptions).toMatchObject([{ status: "canceled", tier: "pro" }]);
  });

  test("with a new price moves the subscription to the tier of that price", async () => {
    const tenant = suite.as();
    await tenant.subscribe({ positions: { [PLAN_PRICE]: 1 } });
    await tenant.update({ positions: { [BUSINESS_PRICE]: 1 } });

    expect(await tenant.subscriptions()).toMatchObject([{ tier: "business" }]);
    expect((await tenant.subscriptionEvents()).map(({ type }) => type)).toEqual([
      "billing-foundation:event:subscription-created",
      "billing-foundation:event:subscription-updated",
    ]);
  });

  test("of a type billing does not know is acknowledged and ignored", async () => {
    const tenant = suite.as();
    const answer = await tenant.deliver(tenant.stripeEvent("created"));
    expect(answer["ignored"]).toBe(true);
    expect(answer["processed"]).toBeUndefined();
    expect(await tenant.subscriptions()).toEqual([]);
  });
});

// Closed alone is no proof: a gate reading a wrong config handle would answer the same.
test("checkout is a disabled feature until billing-live is set, then it opens", async () => {
  const tenant = suite.as();
  const checkout = { priceId: PLAN_PRICE };
  expect((await tenant.checkoutRefusal(checkout)).code).toBe("feature_disabled");
  expect(api.writes).toEqual([]);

  await configure("billing-live", true);
  expect(await tenant.checkout(checkout)).toMatchObject({ url: CHECKOUT_URL });

  // A one-off price needs its own allowlist: that the catalog sells it as a plan is not enough.
  for (const unknown of [{ priceId: "price_not_sold" }, { ...checkout, mode: "payment" }]) {
    expect(await tenant.checkoutRefusal(unknown)).toMatchObject({
      httpStatus: 422,
      i18nKey: "billing-foundation.errors.unknownPrice",
      details: { reason: "unknown_price" },
    });
  }
  expect(api.writes).toHaveLength(1);
});

// Last in the file: from here on the stack no longer uses the secrets it was mounted with.
describe("secrets set at runtime", () => {
  // The prefixes are what the config keys accept.
  const ROTATED_SECRET = "whsec_not-a-real-secret";
  beforeAll(async () => {
    await configure("api-key", "sk_test_not-a-real-key");
    await configure("webhook-secret", ROTATED_SECRET);
  });

  test("the webhook accepts the signature of the stored secret", async () => {
    const tenant = suite.as();
    await tenant.subscribe({}, ROTATED_SECRET);
    expect(await tenant.subscriptions()).toMatchObject([
      { providerSubscriptionId: tenant.subscriptionId, tier: "pro" },
    ]);
  });

  test("the secret the plugin was mounted with no longer counts", async () => {
    const tenant = suite.as();
    await tenant.openCheckout();
    const event = tenant.stripeEvent("subscription.created");
    expect((await tenant.post(event, WEBHOOK_SECRET)).status).toBe(401);
  });
});
