// Unit tests for verifyAndParseStripeWebhook using stripe.webhooks.
// generateTestHeaderString to create valid signatures — no mock,
// a real Stripe SDK round trip.
//
// Stripe event fixtures are minimal payloads containing only the fields
// the plugin reads. Real Stripe events have more than 100 fields; full-
// fidelity fixtures would add maintenance effort without test value.

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { SubscriptionEvent } from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import {
  BillingEventKinds,
  SubscriptionEventTypes,
  SubscriptionStatuses,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { ExtraRouteRejection } from "@cosmicdrift/kumiko-framework/api";
import Stripe from "stripe";
import type { StripeWebhookRuntime } from "../runtime.ts";
import {
  mapStripeEventType,
  mapStripeStatus,
  verifyAndParseStripeWebhook,
} from "../verify-webhook.ts";

const TEST_SECRET = "whsec_test_secret_12345";
const TEST_API_KEY = "sk_test_dummy_apikey";

// =============================================================================
// Test-helpers
// =============================================================================

// `customer.subscription.created` looks up its checkout session at Stripe; this local API answers
// that one list call so the client stays a real SDK round trip.
let sessionLookup: "found" | "empty" | "unavailable" = "found";
const fixtureApi = Bun.serve({
  // A wildcard bind shares its port with a server on 127.0.0.1, which would then answer instead.
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => {
    const url = new URL(request.url);
    if (url.pathname !== "/v1/checkout/sessions") return new Response("{}", { status: 404 });
    if (sessionLookup === "unavailable") {
      return Response.json({ error: { message: "unavailable" } }, { status: 503 });
    }
    const subscription = url.searchParams.get("subscription") ?? "";
    const data =
      sessionLookup === "found" ? [{ id: `cs_${subscription}`, object: "checkout.session" }] : [];
    return Response.json({ object: "list", data, has_more: false, url: url.pathname });
  },
});
// maxNetworkRetries 0 is client config: the SDK would otherwise back off and retry a 503.
const stripeForFixtures = new Stripe(TEST_API_KEY, {
  host: "127.0.0.1",
  port: fixtureApi.port,
  protocol: "http",
  maxNetworkRetries: 0,
});

beforeEach(() => {
  sessionLookup = "found";
});

afterAll(async () => {
  await fixtureApi.stop(true);
});

/** Test runtime: provides the fixture client and TEST_SECRET instead of
 *  resolving them from system secrets — that resolution is tested in
 *  runtime.test.ts. */
function webhookRuntime(webhookSecret = TEST_SECRET): StripeWebhookRuntime {
  return { resolve: async () => ({ stripe: stripeForFixtures, webhookSecret }) };
}

/** This file's fixtures are all subscription/invoice events — never
 *  checkout.session.* (that's payment-checkout.test.ts's job). Narrows the
 *  widened `verifyAndParseStripeWebhook` return type back down via the
 *  `kind` discriminator, so the rest of this file can keep asserting on
 *  SubscriptionEvent-only fields without a union check at every call-site. */
function asSubscriptionVerifier(
  verifyFn: ReturnType<typeof verifyAndParseStripeWebhook>,
): (rawBody: string, headers: Record<string, string>) => Promise<SubscriptionEvent | null> {
  return async (rawBody, headers) => {
    const event = await verifyFn(rawBody, headers);
    if (!event || event.kind === BillingEventKinds.payment) return null;
    return event;
  };
}

function buildSubscriptionEvent(overrides: {
  eventType?: string;
  eventId?: string;
  tenantId?: string;
  status?: string;
  priceId?: string;
  customerId?: string;
  subscriptionId?: string;
  currentPeriodEndUnix?: number;
  cancelAtUnix?: number | null;
  cancelAtPeriodEnd?: boolean;
  createdUnix?: number;
}) {
  const eventId = overrides.eventId ?? "evt_test_001";
  const eventType = overrides.eventType ?? "customer.subscription.created";
  const subscriptionId = overrides.subscriptionId ?? "sub_test_001";
  const customerId = overrides.customerId ?? "cus_test_001";
  const periodEnd = overrides.currentPeriodEndUnix ?? 1_780_000_000;

  return {
    id: eventId,
    object: "event",
    api_version: "2026-04-22.dahlia",
    created: overrides.createdUnix ?? 1_770_000_000,
    type: eventType,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: {
      object: {
        id: subscriptionId,
        object: "subscription",
        customer: customerId,
        status: overrides.status ?? "active",
        cancel_at: overrides.cancelAtUnix ?? null,
        cancel_at_period_end: overrides.cancelAtPeriodEnd ?? false,
        metadata: {
          tenantId: overrides.tenantId ?? "tenant-test-1",
        },
        items: {
          object: "list",
          data: [
            {
              id: "si_test",
              object: "subscription_item",
              current_period_end: periodEnd,
              price: {
                id: overrides.priceId ?? "price_pro_monthly",
                object: "price",
              },
            },
          ],
          has_more: false,
        },
      },
    },
  };
}

async function signEvent(payload: string, secret = TEST_SECRET): Promise<string> {
  return stripeForFixtures.webhooks.generateTestHeaderStringAsync({
    payload,
    secret,
  });
}

// =============================================================================
// Sig-verify
// =============================================================================

describe("verifyAndParseStripeWebhook — sig-verify", () => {
  const verify = asSubscriptionVerifier(
    verifyAndParseStripeWebhook(webhookRuntime(), {
      priceToTier: { price_pro_monthly: "pro" },
    }),
  );

  test("happy path: valid sig + bekannter event-type → SubscriptionEvent", async () => {
    const payload = JSON.stringify(buildSubscriptionEvent({}));
    const sig = await signEvent(payload);

    const event = await verify(payload, { "stripe-signature": sig });
    expect(event).not.toBeNull();
    expect(event?.providerName).toBe("stripe");
    expect(event?.providerEventId).toBe("evt_test_001");
    expect(event?.type).toBe(SubscriptionEventTypes.created);
    expect(event?.tenantId).toBe("tenant-test-1");
    expect(event?.tier).toBe("pro");
  });

  test("missing stripe-signature header → throws", async () => {
    const payload = JSON.stringify(buildSubscriptionEvent({}));
    await expect(verify(payload, {})).rejects.toThrow(/stripe-signature header missing/);
  });

  test("wrong secret → sig-verify failed → throws", async () => {
    const payload = JSON.stringify(buildSubscriptionEvent({}));
    const sig = await signEvent(payload, "whsec_wrong_secret");
    await expect(verify(payload, { "stripe-signature": sig })).rejects.toThrow(
      /signature verify failed/,
    );
  });

  test("modified body → sig-verify failed (Replay-Protection)", async () => {
    const original = JSON.stringify(buildSubscriptionEvent({}));
    const sig = await signEvent(original);
    // Tamper with body — Stripe-sig matched die exakten bytes.
    const tampered = original.replace("tenant-test-1", "tenant-attacker");
    await expect(verify(tampered, { "stripe-signature": sig })).rejects.toThrow(
      /signature verify failed/,
    );
  });
});

// =============================================================================
// Event-filter + payload-extraction
// =============================================================================

describe("verifyAndParseStripeWebhook — event-filter", () => {
  const verify = asSubscriptionVerifier(
    verifyAndParseStripeWebhook(webhookRuntime(), {
      priceToTier: { price_pro_monthly: "pro" },
    }),
  );

  test("unbekannter event-type → null (foundation 200 ignored)", async () => {
    // customer.created is a valid Stripe event but is not in our
    // five-type whitelist.
    const payload = JSON.stringify(buildSubscriptionEvent({ eventType: "customer.created" }));
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event).toBeNull();
  });

  test("subscription.updated → SubscriptionEventTypes.updated", async () => {
    const payload = JSON.stringify(
      buildSubscriptionEvent({ eventType: "customer.subscription.updated" }),
    );
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event?.type).toBe(SubscriptionEventTypes.updated);
  });

  test("subscription.deleted → SubscriptionEventTypes.canceled", async () => {
    const payload = JSON.stringify(
      buildSubscriptionEvent({
        eventType: "customer.subscription.deleted",
        status: "canceled",
      }),
    );
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event?.type).toBe(SubscriptionEventTypes.canceled);
    expect(event?.status).toBe(SubscriptionStatuses.canceled);
  });

  test("invoice event without a subscription reference → null (one-shot invoice)", async () => {
    // Drift pin: a Stripe one-shot invoice is not recurring. The plugin
    // does not lazy-fetch because there is no subscription ID to fetch.
    // The foundation ignores it with a 200 response.
    const ev = {
      id: "evt_invoice_oneshot",
      object: "event",
      api_version: "2026-04-22.dahlia",
      created: 1_770_000_000,
      type: "invoice.paid",
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      data: {
        object: {
          id: "in_001",
          object: "invoice",
          subscription: null,
        },
      },
    };
    const payload = JSON.stringify(ev);
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event).toBeNull();
  });
});

// =============================================================================
// Tenant-resolution + price-to-tier
// =============================================================================

describe("verifyAndParseStripeWebhook — tenant-resolution + price-to-tier", () => {
  const verify = asSubscriptionVerifier(
    verifyAndParseStripeWebhook(webhookRuntime(), {
      priceToTier: { price_pro_monthly: "pro", price_business_yearly: "business" },
    }),
  );

  test("metadata.tenantId missing → null (app-owner bug, foundation answers 200 and ignores it)", async () => {
    const ev = buildSubscriptionEvent({});
    // @ts-expect-error — remove metadata for the test
    ev.data.object.metadata = {};
    const payload = JSON.stringify(ev);
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event).toBeNull();
  });

  test("price-id in mapping → correct tier value", async () => {
    const payload = JSON.stringify(buildSubscriptionEvent({ priceId: "price_business_yearly" }));
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event?.tier).toBe("business");
  });

  test("price-id NOT in mapping → null", async () => {
    const payload = JSON.stringify(buildSubscriptionEvent({ priceId: "price_unknown_xyz" }));
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event).toBeNull();
  });

  test("currentPeriodEnd is converted from subscription.items[0].current_period_end (Unix seconds) to ISO", async () => {
    const periodEndUnix = 1_780_000_000;
    const payload = JSON.stringify(buildSubscriptionEvent({ currentPeriodEndUnix: periodEndUnix }));
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    // 1_780_000_000 seconds = 2026-05-28T20:26:40Z (1.78e12 ms)
    // Temporal.Instant.toString() drops trailing zeros — there is no .000Z
    expect(event?.currentPeriodEnd).toBe("2026-05-28T20:26:40Z");
  });
});

describe("verifyAndParseStripeWebhook — checkout session of a created subscription", () => {
  const verify = asSubscriptionVerifier(
    verifyAndParseStripeWebhook(webhookRuntime(), {
      priceToTier: { price_pro_monthly: "pro" },
    }),
  );

  async function parse(eventType: string) {
    const payload = JSON.stringify(buildSubscriptionEvent({ eventType }));
    return verify(payload, { "stripe-signature": await signEvent(payload) });
  }

  async function rejectionOf(eventType: string) {
    const payload = JSON.stringify(buildSubscriptionEvent({ eventType }));
    const sig = await signEvent(payload);
    return verifyAndParseStripeWebhook(webhookRuntime(), {
      priceToTier: { price_pro_monthly: "pro" },
    })(payload, { "stripe-signature": sig }).catch((e: unknown) => e);
  }

  test("created → providerCheckoutId is the session that holds the subscription", async () => {
    expect((await parse("customer.subscription.created"))?.providerCheckoutId).toBe(
      "cs_sub_test_001",
    );
  });

  test("updated carries no providerCheckoutId and asks Stripe for nothing", async () => {
    sessionLookup = "unavailable";
    const event = await parse("customer.subscription.updated");
    expect(event).not.toBeNull();
    expect(event).not.toHaveProperty("providerCheckoutId");
  });

  test("created with the session lookup unavailable → 503 subscription_provider_transient so Stripe redelivers", async () => {
    sessionLookup = "unavailable";
    const rejection = await rejectionOf("customer.subscription.created");
    expect(rejection).toBeInstanceOf(ExtraRouteRejection);
    const { status, body } = rejection as ExtraRouteRejection;
    expect(status).toBe(503);
    expect(body).toEqual({ error: { code: "subscription_provider_transient" } });
  });

  test("created with an empty session list and a fresh event → 503 so Stripe redelivers", async () => {
    sessionLookup = "empty";
    const payload = JSON.stringify(
      buildSubscriptionEvent({ createdUnix: Math.floor(Date.now() / 1000) }),
    );
    const rejection = await verifyAndParseStripeWebhook(webhookRuntime(), {
      priceToTier: { price_pro_monthly: "pro" },
    })(payload, { "stripe-signature": await signEvent(payload) }).catch((e: unknown) => e);
    expect(rejection).toBeInstanceOf(ExtraRouteRejection);
    expect((rejection as ExtraRouteRejection).status).toBe(503);
  });

  test("created with an empty session list and an old event → event without providerCheckoutId, no rejection", async () => {
    sessionLookup = "empty";
    const event = await parse("customer.subscription.created");
    expect(event).not.toBeNull();
    expect(event).not.toHaveProperty("providerCheckoutId");
  });
});

describe("verifyAndParseStripeWebhook — cancelAt mapping", () => {
  const verify = asSubscriptionVerifier(
    verifyAndParseStripeWebhook(webhookRuntime(), {
      priceToTier: { price_pro_monthly: "pro" },
    }),
  );

  test("explicit cancel_at (unix sec) → ISO", async () => {
    const payload = JSON.stringify(
      buildSubscriptionEvent({ cancelAtUnix: 1_780_500_000, currentPeriodEndUnix: 1_780_000_000 }),
    );
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event?.cancelAt).toBe("2026-06-03T15:20:00Z");
  });

  test("cancel_at_period_end without an explicit cancel_at → currentPeriodEnd's ISO value", async () => {
    const payload = JSON.stringify(
      buildSubscriptionEvent({ cancelAtPeriodEnd: true, currentPeriodEndUnix: 1_780_000_000 }),
    );
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event?.cancelAt).toBe(event?.currentPeriodEnd);
  });

  test("neither cancel_at nor cancel_at_period_end → null (renews as-is)", async () => {
    const payload = JSON.stringify(buildSubscriptionEvent({}));
    const sig = await signEvent(payload);
    const event = await verify(payload, { "stripe-signature": sig });
    expect(event?.cancelAt).toBeNull();
  });
});

describe("verifyAndParseStripeWebhook — no ambient Temporal global", () => {
  test("computes currentPeriodEnd without relying on globalThis.Temporal", async () => {
    const verify = asSubscriptionVerifier(
      verifyAndParseStripeWebhook(webhookRuntime(), {
        priceToTier: { price_pro_monthly: "pro" },
      }),
    );
    const payload = JSON.stringify(buildSubscriptionEvent({ currentPeriodEndUnix: 1_780_000_000 }));
    const sig = await signEvent(payload);

    const savedGlobal = (globalThis as { Temporal?: unknown }).Temporal;
    delete (globalThis as { Temporal?: unknown }).Temporal;
    try {
      const event = await verify(payload, { "stripe-signature": sig });
      expect(event?.currentPeriodEnd).toBe("2026-05-28T20:26:40Z");
    } finally {
      if (savedGlobal === undefined) delete (globalThis as { Temporal?: unknown }).Temporal;
      else (globalThis as { Temporal?: unknown }).Temporal = savedGlobal;
    }
  });
});

describe("verifyAndParseStripeWebhook — transient Stripe lookup failure", () => {
  test("checkout.sessions.retrieve answered 503 by Stripe → ExtraRouteRejection 503 subscription_provider_transient", async () => {
    const stripeApi = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(JSON.stringify({ error: { message: "unavailable" } }), { status: 503 }),
    });
    // maxNetworkRetries 0 is client config: the SDK would otherwise back off and retry the 503.
    const stripeAgainstLocalApi = new Stripe(TEST_API_KEY, {
      host: "127.0.0.1",
      port: stripeApi.port,
      protocol: "http",
      maxNetworkRetries: 0,
    });
    const verify = verifyAndParseStripeWebhook(
      { resolve: async () => ({ stripe: stripeAgainstLocalApi, webhookSecret: TEST_SECRET }) },
      { priceToTier: { price_pro_monthly: "pro" } },
    );
    const payload = JSON.stringify({
      id: "evt_4020_transient",
      object: "event",
      api_version: "2026-04-22.dahlia",
      created: 1_770_000_000,
      type: "checkout.session.completed",
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      data: {
        object: {
          id: "cs_test_4020",
          object: "checkout.session",
          mode: "payment",
          payment_status: "paid",
        },
      },
    });
    const sig = await signEvent(payload);
    try {
      const rejection = await verify(payload, { "stripe-signature": sig }).catch((e: unknown) => e);
      expect(rejection).toBeInstanceOf(ExtraRouteRejection);
      const { status, body } = rejection as ExtraRouteRejection;
      expect(status).toBe(503);
      expect(body).toEqual({ error: { code: "subscription_provider_transient" } });
    } finally {
      await stripeApi.stop(true);
    }
  });
});

describe("mapStripeEventType — drift-pin pro mapping", () => {
  test("alle 5 Stripe-event-types → SubscriptionEventTypes", () => {
    expect(mapStripeEventType("customer.subscription.created")).toBe(
      SubscriptionEventTypes.created,
    );
    expect(mapStripeEventType("customer.subscription.updated")).toBe(
      SubscriptionEventTypes.updated,
    );
    expect(mapStripeEventType("customer.subscription.deleted")).toBe(
      SubscriptionEventTypes.canceled,
    );
    expect(mapStripeEventType("invoice.paid")).toBe(SubscriptionEventTypes.invoicePaid);
    expect(mapStripeEventType("invoice.payment_failed")).toBe(
      SubscriptionEventTypes.invoicePaymentFailed,
    );
  });

  test("alles andere → null", () => {
    expect(mapStripeEventType("customer.created")).toBeNull();
    expect(mapStripeEventType("checkout.session.completed")).toBeNull();
    expect(mapStripeEventType("ping")).toBeNull();
  });
});

describe("mapStripeStatus — Stripe-status → normalized", () => {
  test("active/trialing direkt", () => {
    expect(mapStripeStatus("active")).toBe(SubscriptionStatuses.active);
    expect(mapStripeStatus("trialing")).toBe(SubscriptionStatuses.trialing);
  });

  test("past_due / unpaid / paused → past_due (= grace period in the platform tier)", () => {
    // Drift pin: all three Stripe grace statuses map to the single
    // normalized "past_due" status. If Stripe introduces a fourth grace
    // status, it must be added explicitly rather than falling back to
    // "incomplete" (= would downgrade the tenant).
    expect(mapStripeStatus("past_due")).toBe(SubscriptionStatuses.pastDue);
    expect(mapStripeStatus("unpaid")).toBe(SubscriptionStatuses.pastDue);
    expect(mapStripeStatus("paused")).toBe(SubscriptionStatuses.pastDue);
  });

  test("canceled → canceled", () => {
    expect(mapStripeStatus("canceled")).toBe(SubscriptionStatuses.canceled);
  });

  test("incomplete → incomplete, incomplete_expired → canceled (terminal — payment never completed in time)", () => {
    expect(mapStripeStatus("incomplete")).toBe(SubscriptionStatuses.incomplete);
    expect(mapStripeStatus("incomplete_expired")).toBe(SubscriptionStatuses.canceled);
  });
});
