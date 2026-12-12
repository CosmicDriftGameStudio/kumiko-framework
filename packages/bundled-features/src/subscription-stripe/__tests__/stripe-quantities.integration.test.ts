// Integration test: several line items on one Stripe subscription. A local fixture API stands in
// for Stripe, so the real SDK requests (form-encoded) are asserted end to end:
// webhook → projection `items`, setSubscriptionQuantities → subscriptions.update, and
// openCheckout with lineItems + automaticTax → checkout.sessions.create.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  cancelSubscriptionForTenant,
  createBillingFoundationFeature,
  createSubscriptionWebhookRoute,
  SubscriptionCancelTimings,
  setSubscriptionQuantities,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { createTenantDb, transaction } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import Stripe from "stripe";
import * as z from "zod";
import {
  checkoutIdFor,
  ledgerWriteAs,
  openSubscriptionCheckout,
} from "../../billing-foundation/__tests__/ledgered-subscription.ts";
import {
  TERMINATION_PROVIDER_LOCK_KEY,
  TERMINATION_PROVIDER_LOCK_NAMESPACE,
} from "../../billing-foundation/consumer-protection/termination-provider-lock.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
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
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createSubscriptionStripeFeature } from "../feature.ts";

const TEST_SECRET = "whsec_test_quantities_secret";
const TEST_API_KEY = "sk_test_quantities_apikey";
const PLAN_PRICE = "price_pro_monthly";
const SEAT_PRICE = "price_seat";
const EXTRA_PRICE = "price_extra";
const ADDON_PRICE = "price_addon";
const BASE_URL = "https://app.example.com";

type RecordedRequest = {
  readonly method: string;
  readonly path: string;
  readonly form: Record<string, string>;
};
const recorded: RecordedRequest[] = [];
const failingCancelTenants = new Set<number>();

const subscriptionIdOf = (tenantNumber: number) => `sub_quantities_${tenantNumber}`;

const subscriptionItems = [
  { id: "si_plan", price: { id: PLAN_PRICE }, quantity: 1 },
  { id: "si_seat", price: { id: SEAT_PRICE }, quantity: 3 },
  { id: "si_extra", price: { id: EXTRA_PRICE }, quantity: 1 },
];

const SUBSCRIPTION_PATH = /^\/v1\/subscriptions\/(sub_quantities_\d+)$/;

const fixtureApi = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const url = new URL(request.url);
    const form = Object.fromEntries(new URLSearchParams(await request.text()));
    if (request.method !== "GET")
      recorded.push({ method: request.method, path: url.pathname, form });
    const subscriptionId = SUBSCRIPTION_PATH.exec(url.pathname)?.[1];
    const failsCancel = [...failingCancelTenants].some(
      (tenantNumber) => subscriptionId === subscriptionIdOf(tenantNumber),
    );
    if (failsCancel && request.method === "DELETE") {
      return Response.json(
        { error: { type: "api_error", message: "cancel failed" } },
        { status: 500 },
      );
    }
    if (subscriptionId) {
      return Response.json({
        id: subscriptionId,
        object: "subscription",
        items: { object: "list", has_more: false, data: subscriptionItems },
      });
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
    if (url.pathname === "/v1/checkout/sessions") {
      return Response.json({
        id: "cs_quantities_1",
        object: "checkout.session",
        url: "https://checkout.stripe.test/c/pay/cs_quantities_1",
      });
    }
    return new Response("{}", { status: 404 });
  },
});

const appFeature = defineFeature("quantities-app", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.writeHandler(
    defineWriteHandler({
      name: "set-quantities",
      schema: z.object({
        tenantId: z.string().optional(),
        quantities: z.array(z.object({ priceId: z.string(), quantity: z.number().int() })),
      }),
      access: { roles: ["TenantAdmin"] },
      handler: async (event, ctx) => {
        await setSubscriptionQuantities(ctx, {
          ...(event.payload.tenantId && { tenantId: event.payload.tenantId }),
          quantities: event.payload.quantities,
        });
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
});

const systemAppFeature = defineFeature("quantities-system-app", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.systemScope();
  r.writeHandler(
    defineWriteHandler({
      name: "set-quantities-for-tenant",
      schema: z.object({
        tenantId: z.string().optional(),
        quantities: z.array(z.object({ priceId: z.string(), quantity: z.number().int() })),
      }),
      access: { roles: ["SystemAdmin"] },
      handler: async (event, ctx) => {
        await setSubscriptionQuantities(ctx, {
          ...(event.payload.tenantId && { tenantId: event.payload.tenantId }),
          quantities: event.payload.quantities,
        });
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
});

function cancelForTenantHandler(roles: readonly string[]) {
  return defineWriteHandler({
    name: "cancel-for-tenant",
    schema: z.object({
      tenantId: z.string(),
      when: z
        .enum([SubscriptionCancelTimings.immediately, SubscriptionCancelTimings.periodEnd])
        .optional(),
      hoursFromNow: z.number().optional(),
    }),
    access: { roles },
    handler: async (event, ctx) => {
      const result = await cancelSubscriptionForTenant(ctx, {
        tenantId: event.payload.tenantId,
        when: event.payload.when ?? SubscriptionCancelTimings.immediately,
        ...(event.payload.hoursFromNow !== undefined && {
          now: Temporal.Now.instant().add({ hours: event.payload.hoursFromNow }),
        }),
      });
      return { isSuccess: true as const, data: result };
    },
  });
}

const cancelSystemAppFeature = defineFeature("cancel-system-app", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.systemScope();
  r.writeHandler(cancelForTenantHandler(["SystemAdmin"]));
});

const cancelAppFeature = defineFeature("cancel-app", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.writeHandler(cancelForTenantHandler(["TenantAdmin"]));
});

let stack: TestStack;
const stripeForFixtures = new Stripe(TEST_API_KEY);

beforeAll(async () => {
  const stripeFeature = createSubscriptionStripeFeature({
    webhookSecret: TEST_SECRET,
    apiKey: TEST_API_KEY,
    priceToTier: { [PLAN_PRICE]: "pro" },
    quantityPriceIds: [SEAT_PRICE, EXTRA_PRICE, ADDON_PRICE],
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
      createBillingFoundationFeature({ baseUrl: BASE_URL }),
      stripeFeature,
      appFeature,
      systemAppFeature,
      cancelSystemAppFeature,
      cancelAppFeature,
    ],
    masterKeyProvider,
    extraContext: ({ db: ctxDb, registry }) => ({
      configResolver: resolver,
      configEncryption: encryption,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      secrets: createSecretsContext({ db: ctxDb, masterKeyProvider, registry }),
    }),
    extraRoutes: [createSubscriptionWebhookRoute()],
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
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

function admin(id: number) {
  return createTestUser({ id, tenantId: testTenantId(id), roles: ["TenantAdmin"] });
}

async function subscriptionRowOf(id: number) {
  const subs = (await stack.http.queryOk(
    "billing-foundation:query:subscription:list",
    {},
    admin(id),
  )) as { rows: Array<Record<string, unknown>> };
  return subs.rows[0];
}

async function postSubscriptionEvent(
  tenantNumber: number,
  event: { readonly type: string; readonly status: string },
) {
  const tenantId = testTenantId(tenantNumber);
  const subscriptionId = subscriptionIdOf(tenantNumber);
  const payload = JSON.stringify({
    id: `evt_quantities_${event.type}_${tenantNumber}`,
    object: "event",
    api_version: "2026-04-22.dahlia",
    created: 1_770_000_000,
    type: event.type,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: {
      object: {
        id: subscriptionId,
        object: "subscription",
        customer: `cus_quantities_${tenantNumber}`,
        status: event.status,
        metadata: { tenantId },
        items: {
          object: "list",
          has_more: false,
          data: subscriptionItems.map((item) => ({
            ...item,
            object: "subscription_item",
            current_period_end: 1_780_000_000,
            price: { ...item.price, object: "price" },
          })),
        },
      },
    },
  });
  const sig = await stripeForFixtures.webhooks.generateTestHeaderStringAsync({
    payload,
    secret: TEST_SECRET,
  });
  return stack.app.request("/api/subscription/webhook/stripe", {
    method: "POST",
    body: payload,
    headers: { "stripe-signature": sig, "content-type": "application/json" },
  });
}

async function postSubscriptionCreated(tenantNumber: number) {
  await openSubscriptionCheckout(ledgerWriteAs(stack, testTenantId(tenantNumber)), {
    providerName: "stripe",
    providerSubscriptionId: subscriptionIdOf(tenantNumber),
    priceId: PLAN_PRICE,
  });
  return postSubscriptionEvent(tenantNumber, {
    type: "customer.subscription.created",
    status: "active",
  });
}

describe("quantity positions on a Stripe subscription", () => {
  test("a three-item subscription is projected with every position, tier from the plan item", async () => {
    const res = await postSubscriptionCreated(7001);
    expect(res.status).toBe(200);
    const row = await subscriptionRowOf(7001);
    expect(row?.["tier"]).toBe("pro");
    expect(row?.["items"]).toEqual([
      { priceId: PLAN_PRICE, quantity: 1 },
      { priceId: SEAT_PRICE, quantity: 3 },
      { priceId: EXTRA_PRICE, quantity: 1 },
    ]);
  });

  test("setQuantities changes, adds and removes positions in one prorated update", async () => {
    await postSubscriptionCreated(7002);
    recorded.length = 0;
    await stack.http.writeOk(
      "quantities-app:write:set-quantities",
      {
        quantities: [
          { priceId: SEAT_PRICE, quantity: 5 },
          { priceId: ADDON_PRICE, quantity: 2 },
          { priceId: EXTRA_PRICE, quantity: 0 },
        ],
      },
      admin(7002),
    );
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.path).toBe(`/v1/subscriptions/${subscriptionIdOf(7002)}`);
    expect(recorded[0]?.form).toEqual({
      proration_behavior: "create_prorations",
      "items[0][id]": "si_seat",
      "items[0][quantity]": "5",
      "items[1][price]": ADDON_PRICE,
      "items[1][quantity]": "2",
      "items[2][id]": "si_extra",
      "items[2][deleted]": "true",
    });
  });

  test("a system handler sets another tenant's quantities; without tenantId the caller's own subscription is used", async () => {
    await postSubscriptionCreated(7005);
    await postSubscriptionCreated(7008);
    const systemAdmin = createTestUser({
      id: 9002,
      tenantId: SYSTEM_TENANT_ID,
      roles: ["SystemAdmin"],
    });
    recorded.length = 0;
    await stack.http.writeOk(
      "quantities-system-app:write:set-quantities-for-tenant",
      { tenantId: testTenantId(7005), quantities: [{ priceId: SEAT_PRICE, quantity: 6 }] },
      systemAdmin,
    );
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.path).toBe(`/v1/subscriptions/${subscriptionIdOf(7005)}`);
    expect(recorded[0]?.form).toMatchObject({
      "items[0][id]": "si_seat",
      "items[0][quantity]": "6",
    });

    recorded.length = 0;
    await stack.http.writeOk(
      "quantities-app:write:set-quantities",
      { quantities: [{ priceId: SEAT_PRICE, quantity: 2 }] },
      admin(7005),
    );
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.path).toBe(`/v1/subscriptions/${subscriptionIdOf(7005)}`);
    expect(recorded[0]?.form).toMatchObject({ "items[0][quantity]": "2" });
  });

  test("a system-scope handler without tenantId uses the caller's own subscription", async () => {
    await postSubscriptionCreated(7009);
    recorded.length = 0;
    await stack.http.writeOk(
      "quantities-system-app:write:set-quantities-for-tenant",
      { quantities: [{ priceId: SEAT_PRICE, quantity: 4 }] },
      createTestUser({ id: 9003, tenantId: testTenantId(7009), roles: ["SystemAdmin"] }),
    );
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.path).toBe(`/v1/subscriptions/${subscriptionIdOf(7009)}`);
    expect(recorded[0]?.form).toMatchObject({ "items[0][quantity]": "4" });
  });

  test("a foreign tenantId from a handler without system scope is refused", async () => {
    await postSubscriptionCreated(7006);
    recorded.length = 0;
    const error = await stack.http.writeErr(
      "quantities-app:write:set-quantities",
      { tenantId: testTenantId(7006), quantities: [{ priceId: SEAT_PRICE, quantity: 9 }] },
      admin(7007),
    );
    expect(error.httpStatus).toBe(500);
    expect(JSON.stringify(error)).toContain("requires ctx.systemDb");
    expect(recorded).toHaveLength(0);
  });

  test("a price outside quantityPriceIds (the plan price included) is rejected without a Stripe call", async () => {
    await postSubscriptionCreated(7003);
    recorded.length = 0;
    for (const priceId of ["price_not_listed", PLAN_PRICE]) {
      const error = await stack.http.writeErr(
        "quantities-app:write:set-quantities",
        { quantities: [{ priceId, quantity: 2 }] },
        admin(7003),
      );
      expect(error.httpStatus).toBe(422);
      expect(error.details).toMatchObject({ reason: "quantity_price_not_allowed" });
    }
    expect(recorded).toHaveLength(0);
  });

  test("cancelSubscriptionForTenant ends another tenant's subscription at Stripe; a tenant without one is a no-op", async () => {
    await postSubscriptionCreated(7010);
    const systemAdmin = createTestUser({
      id: 9004,
      tenantId: SYSTEM_TENANT_ID,
      roles: ["SystemAdmin"],
    });
    recorded.length = 0;
    const cancelled = await stack.http.writeOk(
      "cancel-system-app:write:cancel-for-tenant",
      { tenantId: testTenantId(7010) },
      systemAdmin,
    );
    expect(cancelled).toEqual({ cancelled: true });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.method).toBe("DELETE");
    expect(recorded[0]?.path).toBe(`/v1/subscriptions/${subscriptionIdOf(7010)}`);

    recorded.length = 0;
    const noSubscription = await stack.http.writeOk(
      "cancel-system-app:write:cancel-for-tenant",
      { tenantId: testTenantId(7011) },
      systemAdmin,
    );
    expect(noSubscription).toEqual({ cancelled: false, reason: "no_subscription" });
    expect(recorded).toHaveLength(0);
  });

  test("cancelSubscriptionForTenant leaves an already canceled subscription alone", async () => {
    await postSubscriptionCreated(7012);
    const deleted = await postSubscriptionEvent(7012, {
      type: "customer.subscription.deleted",
      status: "canceled",
    });
    expect(deleted.status).toBe(200);
    expect((await subscriptionRowOf(7012))?.["status"]).toBe("canceled");
    recorded.length = 0;
    const result = await stack.http.writeOk(
      "cancel-system-app:write:cancel-for-tenant",
      { tenantId: testTenantId(7012) },
      createTestUser({ id: 9005, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] }),
    );
    expect(result).toEqual({ cancelled: false, reason: "already_canceled" });
    expect(recorded).toHaveLength(0);
  });

  test("cancelSubscriptionForTenant with period-end updates the subscription to cancel at period end instead of deleting it", async () => {
    await postSubscriptionCreated(7015);
    recorded.length = 0;
    const result = await stack.http.writeOk(
      "cancel-system-app:write:cancel-for-tenant",
      { tenantId: testTenantId(7015), when: SubscriptionCancelTimings.periodEnd },
      createTestUser({ id: 9006, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] }),
    );
    expect(result).toEqual({ cancelled: true });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.method).toBe("POST");
    expect(recorded[0]?.path).toBe(`/v1/subscriptions/${subscriptionIdOf(7015)}`);
    expect(recorded[0]?.form).toEqual({ cancel_at_period_end: "true" });
  });

  test("a tenant admin cancels the own tenant's subscription through a handler without system scope", async () => {
    await postSubscriptionCreated(7016);
    recorded.length = 0;
    const result = await stack.http.writeOk(
      "cancel-app:write:cancel-for-tenant",
      { tenantId: testTenantId(7016) },
      admin(7016),
    );
    expect(result).toEqual({ cancelled: true });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.method).toBe("DELETE");
    expect(recorded[0]?.path).toBe(`/v1/subscriptions/${subscriptionIdOf(7016)}`);
  });

  test("a fresh incomplete subscription is still cancelled at the provider, a stale one counts as already canceled without a provider call", async () => {
    await openSubscriptionCheckout(ledgerWriteAs(stack, testTenantId(7017)), {
      providerName: "stripe",
      providerSubscriptionId: subscriptionIdOf(7017),
      priceId: PLAN_PRICE,
    });
    const posted = await postSubscriptionEvent(7017, {
      type: "customer.subscription.created",
      status: "incomplete",
    });
    expect(posted.status).toBe(200);
    expect((await subscriptionRowOf(7017))?.["status"]).toBe("incomplete");
    const systemAdmin = createTestUser({
      id: 9007,
      tenantId: SYSTEM_TENANT_ID,
      roles: ["SystemAdmin"],
    });

    recorded.length = 0;
    const stale = await stack.http.writeOk(
      "cancel-system-app:write:cancel-for-tenant",
      { tenantId: testTenantId(7017), hoursFromNow: 48 },
      systemAdmin,
    );
    expect(stale).toEqual({ cancelled: false, reason: "already_canceled" });
    expect(recorded).toHaveLength(0);

    const fresh = await stack.http.writeOk(
      "cancel-system-app:write:cancel-for-tenant",
      { tenantId: testTenantId(7017) },
      systemAdmin,
    );
    expect(fresh).toEqual({ cancelled: true });
    expect(recorded).toHaveLength(1);
  });

  test("cancelSubscriptionForTenant waits for the termination lock of the tenant before it reads the subscription and calls the provider", async () => {
    await postSubscriptionCreated(7020);
    recorded.length = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let signalHeld: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      signalHeld = resolve;
    });
    const holder = transaction(stack.db, async (tx) => {
      await createTenantDb({ db: tx, tenantId: testTenantId(7020) }).advisoryXactLock(
        TERMINATION_PROVIDER_LOCK_NAMESPACE,
        TERMINATION_PROVIDER_LOCK_KEY,
      );
      signalHeld();
      await gate;
    });
    await held;

    const cancel = stack.http.writeOk(
      "cancel-system-app:write:cancel-for-tenant",
      { tenantId: testTenantId(7020) },
      createTestUser({ id: 9010, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] }),
    );
    const settledWhileLocked = await Promise.race([
      cancel.then(() => true),
      Bun.sleep(300).then(() => false),
    ]);
    expect(settledWhileLocked).toBe(false);
    expect(recorded).toHaveLength(0);

    release();
    await holder;
    expect(await cancel).toEqual({ cancelled: true });
    expect(recorded).toHaveLength(1);
  });

  test("a provider failure while cancelling answers 422 provider_cancel_failed instead of an untyped 500", async () => {
    await postSubscriptionCreated(7018);
    failingCancelTenants.add(7018);
    try {
      const error = await stack.http.writeErr(
        "cancel-system-app:write:cancel-for-tenant",
        { tenantId: testTenantId(7018) },
        createTestUser({ id: 9008, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] }),
      );
      expect(error.httpStatus).toBe(422);
      expect(error.details).toMatchObject({ reason: "provider_cancel_failed" });
    } finally {
      failingCancelTenants.delete(7018);
    }
  });

  test("cancelSubscriptionForTenant for a foreign tenant from a handler without system scope is refused", async () => {
    await postSubscriptionCreated(7013);
    recorded.length = 0;
    const error = await stack.http.writeErr(
      "cancel-app:write:cancel-for-tenant",
      { tenantId: testTenantId(7013) },
      admin(7014),
    );
    expect(error.httpStatus).toBe(500);
    expect(JSON.stringify(error)).toContain("requires ctx.systemDb");
    expect(recorded).toHaveLength(0);
  });

  test("checkout with lineItems and automaticTax sends them to Stripe", async () => {
    recorded.length = 0;
    const opened = (await stack.http.writeOk(
      "billing-foundation:write:create-checkout-session",
      {
        providerName: "stripe",
        priceId: PLAN_PRICE,
        successUrl: `${BASE_URL}/ok`,
        cancelUrl: `${BASE_URL}/cancel`,
        lineItems: [{ priceId: SEAT_PRICE, quantity: 4 }],
        automaticTax: true,
      },
      admin(7004),
    )) as { url: string };
    expect(opened.url).toBe("https://checkout.stripe.test/c/pay/cs_quantities_1");
    const form = recorded.find((request) => request.path === "/v1/checkout/sessions")?.form;
    expect(form).toMatchObject({
      mode: "subscription",
      "line_items[0][price]": PLAN_PRICE,
      "line_items[0][quantity]": "1",
      "line_items[1][price]": SEAT_PRICE,
      "line_items[1][quantity]": "4",
      "automatic_tax[enabled]": "true",
      "tax_id_collection[enabled]": "true",
    });
  });

  test("checkout with more lineItems than fit next to the plan position answers 422 without a Stripe call", async () => {
    recorded.length = 0;
    const lineItems = Array.from({ length: 20 }, () => ({ priceId: SEAT_PRICE, quantity: 1 }));
    const error = await stack.http.writeErr(
      "billing-foundation:write:create-checkout-session",
      {
        providerName: "stripe",
        priceId: PLAN_PRICE,
        successUrl: `${BASE_URL}/ok`,
        cancelUrl: `${BASE_URL}/cancel`,
        lineItems,
      },
      admin(7019),
    );
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: "too_many_line_items" });
    expect(recorded).toHaveLength(0);
  });
});
