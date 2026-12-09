// Integration test: the app only names its target quantities (`desiredQuantities`); billing-foundation
// sets them when the subscription becomes active and reconciles them daily. A local fixture API stands
// in for Stripe and keeps per-subscription items, so what the provider ends up holding is asserted.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createBillingFoundationFeature,
  createSubscriptionWebhookRoute,
  type SubscriptionLineItem,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { type HandlerContext, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import Stripe from "stripe";
import {
  checkoutIdFor,
  ledgerWriteAs,
  openSubscriptionCheckout,
} from "../../billing-foundation/__tests__/ledgered-subscription.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { configValuesTable, createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import {
  createSecretsContext,
  createSecretsFeature,
  tenantSecretsTable,
} from "../../secrets/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createSubscriptionStripeFeature } from "../feature.ts";

const TEST_SECRET = "whsec_test_desired_quantities_secret";
const TEST_API_KEY = "sk_test_desired_quantities_apikey";
const PLAN_PRICE = "price_pro_monthly";
const SEAT_PRICE = "price_seat";
const ADDON_PRICE = "price_addon";
const BASE_URL = "https://app.example.com";

type ProviderItem = { id: string; priceId: string; quantity: number };
type RecordedUpdate = { readonly subscriptionId: string; readonly form: Record<string, string> };

const providerItems = new Map<string, ProviderItem[]>();
const updates: RecordedUpdate[] = [];
const warnings: string[] = [];

const subscriptionIdOf = (tenantNumber: number) => `sub_desired_${tenantNumber}`;
const SUBSCRIPTION_PATH = /^\/v1\/subscriptions\/(sub_desired_\d+)$/;
const ITEM_FIELD = /^items\[(\d+)\]\[(\w+)\]$/;

function seedProvider(tenantNumber: number, seats: number): void {
  providerItems.set(subscriptionIdOf(tenantNumber), [
    { id: `si_plan_${tenantNumber}`, priceId: PLAN_PRICE, quantity: 1 },
    { id: `si_seat_${tenantNumber}`, priceId: SEAT_PRICE, quantity: seats },
  ]);
}

function seatsAtProvider(tenantNumber: number): number {
  const items = providerItems.get(subscriptionIdOf(tenantNumber)) ?? [];
  return items.find((item) => item.priceId === SEAT_PRICE)?.quantity ?? 0;
}

function applyUpdate(subscriptionId: string, form: Record<string, string>): void {
  const items = providerItems.get(subscriptionId) ?? [];
  const byIndex = new Map<string, Record<string, string>>();
  for (const [key, value] of Object.entries(form)) {
    const match = ITEM_FIELD.exec(key);
    if (!match?.[1] || !match[2]) continue;
    byIndex.set(match[1], { ...byIndex.get(match[1]), [match[2]]: value });
  }
  for (const change of byIndex.values()) {
    const existing = items.find((item) => item.id === change["id"]);
    if (existing && change["quantity"] !== undefined)
      existing.quantity = Number(change["quantity"]);
    if (!existing && change["price"] !== undefined) {
      items.push({
        id: `si_new_${items.length}`,
        priceId: change["price"],
        quantity: Number(change["quantity"] ?? 1),
      });
    }
  }
  providerItems.set(subscriptionId, items);
}

function stripeItemsOf(subscriptionId: string) {
  return (providerItems.get(subscriptionId) ?? []).map((item) => ({
    id: item.id,
    object: "subscription_item",
    quantity: item.quantity,
    current_period_end: 1_780_000_000,
    price: { id: item.priceId, object: "price" },
  }));
}

function subscriptionObject(subscriptionId: string, tenantNumber: number, status: string) {
  return {
    id: subscriptionId,
    object: "subscription",
    customer: `cus_desired_${tenantNumber}`,
    status,
    metadata: { tenantId: testTenantId(tenantNumber) },
    items: { object: "list", has_more: false, data: stripeItemsOf(subscriptionId) },
  };
}

const fixtureApi = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const url = new URL(request.url);
    const form = Object.fromEntries(new URLSearchParams(await request.text()));
    const subscriptionId = SUBSCRIPTION_PATH.exec(url.pathname)?.[1];
    if (subscriptionId) {
      if (request.method !== "GET") {
        updates.push({ subscriptionId, form });
        applyUpdate(subscriptionId, form);
      }
      const tenantNumber = Number(subscriptionId.replace("sub_desired_", ""));
      return Response.json(subscriptionObject(subscriptionId, tenantNumber, "active"));
    }
    if (url.pathname === "/v1/checkout/sessions" && request.method === "GET") {
      const subscription = url.searchParams.get("subscription") ?? "";
      return Response.json({
        object: "list",
        data: [{ id: checkoutIdFor("stripe", subscription), object: "checkout.session" }],
        has_more: false,
        url: url.pathname,
      });
    }
    return new Response("{}", { status: 404 });
  },
});

const desiredByTenant = new Map<string, readonly SubscriptionLineItem[]>();
const failingTenants = new Set<string>();
const hookCalls: string[] = [];

async function desiredQuantities(ctx: HandlerContext): Promise<readonly SubscriptionLineItem[]> {
  hookCalls.push(ctx.user.tenantId);
  if (failingTenants.has(ctx.user.tenantId)) throw new Error("app quantity lookup failed");
  return desiredByTenant.get(ctx.user.tenantId) ?? [];
}

const captureLogger: Logger = {
  warn: (message: string) => {
    if (message.startsWith("[billing-foundation:")) warnings.push(message);
  },
  info: () => {},
  error: () => {},
  debug: () => {},
  child() {
    return this;
  },
};

let stack: TestStack;
const stripeForFixtures = new Stripe(TEST_API_KEY);

beforeAll(async () => {
  const stripeFeature = createSubscriptionStripeFeature({
    webhookSecret: TEST_SECRET,
    apiKey: TEST_API_KEY,
    priceToTier: { [PLAN_PRICE]: "pro" },
    quantityPriceIds: [SEAT_PRICE, ADDON_PRICE],
    clientConfig: {
      host: "127.0.0.1",
      port: fixtureApi.port,
      protocol: "http",
      maxNetworkRetries: 0,
    },
  });
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createBillingFoundationFeature({ baseUrl: BASE_URL, desiredQuantities }),
      stripeFeature,
    ],
    masterKeyProvider,
    extraContext: ({ db: ctxDb, registry }) => ({
      configResolver: resolver,
      configEncryption: encryption,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      secrets: createSecretsContext({ db: ctxDb, masterKeyProvider, registry }),
      log: captureLogger,
    }),
    extraRoutes: [createSubscriptionWebhookRoute()],
    jobs: { consumerLane: "worker" },
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
  await stack.http.writeOk(
    "config:write:set",
    { key: "subscription-stripe:config:billing-live", value: true, scope: "system" },
    createTestUser({ id: 9001, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] }),
  );
});

afterAll(async () => {
  await stack.cleanup();
  await fixtureApi.stop(true);
});

beforeEach(() => {
  updates.length = 0;
  warnings.length = 0;
  hookCalls.length = 0;
  failingTenants.clear();
});

function admin(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

async function createTenantRow(tenantNumber: number): Promise<void> {
  const user = admin(tenantNumber);
  await stack.http.writeOk(
    TenantHandlers.create,
    { id: user.tenantId, key: `t-${user.tenantId}`, name: `Quantities Tenant ${tenantNumber}` },
    user,
  );
}

let eventCounter = 0;

async function postSubscriptionCreated(tenantNumber: number, status = "active") {
  const subscriptionId = subscriptionIdOf(tenantNumber);
  await openSubscriptionCheckout(ledgerWriteAs(stack, testTenantId(tenantNumber)), {
    providerName: "stripe",
    providerSubscriptionId: subscriptionId,
    priceId: PLAN_PRICE,
  });
  await postStripeEvent(tenantNumber, "customer.subscription.created", status);
}

async function postStripeEvent(tenantNumber: number, type: string, status: string) {
  const subscriptionId = subscriptionIdOf(tenantNumber);
  eventCounter += 1;
  const payload = JSON.stringify({
    id: `evt_desired_${eventCounter}`,
    object: "event",
    api_version: "2026-04-22.dahlia",
    created: 1_770_000_000 + eventCounter,
    type,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: { object: subscriptionObject(subscriptionId, tenantNumber, status) },
  });
  const signature = await stripeForFixtures.webhooks.generateTestHeaderStringAsync({
    payload,
    secret: TEST_SECRET,
  });
  const response = await stack.app.request("/api/subscription/webhook/stripe", {
    method: "POST",
    body: payload,
    headers: { "stripe-signature": signature, "content-type": "application/json" },
  });
  expect(response.status).toBe(200);
}

async function runDailySync(): Promise<void> {
  if (!stack.jobRunner) throw new Error("stack.jobRunner not wired");
  await stack.jobRunner.dispatch("billing-foundation:job:sync-subscriptions", {});
  await stack.drainJobs();
  await stack.jobRunner.dispatch("billing-foundation:job:reconcile-subscription-quantities", {});
}

const seats = (quantity: number): readonly SubscriptionLineItem[] => [
  { priceId: SEAT_PRICE, quantity },
];

describe("desiredQuantities", () => {
  test("a subscription that becomes active gets the app's quantities at the provider", async () => {
    seedProvider(8101, 3);
    desiredByTenant.set(testTenantId(8101), [...seats(5), { priceId: ADDON_PRICE, quantity: 2 }]);
    await postSubscriptionCreated(8101);
    await stack.drainJobs();

    expect(seatsAtProvider(8101)).toBe(5);
    expect(providerItems.get(subscriptionIdOf(8101))?.map((item) => item.priceId)).toContain(
      ADDON_PRICE,
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]?.subscriptionId).toBe(subscriptionIdOf(8101));
    expect(warnings).toHaveLength(0);
  });

  test("drift at the provider is corrected by the daily sync and logged as a warning", async () => {
    await createTenantRow(8102);
    seedProvider(8102, 3);
    desiredByTenant.set(testTenantId(8102), seats(5));
    await postSubscriptionCreated(8102);
    await stack.drainJobs();
    expect(seatsAtProvider(8102)).toBe(5);

    providerItems.get(subscriptionIdOf(8102))?.forEach((item) => {
      if (item.priceId === SEAT_PRICE) item.quantity = 9;
    });
    updates.length = 0;
    await runDailySync();
    await stack.drainJobs();

    expect(seatsAtProvider(8102)).toBe(5);
    expect(updates).toHaveLength(1);
    expect(warnings).toEqual([
      `[billing-foundation:reconcile-quantities] drift tenant=${testTenantId(8102)} price=${SEAT_PRICE} desired=5 actual=9`,
    ]);
  });

  test("equal quantities cause no write at the provider, at activation or in the daily sync", async () => {
    await createTenantRow(8103);
    seedProvider(8103, 3);
    desiredByTenant.set(testTenantId(8103), seats(3));
    await postSubscriptionCreated(8103);
    await stack.drainJobs();
    await runDailySync();
    await stack.drainJobs();

    expect(hookCalls).toContain(testTenantId(8103));
    expect(updates).toHaveLength(0);
    expect(warnings).toHaveLength(0);
  });

  test("desired quantities that can never be applied are answered and logged, not retried", async () => {
    await createTenantRow(8108);
    seedProvider(8108, 3);
    desiredByTenant.set(testTenantId(8108), seats(3));
    await postSubscriptionCreated(8108);
    await stack.drainJobs();
    const tenantId = testTenantId(8108);
    const invalidCases: readonly {
      readonly desired: readonly SubscriptionLineItem[];
      readonly code: string;
    }[] = [
      { desired: seats(2.5), code: "invalid_quantity" },
      { desired: seats(-1), code: "invalid_quantity" },
      { desired: [...seats(5), ...seats(5)], code: "duplicate_quantity_price" },
    ];

    for (const { desired, code } of invalidCases) {
      desiredByTenant.set(tenantId, desired);
      warnings.length = 0;
      hookCalls.length = 0;
      updates.length = 0;
      await runDailySync();
      await stack.drainJobs();

      expect(updates).toHaveLength(0);
      expect(seatsAtProvider(8108)).toBe(3);
      expect(hookCalls.filter((hooked) => hooked === tenantId)).toHaveLength(1);
      expect(
        warnings.filter((warning) => warning.includes(tenantId) && warning.includes(code)),
      ).toHaveLength(1);
    }
  });

  test("an update that only changes quantities writes nothing at the provider, even when target and actual differ", async () => {
    seedProvider(8106, 3);
    desiredByTenant.set(testTenantId(8106), seats(3));
    await postSubscriptionCreated(8106);
    await stack.drainJobs();
    desiredByTenant.set(testTenantId(8106), seats(1));
    updates.length = 0;
    hookCalls.length = 0;

    await postStripeEvent(8106, "customer.subscription.updated", "active");
    await stack.drainJobs();

    expect(updates).toHaveLength(0);
    expect(hookCalls).toHaveLength(0);
    expect(seatsAtProvider(8106)).toBe(3);
  });

  test("created as incomplete, the quantities are set only when the update makes it active", async () => {
    seedProvider(8107, 3);
    desiredByTenant.set(testTenantId(8107), seats(5));
    await postSubscriptionCreated(8107, "incomplete");
    await stack.drainJobs();
    expect(updates).toHaveLength(0);
    expect(seatsAtProvider(8107)).toBe(3);

    await postStripeEvent(8107, "customer.subscription.updated", "active");
    await stack.drainJobs();

    expect(seatsAtProvider(8107)).toBe(5);
    expect(updates).toHaveLength(1);
  });

  test("a tenant whose lookup fails is retried and does not stop the other tenants", async () => {
    await createTenantRow(8104);
    await createTenantRow(8105);
    for (const tenantNumber of [8104, 8105]) {
      seedProvider(tenantNumber, 3);
      desiredByTenant.set(testTenantId(tenantNumber), seats(3));
      await postSubscriptionCreated(tenantNumber);
    }
    await stack.drainJobs();
    desiredByTenant.set(testTenantId(8105), seats(5));
    failingTenants.add(testTenantId(8104));
    hookCalls.length = 0;
    updates.length = 0;

    await runDailySync();

    await waitFor(async () => {
      expect(seatsAtProvider(8105)).toBe(5);
      expect(
        hookCalls.filter((tenantId) => tenantId === testTenantId(8104)).length,
      ).toBeGreaterThan(1);
    });
    expect(updates.map((update) => update.subscriptionId)).toEqual([subscriptionIdOf(8105)]);

    failingTenants.clear();
    await stack.drainJobs();
  });
});
