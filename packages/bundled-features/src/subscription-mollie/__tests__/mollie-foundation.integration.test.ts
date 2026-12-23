// Integration test: Mollie plugin → subscription foundation → DB.
//
// Proves the real wiring, analogous to stripe-foundation.integration:
//   1. A Mollie webhook (form-urlencoded `id=tr_xxx`) reaches the
//      webhook handler.
//   2. createSubscriptionMollieFeature (the real factory) verifies and
//      parses it through a mocked MollieClientShape (= injection port
//      `_clientShapeForTests`, so Mollie SDK 4.5.0 makes no HTTP calls;
//      vi.mock is blocked by the integration guard).
//   3. The plugin returns a SubscriptionEvent, which the webhook handler
//      dispatches to the process-event handler.
//   4. The process-event handler writes the subscription and
//      subscription event to the DB.
//
// Without this test, factory logic in createSubscriptionMollieFeature
// could drift unnoticed (drift validation, plugin registration,
// fetchAdapter binding). The plugin methods are covered separately by
// unit tests (verify-webhook.test.ts), but only this test proves the
// wiring from the factory to the foundation DB row.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  createBillingFoundationFeature,
  createSubscriptionWebhookRoute,
  subscriptionAggregateId,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type {
  PaymentResponse as MolliePayment,
  SubscriptionResponse as MollieSubscription,
} from "mollie-api-typescript/models";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { ledgerWriteAs } from "../../billing-foundation/__tests__/ledgered-subscription.ts";
import { CHECKOUT_OPENED_EVENT_QN } from "../../billing-foundation/events.ts";
import { SubscriptionFoundationHandlers } from "../../billing-foundation/web/constants.ts";
import { createSubscriptionMollieFeature } from "../feature.ts";
import type { MollieClientShape } from "../verify-webhook.ts";

// =============================================================================
// Mock Mollie client — replayable in-memory state
//
// The test state is module-level but reset by `beforeEach`, so each test
// starts with clean state. The mock client captures the state once when
// the factory is mounted; reset() mutates the Maps in place so the closure
// references remain current.
// =============================================================================

type MollieMockState = {
  payments: Map<string, MolliePayment>;
  subscriptionsByCustomer: Map<string, MollieSubscription[]>;
  /** Tracked create calls used to detect drift. */
  createCallCount: number;
};

const mockState: MollieMockState = {
  payments: new Map(),
  subscriptionsByCustomer: new Map(),
  createCallCount: 0,
};

const mollieMockClient: MollieClientShape = {
  payments: {
    get: async (id: string) => {
      const payment = mockState.payments.get(id);
      if (!payment) throw new Error(`Mollie 404: payment ${id} not found`);
      return payment;
    },
  },
  customerSubscriptions: {
    get: async (subId: string, customerId: string) => {
      const subs = mockState.subscriptionsByCustomer.get(customerId) ?? [];
      const sub = subs.find((s) => s.id === subId);
      if (!sub) throw new Error(`Mollie 404: subscription ${subId} for ${customerId}`);
      return sub;
    },
    list: async (customerId: string) => {
      return mockState.subscriptionsByCustomer.get(customerId) ?? [];
    },
    create: async (customerId, params) => {
      mockState.createCallCount += 1;
      const newSub = buildMockSubscription({
        id: `sub_created_${mockState.createCallCount}`,
        customerId,
        status: "active",
        metadata: params.metadata,
      });
      const existing = mockState.subscriptionsByCustomer.get(customerId) ?? [];
      mockState.subscriptionsByCustomer.set(customerId, [...existing, newSub]);
      return newSub;
    },
  },
};

const PRICE_TO_TIER = { plan_pro: "pro", plan_business: "business" };
const PRICE_TO_CONFIG = {
  plan_pro: {
    amountValue: "9.99",
    amountCurrency: "EUR",
    interval: "1 month",
    description: "Pro Monthly",
  },
  plan_business: {
    amountValue: "29.99",
    amountCurrency: "EUR",
    interval: "1 month",
    description: "Business Monthly",
  },
};

// =============================================================================
// Setup
// =============================================================================
const stack = setupTestStackForSuite(() => {
  // Real factory with an injection port. This exercises factory logic
  // (drift validation, plugin registration) through the test path.
  const mollieFeature = createSubscriptionMollieFeature({
    apiKey: "test_dummy_apikey",
    webhookUrl: "https://test.example.com/api/subscription/webhook/mollie",
    priceToTier: PRICE_TO_TIER,
    priceToConfig: PRICE_TO_CONFIG,
    _clientShapeForTests: mollieMockClient,
  });

  return {
    features: [...tenantLifecycleFeatures(), createBillingFoundationFeature(), mollieFeature],
    extraRoutes: [createSubscriptionWebhookRoute()],
  };
});
beforeEach(() => {
  mockState.payments.clear();
  mockState.subscriptionsByCustomer.clear();
  mockState.createCallCount = 0;
});

// =============================================================================
// Fixtures
// =============================================================================

function buildMockPayment(overrides: Partial<Record<string, unknown>> = {}): MolliePayment {
  // @cast-boundary mollie-sdk — minimal mock shape containing only the fields read by the plugin
  return {
    id: "tr_test_001",
    customerId: "cst_test_001",
    subscriptionId: "sub_test_001",
    sequenceType: "first",
    status: "paid",
    metadata: {},
    ...overrides,
  } as MolliePayment;
}

function buildMockSubscription(
  overrides: Partial<Record<string, unknown>> = {},
): MollieSubscription {
  // @cast-boundary mollie-sdk — minimal mock shape containing only the fields read by the plugin
  return {
    id: "sub_test_001",
    customerId: "cst_test_001",
    status: "active",
    nextPaymentDate: "2026-12-01",
    startDate: "2026-05-01",
    metadata: {},
    ...overrides,
  } as MollieSubscription;
}

async function stateEventsOf(tenantId: string) {
  const events = await loadAggregate(stack.db, subscriptionAggregateId(tenantId), tenantId);
  return events.filter((event) => event.type !== CHECKOUT_OPENED_EVENT_QN);
}
// The first payment is the checkout the server opened at createCheckoutSession, so its id is
// what the webhook's created event must match in the ledger.
async function seedFirstPayment(n: number, suffix: string, priceId: string) {
  const tenantId = testTenantId(n);
  const paymentId = `tr_${n}_${suffix}`;
  mockState.payments.set(
    paymentId,
    buildMockPayment({
      id: paymentId,
      customerId: `cst_${n}`,
      subscriptionId: null,
      sequenceType: "first",
      status: "paid",
      metadata: { tenantId, priceId },
    }),
  );
  await ledgerWriteAs(stack, tenantId)(SubscriptionFoundationHandlers.recordCheckoutOpened, {
    providerName: "mollie",
    providerCheckoutId: paymentId,
    priceId,
    mode: "subscription",
  });
  return { tenantId, paymentId };
}

const postWebhook = (body: string, provider = "mollie") =>
  stack.app.request(`/api/subscription/webhook/${provider}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });

const postMollieWebhook = (id: string) => postWebhook(`id=${id}`);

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

describe("scenario 1: Mollie-event → DB happy path", () => {
  test("recurring-payment paid → fetch sub → invoicePaid event → DB-row geupdated", async () => {
    // Mollie sends first-payment-paid, the plugin creates the sub on the fly.
    const { tenantId, paymentId } = await seedFirstPayment(5001, "first", "plan_pro");
    await postMollieWebhook(paymentId);

    // The subscription now exists in the mock state; a recurring charge arrives.
    mockState.payments.set(
      "tr_5001_renewal",
      buildMockPayment({
        id: "tr_5001_renewal",
        customerId: "cst_5001",
        subscriptionId: "sub_created_1",
        sequenceType: "recurring",
        status: "paid",
      }),
    );

    const res = await postMollieWebhook("tr_5001_renewal");
    expect(res.status).toBe(200);

    const rows = await listSubscriptions(5001);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      providerName: "mollie",
      tier: "pro",
      status: "active",
      id: subscriptionAggregateId(tenantId),
    });
    // The subscription id set BY THE PLUGIN, not the payment id and not null; independent of
    // the mock's "sub_created_${count}" detail.
    expect(rows[0]?.["providerSubscriptionId"]).toMatch(/^sub_/);

    const esEvents = await stateEventsOf(tenantId);
    expect(esEvents.map((event) => event.type)).toEqual([
      "billing-foundation:event:subscription-created",
      "billing-foundation:event:invoice-paid",
    ]);
    expect(esEvents[1]?.metadata.headers?.["providerEventId"]).toBe("tr_5001_renewal");
  });
});

describe("scenario 2: mandate-setup-flow — first-payment-paid without existing sub → plugin creates sub on-the-fly", () => {
  test("Plugin ruft customerSubscriptions.create + emit Created-Event → subscription-row in DB", async () => {
    const { paymentId } = await seedFirstPayment(5002, "first", "plan_business");
    const res = await postMollieWebhook(paymentId);
    expect(res.status).toBe(200);

    expect(mockState.createCallCount).toBe(1);

    const rows = await listSubscriptions(5002);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tier: "business", status: "active" });
    // Drift pin: the subscription id created by the plugin, not the payment id.
    expect(rows[0]?.["providerSubscriptionId"]).toMatch(/^sub_/);
  });
});

describe("scenario 3: idempotency via Mollie-retry", () => {
  test("same tr_xxx twice → second foundation duplicate=true, no second event-row, no second sub-create", async () => {
    const { tenantId, paymentId } = await seedFirstPayment(5003, "retry", "plan_pro");
    const res1 = await postMollieWebhook(paymentId);
    expect(res1.status).toBe(200);
    expect(await res1.json()).toMatchObject({ duplicate: false });

    const res2 = await postMollieWebhook(paymentId);
    expect(res2.status).toBe(200);
    expect(await res2.json()).toMatchObject({ duplicate: true });

    // Drift pin: ensureSubscriptionForMandate found the existing sub via list.
    expect(mockState.createCallCount).toBe(1);
    expect(await stateEventsOf(tenantId)).toHaveLength(1);
  });
});

describe("scenario 4: error + ignored paths", () => {
  // The paypal row is a drift pin: routing every request to the first plugin would break it.
  test.each([
    [
      "body without id → plugin throws, mapped to signature invalid",
      "mollie",
      "no-id-field",
      401,
      "extra_route_signature_invalid",
    ],
    [
      "provider not mounted (multi-provider routing)",
      "paypal",
      "id=tr_dummy",
      404,
      "subscription_provider_not_registered",
    ],
  ])("%s", async (_name, provider, requestBody, status, code) => {
    const res = await postWebhook(requestBody, provider);
    expect(res.status).toBe(status);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe(code);
  });

  test("sub_xxx-direct-event → 200 ignored, no DB-write", async () => {
    const res = await postMollieWebhook("sub_5004_direct");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ignored: true });
    expect(await listSubscriptions(5004)).toHaveLength(0);
  });
});
