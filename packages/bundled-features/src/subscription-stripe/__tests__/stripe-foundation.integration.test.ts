// Integration test: Stripe plugin → subscription foundation → database.
//
// Verifies the real wiring:
//   1. A Stripe event with a valid signature reaches the webhook handler.
//   2. The Stripe plugin verifies and parses it into a SubscriptionEvent.
//   3. The webhook handler dispatches it to the process-event handler.
//   4. The process-event handler writes the subscription and subscription event
//      to the database.
//
// Type checks catch structural mismatches, not runtime mismatches (the Zod
// validation in the process-event schema could be stricter than the Stripe
// output). This test catches column-mapping and wiring bugs.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createBillingFoundationFeature,
  createSubscriptionWebhookRoute,
  subscriptionAggregateId,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { type Registry, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import Stripe from "stripe";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import {
  checkoutIdFor,
  ledgerWriteAs,
  openSubscriptionCheckout,
} from "../../billing-foundation/__tests__/ledgered-subscription.ts";
import { CHECKOUT_OPENED_EVENT_QN } from "../../billing-foundation/events.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createSecretsContext, createSecretsFeature } from "../../secrets/index.ts";
import { createSubscriptionStripeFeature } from "../feature.ts";

// Qualified names of the runtime keys (drift pin: they must exactly match
// the names qualified by r.config(...) in the feature build — `subscription-stripe:
// config:<shortName>`, backing:"secrets"). Scenario 5 sets them via
// config:write:set and verifies resolution through the webhook.
const API_KEY_CONFIG_QN = "subscription-stripe:config:api-key";
const WEBHOOK_SECRET_CONFIG_QN = "subscription-stripe:config:webhook-secret";

// =============================================================================
// Setup
// =============================================================================

const TEST_SECRET = "whsec_test_integration_secret";
const TEST_API_KEY = "sk_test_integration_apikey";
const PRICE_TO_TIER = { price_pro_monthly: "pro", price_business_yearly: "business" };

let stack: TestStack;
let db: DbConnection;

const stripeForFixtures = new Stripe(TEST_API_KEY);

// customer.subscription.created resolves its checkout session at Stripe; this local API answers
// that list call with the checkout id the test seeded into the ledger.
const fixtureApi = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => {
    const url = new URL(request.url);
    if (url.pathname !== "/v1/checkout/sessions") return new Response("{}", { status: 404 });
    const subscription = url.searchParams.get("subscription") ?? "";
    return Response.json({
      object: "list",
      data: [{ id: checkoutIdFor("stripe", subscription), object: "checkout.session" }],
      has_more: false,
      url: url.pathname,
    });
  },
});

// Both stacks in this file need the same config + secrets wiring.
function configAndSecretsDeps() {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  return {
    masterKeyProvider,
    extraContext: ({ db: ctxDb, registry }: { db: DbConnection; registry: Registry }) => ({
      configResolver: resolver,
      configEncryption: encryption,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      // Forwarded to every signature extraRoute as `deps.secrets`, so one webhook route serves
      // both the factory fallback (no row seeded) and the runtime secret (scenario 5).
      secrets: createSecretsContext({ db: ctxDb, masterKeyProvider, registry }),
    }),
  };
}

beforeAll(async () => {
  // Scenarios 1–4 use the factory fallback: no system secret is seeded, so resolution falls
  // back to the option keys.
  const stripeFeature = createSubscriptionStripeFeature({
    webhookSecret: TEST_SECRET,
    apiKey: TEST_API_KEY,
    priceToTier: PRICE_TO_TIER,
    clientConfig: {
      host: "127.0.0.1",
      port: fixtureApi.port,
      protocol: "http",
      maxNetworkRetries: 0,
    },
  });

  stack = await setupTestStack({
    features: [
      ...tenantLifecycleFeatures(),
      createSecretsFeature(),
      createBillingFoundationFeature(),
      stripeFeature,
    ],
    ...configAndSecretsDeps(),
    extraRoutes: [createSubscriptionWebhookRoute()],
  });
  db = stack.db;
});

afterAll(async () => {
  await stack.cleanup();
  await fixtureApi.stop(true);
});

// =============================================================================
// Fixtures
// =============================================================================

function buildStripeSubscriptionEvent(overrides: {
  eventId?: string;
  tenantId?: string;
  priceId?: string;
  status?: string;
  customerId?: string;
  subscriptionId?: string;
  eventType?: string;
  created?: number;
}) {
  const eventId = overrides.eventId ?? "evt_integration_001";
  return {
    id: eventId,
    object: "event",
    api_version: "2026-04-22.dahlia",
    created: overrides.created ?? 1_770_000_000,
    type: overrides.eventType ?? "customer.subscription.created",
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: {
      object: {
        id: overrides.subscriptionId ?? "sub_integration_001",
        object: "subscription",
        customer: overrides.customerId ?? "cus_integration_001",
        status: overrides.status ?? "active",
        metadata: {
          tenantId: overrides.tenantId ?? "tenant-int-1",
        },
        items: {
          object: "list",
          data: [
            {
              id: "si_int",
              object: "subscription_item",
              current_period_end: 1_780_000_000,
              price: { id: overrides.priceId ?? "price_pro_monthly", object: "price" },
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

async function stateEventsOf(tenantId: string) {
  const events = await loadAggregate(db, subscriptionAggregateId(tenantId), tenantId);
  return events.filter((event) => event.type !== CHECKOUT_OPENED_EVENT_QN);
}

// A created subscription is only admitted for a checkout the server opened, so the ledger entry
// is recorded before the webhook arrives (idempotent across retries).
async function openLedgerForCreated(payload: string): Promise<void> {
  const event = JSON.parse(payload) as {
    type: string;
    data: {
      object: {
        id: string;
        metadata: { tenantId: string };
        items: { data: Array<{ price: { id: string } }> };
      };
    };
  };
  if (event.type !== "customer.subscription.created") return;
  const subscription = event.data.object;
  const priceId = subscription.items.data[0]?.price.id;
  if (priceId === undefined) return;
  await openSubscriptionCheckout(ledgerWriteAs(stack, subscription.metadata.tenantId), {
    providerName: "stripe",
    providerSubscriptionId: subscription.id,
    priceId,
  });
}

async function postStripeWebhook(payload: string, sig: string) {
  await openLedgerForCreated(payload);
  return stack.app.request("/api/subscription/webhook/stripe", {
    method: "POST",
    body: payload,
    headers: { "stripe-signature": sig, "content-type": "application/json" },
  });
}

async function postSigned(payload: string, secret = TEST_SECRET) {
  return postStripeWebhook(payload, await signEvent(payload, secret));
}

async function deliver(event: object, secret = TEST_SECRET) {
  const res = await postSigned(JSON.stringify(event), secret);
  expect(res.status).toBe(200);
  return (await res.json()) as { processed?: boolean; duplicate?: boolean; ignored?: boolean };
}

async function listSubscriptions(n: number) {
  const admin = createTestUser({
    id: n,
    tenantId: testTenantId(n),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
  const subs = await stack.http.queryOk<{ rows: Array<Record<string, unknown>> }>(
    "billing-foundation:query:subscription:list",
    {},
    admin,
  );
  return subs.rows;
}

const systemAdmin = (id: number) =>
  createTestUser({ id, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] });

// =============================================================================
// Scenarios
// =============================================================================

describe("scenario 1: Stripe-event → DB happy path", () => {
  test("valid sig + bekannter event-type → subscription-row + subscription-event-row in DB", async () => {
    const tenantStringId = testTenantId(4001);
    await deliver(
      buildStripeSubscriptionEvent({
        eventId: "evt_4001_create",
        tenantId: tenantStringId,
        subscriptionId: "sub_4001",
        customerId: "cus_4001",
        priceId: "price_business_yearly",
      }),
    );

    const rows = await listSubscriptions(4001);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      providerName: "stripe",
      providerSubscriptionId: "sub_4001",
      providerCustomerId: "cus_4001",
      tier: "business",
      status: "active",
      // Drift pin: the deterministic aggregate ID matches between plugin and expectation.
      id: subscriptionAggregateId(tenantStringId),
    });

    const esEvents = await stateEventsOf(tenantStringId);
    expect(esEvents).toHaveLength(1);
    expect(esEvents[0]?.type).toBe("billing-foundation:event:subscription-created");
    expect(esEvents[0]?.metadata.headers?.["providerName"]).toBe("stripe");
    expect(esEvents[0]?.metadata.headers?.["providerEventId"]).toBe("evt_4001_create");
    expect(Object.keys(esEvents[0]?.metadata.headers ?? {}).sort()).toEqual([
      "providerEventId",
      "providerName",
    ]);
  });
});

describe("scenario 1a: provider PII never reaches the event store", () => {
  const customerPii = {
    email: "pii.person@example.test",
    name: "Pia Personenbezug",
    phone: "+49 170 5550199",
    address: { line1: "Datenschutzweg 7", city: "Privatstadt", postal_code: "99999" },
  };

  test("event carrying customer_details + custom_fields is stored without rawPayload or those values", async () => {
    const tenantStringId = testTenantId(4150);
    const base = buildStripeSubscriptionEvent({
      eventId: "evt_4150_pii",
      tenantId: tenantStringId,
      subscriptionId: "sub_4150",
      customerId: "cus_4150",
    });
    await deliver({
      ...base,
      data: {
        object: {
          ...base.data.object,
          customer_details: customerPii,
          custom_fields: [{ key: "vat", text: { value: "DE123456789" } }],
        },
      },
    });

    const esEvents = await stateEventsOf(tenantStringId);
    expect(esEvents).toHaveLength(1);
    expect(esEvents[0]?.metadata.headers?.["providerEventId"]).toBe("evt_4150_pii");
    expect(esEvents[0]?.metadata.headers).not.toHaveProperty("rawPayload");
    expect(esEvents[0]?.payload).not.toHaveProperty("rawPayload");

    const stored = JSON.stringify({
      headers: esEvents[0]?.metadata.headers,
      payload: esEvents[0]?.payload,
    });
    for (const secret of [
      customerPii.email,
      customerPii.name,
      customerPii.phone,
      customerPii.address.line1,
      "DE123456789",
    ]) {
      expect(stored).not.toContain(secret);
    }
  });
});

describe("invalid signature → 401, no DB write", () => {
  test("wrong webhook secret → 401, foundation sees no event", async () => {
    const event = buildStripeSubscriptionEvent({
      eventId: "evt_4002_bad",
      tenantId: testTenantId(4002),
      subscriptionId: "sub_4002",
    });

    const res = await postSigned(JSON.stringify(event), "whsec_wrong_secret");
    expect(res.status).toBe(401);
    // buildServer maps any non-ExtraRouteRejection throw from verify() to this code.
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("extra_route_signature_invalid");
    expect(await listSubscriptions(4002)).toHaveLength(0);
  });
});

describe("scenario 3: idempotency via Stripe-retry", () => {
  test("same Stripe event 2× → second attempt foundation duplicate=true, no second event row", async () => {
    const tenantStringId = testTenantId(4003);
    const event = buildStripeSubscriptionEvent({
      eventId: "evt_4003_retry",
      tenantId: tenantStringId,
      subscriptionId: "sub_4003",
    });

    expect((await deliver(event)).duplicate).toBe(false);
    expect((await deliver(event)).duplicate).toBe(true);

    expect(await stateEventsOf(tenantStringId)).toHaveLength(1);
  });
});

describe("scenario 3b: late delivery of an older Stripe event", () => {
  test("an older subscription.updated delivered after the cancellation does not reactivate the subscription", async () => {
    const base = {
      tenantId: testTenantId(4013),
      subscriptionId: "sub_4013",
      customerId: "cus_4013",
    };

    await deliver(
      buildStripeSubscriptionEvent({ ...base, eventId: "evt_4013_create", created: 1_770_000_100 }),
    );
    await deliver(
      buildStripeSubscriptionEvent({
        ...base,
        eventId: "evt_4013_deleted",
        eventType: "customer.subscription.deleted",
        status: "canceled",
        created: 1_770_000_300,
      }),
    );
    // Stripe does not guarantee delivery order; this update was emitted before the cancellation.
    await deliver(
      buildStripeSubscriptionEvent({
        ...base,
        eventId: "evt_4013_updated_late",
        eventType: "customer.subscription.updated",
        status: "active",
        priceId: "price_business_yearly",
        created: 1_770_000_200,
      }),
    );

    const rows = await listSubscriptions(4013);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "canceled", tier: "pro" });
  });
});

describe("scenario 4: ignored event-types pass through", () => {
  test("customer.created → 200 ignored, no dispatch", async () => {
    const body = await deliver(
      buildStripeSubscriptionEvent({
        eventId: "evt_4004_ignored",
        eventType: "customer.created",
        tenantId: testTenantId(4004),
      }),
    );
    expect(body.ignored).toBe(true);
    expect(body.processed).toBeUndefined();
    expect(await listSubscriptions(4004)).toHaveLength(0);
  });
});

describe("scenario 4b: customer.subscription.updated with a new price re-syncs the tier", () => {
  test("same subscription, price changes pro → business → projection tier follows", async () => {
    const tenantStringId = testTenantId(4008);
    const base = { tenantId: tenantStringId, subscriptionId: "sub_4008", customerId: "cus_4008" };
    await deliver(
      buildStripeSubscriptionEvent({
        ...base,
        eventId: "evt_4008_create",
        priceId: "price_pro_monthly",
      }),
    );
    await deliver(
      buildStripeSubscriptionEvent({
        ...base,
        eventId: "evt_4008_updated",
        eventType: "customer.subscription.updated",
        priceId: "price_business_yearly",
      }),
    );

    const rows = await listSubscriptions(4008);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["tier"]).toBe("business");

    const esEvents = await stateEventsOf(tenantStringId);
    expect(esEvents).toHaveLength(2);
    expect(esEvents[1]?.type).toBe("billing-foundation:event:subscription-updated");
  });
});

// Scenario 5: the webhook verifies against a system secret seeded in the database, which takes
// precedence over the factory fallback (rotation without redeployment).
const SEEDED_WEBHOOK_SECRET = "whsec_runtime_seeded_distinct";
const SEEDED_API_KEY = "sk_test_runtime_seeded";

describe("scenario 5: runtime-secret resolution", () => {
  test("seeded system secret overrides factory fallback: signature against seeded secret → 200 + DB row", async () => {
    // Seeded via config:write:set (backing:"secrets"), as the Sysadmin screen does in production.
    for (const [key, value] of [
      [API_KEY_CONFIG_QN, SEEDED_API_KEY],
      [WEBHOOK_SECRET_CONFIG_QN, SEEDED_WEBHOOK_SECRET],
    ]) {
      await stack.http.writeOk(
        "config:write:set",
        { key, value, scope: "system" },
        systemAdmin(9001),
      );
    }

    // Signed with the seeded secret: a webhook still using the fallback would fail.
    await deliver(
      buildStripeSubscriptionEvent({
        eventId: "evt_4005_runtime",
        tenantId: testTenantId(4005),
        subscriptionId: "sub_4005",
        customerId: "cus_4005",
        priceId: "price_pro_monthly",
      }),
      SEEDED_WEBHOOK_SECRET,
    );

    const rows = await listSubscriptions(4005);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ providerSubscriptionId: "sub_4005", tier: "pro" });
  });

  test("signature against the (now obsolete) fallback secret → 401 when system secret is set", async () => {
    const event = buildStripeSubscriptionEvent({
      eventId: "evt_4005_stale",
      tenantId: testTenantId(4006),
    });
    const res = await postSigned(JSON.stringify(event), TEST_SECRET);
    expect(res.status).toBe(401);
  });
});

// Scenario 6: billing-live gate through the full stack (factory → r.config → ctx.config(handle)).
// Every checkout here is refused before Stripe is called; one with a catalog price and an open
// gate would reach the network. Default-off alone is no proof: a wrong handle returning undefined also yields
// feature_disabled, so the positive case (flipping billing-live via config:write:set) is needed.
const BILLING_LIVE_CONFIG_QN = "subscription-stripe:config:billing-live";

describe("billing-live gate end-to-end", () => {
  const gateStack = setupTestStackForSuite(() => {
    const stripeFeature = createSubscriptionStripeFeature({
      priceToTier: PRICE_TO_TIER,
      // Without a fallback key isBillingEnabled never turns true and the gate cannot open.
      apiKey: "sk_test_fake_for_gate_test",
    });

    return {
      features: [
        ...tenantLifecycleFeatures(),
        createSecretsFeature(),
        // baseUrl matches checkoutPayload's redirect origin, else redirect-origin hardening
        // fires before the billing-live gate.
        createBillingFoundationFeature({ baseUrl: "https://app.example.com" }),
        stripeFeature,
      ],
      ...configAndSecretsDeps(),
    };
  });

  const checkoutPayload = {
    providerName: "stripe",
    priceId: "price_pro_monthly",
    successUrl: "https://app.example.com/ok",
    cancelUrl: "https://app.example.com/cancel",
  };

  const tenantAdmin = (id: number) =>
    createTestUser({ id, tenantId: testTenantId(id), roles: ["TenantAdmin"] });

  const enableBillingLive = (sysAdminId: number) =>
    gateStack.http.writeOk(
      "config:write:set",
      { key: BILLING_LIVE_CONFIG_QN, value: true, scope: "system" },
      systemAdmin(sysAdminId),
    );

  const checkoutErr = (payload: Record<string, unknown>, id: number) =>
    gateStack.http.writeErr(
      "billing-foundation:write:create-checkout-session",
      payload,
      tenantAdmin(id),
    );

  test("default-off → feature_disabled; config-flip → gate opens (real handle resolution)", async () => {
    const closed = await checkoutErr(checkoutPayload, 6001);
    expect(closed.code).toBe("feature_disabled");

    await enableBillingLive(6002);

    // Gate open: the price-catalog check now rejects an unknown priceId without reaching Stripe.
    const opened = await checkoutErr(
      { ...checkoutPayload, priceId: "price_unknown_not_in_catalog" },
      6001,
    );
    expect(opened.code).not.toBe("feature_disabled");
    expect(opened.httpStatus).toBe(422);
    expect(opened.i18nKey).toBe("billing-foundation.errors.unknownPrice");
  });

  // Without oneOffPriceIds every payment checkout is closed, also for a price the subscription catalog knows.
  test('mode:"payment" with a subscription priceId and no oneOffPriceIds is rejected as unknown_price', async () => {
    await enableBillingLive(6004);

    const error = await checkoutErr({ ...checkoutPayload, mode: "payment" }, 6003);

    expect(error.httpStatus).toBe(422);
    expect(error.i18nKey).toBe("billing-foundation.errors.unknownPrice");
    expect(error.details).toMatchObject({ reason: "unknown_price" });
  });
});
