// preparePlanSwitch (switch-plan): the target tier's stock shortfall is refused with the same
// 422 code, i18nKey and params as start-plan-checkout's assertPlanFits; a tier that fits goes
// through and stays in the allowed price ids.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createEntityExecutor, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetPiiSubjectKmsForTests,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { capCounterEntity } from "../../cap-counter/entity.ts";
import type { StockCapSpec } from "../../cap-counter/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { subscriptionAggregateId } from "../aggregate-id.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import { defineBillingPlanFit } from "../plan-fit.ts";
import { subscriptionsProjectionTable } from "../projection.ts";
import type { BillingPlanCatalog, SubscriptionProviderPlugin } from "../types.ts";
import { SubscriptionFoundationHandlers, SubscriptionStatuses } from "../web/constants.ts";
import { openSubscriptionCheckout, priceIdForTier } from "./ledgered-subscription.ts";

type PlanTier = "starter" | "pro" | "team";
type Caps = { readonly rows: number };

const CAPS_BY_TIER: Readonly<Record<PlanTier, Caps>> = {
  starter: { rows: 10 },
  pro: { rows: 1 },
  team: { rows: 10 },
};
const PRICE_TO_TIER: Readonly<Record<string, string>> = {
  price_starter: "starter",
  price_pro: "pro",
  price_team: "team",
};

const { table: stockTable } = createEntityExecutor(capCounterEntity);
const stockCap: StockCapSpec<Caps> = {
  table: stockTable,
  limit: (caps) => caps.rows,
  where: { capName: "x" },
  code: "rows-exceeded",
  i18nKey: "test.rows-exceeded",
  field: "capName",
  label: "test.switch.rows",
};

const switchCalls: string[] = [];
const switchAllowedPriceIds: (readonly string[])[] = [];

const mockProviderFeature = defineFeature("test-mock-switch-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.translations({ keys: { "test.switch.rows": { en: "rows" } } });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    priceToTier: PRICE_TO_TIER,
    isBillingEnabled: async () => true,
    retrievePrices: async (_ctx, priceIds) =>
      priceIds.map((priceId) => ({
        priceId,
        unitAmount: 1900,
        currency: "usd",
        interval: "month" as const,
        intervalCount: 1,
        active: true,
        metadata: {},
      })),
    createCheckoutSession: async (_ctx, options) => ({
      url: `https://mock.example/checkout/${options.priceId}`,
      providerCheckoutId: "cs",
    }),
    createPlanSwitchSession: async (_ctx, options) => {
      switchCalls.push(options.targetPriceId);
      switchAllowedPriceIds.push(options.allowedPriceIds);
      return { url: `https://mock.example/switch/${options.targetPriceId}` };
    },
  };
  r.applyExtension({ name: "subscriptionProvider", entity: "mock-switch-provider", ...plugin });
});

async function resolveCurrentTier(db: TenantDb, tenantId: string): Promise<string> {
  const rows = await db.selectMany(
    subscriptionsProjectionTable,
    { id: subscriptionAggregateId(tenantId) },
    { limit: 1 },
  );
  const row = rows[0];
  if (!row) return "free";
  const status = row["status"] as string;
  return status === SubscriptionStatuses.active ? (row["tier"] as string) : "free";
}

const catalog: BillingPlanCatalog<PlanTier> = {
  plans: ["starter", "pro", "team"],
  tierLabelKey: (tier) => `plan.${tier}.label`,
  benefits: () => [],
  resolveCurrentTier,
  viewRoles: ["TenantAdmin", "SystemAdmin"],
  successPath: "/billing/success",
  cancelPath: "/billing/cancel",
  providerName: "mock-switch-provider",
  fit: defineBillingPlanFit({
    capsForTier: (tier) => CAPS_BY_TIER[tier as PlanTier],
    stockCaps: [stockCap],
  }),
};

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createBillingFoundationFeature({ baseUrl: "https://app.example.com", catalog }),
      mockProviderFeature,
    ],
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(stack.db, capCounterEntity, "cap-counter");
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

async function seedStock(tenantId: string, rows: number): Promise<void> {
  for (let i = 0; i < rows; i++) {
    await seedRowViaEventStore(stack.db, stockTable, {
      tenantId,
      capName: "x",
      value: 0,
      periodStart: "2026-07-01T00:00:00Z",
    });
  }
}

async function subscribeToStarter(admin: ReturnType<typeof adminFor>): Promise<void> {
  const providerSubscriptionId = `sub_${admin.tenantId}`;
  const providerCheckoutId = await openSubscriptionCheckout(
    (handler, payload) => stack.http.writeOk(handler, payload, admin),
    {
      providerName: "mock-switch-provider",
      providerSubscriptionId,
      priceId: priceIdForTier(PRICE_TO_TIER, "starter"),
    },
  );
  await stack.http.writeOk(
    SubscriptionFoundationHandlers.processEvent,
    {
      providerEventId: `evt_${admin.tenantId}`,
      providerName: "mock-switch-provider",
      type: "subscription.created",
      providerCheckoutId,
      providerCustomerId: `cus_${admin.tenantId}`,
      providerSubscriptionId,
      status: SubscriptionStatuses.active,
      tier: "starter",
      currentPeriodEndIso: "2026-06-01T00:00:00Z",
    },
    admin,
  );
}

describe("preparePlanSwitch", () => {
  test("a switch to a tier the stock exceeds is refused like start-plan-checkout refuses it", async () => {
    switchCalls.length = 0;
    const admin = adminFor(7201);
    await seedStock(admin.tenantId, 5);
    await subscribeToStarter(admin);

    const switchError = await stack.http.writeErr(
      SubscriptionFoundationHandlers.switchPlan,
      { tier: "pro" },
      admin,
    );
    // A subscribed tenant gets a conflict from start-plan-checkout, so compare with one without.
    const unsubscribed = adminFor(7203);
    await seedStock(unsubscribed.tenantId, 5);
    const checkoutError = await stack.http.writeErr(
      SubscriptionFoundationHandlers.startPlanCheckout,
      { tier: "pro" },
      unsubscribed,
    );

    expect(switchError.httpStatus).toBe(422);
    expect(switchError.code).toBe(checkoutError.code);
    expect(switchError.i18nKey).toBe("billing-foundation.errors.planDoesNotFit");
    expect(switchError.i18nParams).toEqual({ used: 5, limit: 1, label: "rows" });
    expect(switchError.i18nKey).toBe(checkoutError.i18nKey);
    expect(switchError.i18nParams).toEqual(checkoutError.i18nParams);
    expect(switchCalls).toEqual([]);
  });

  test("a switch to a tier that fits goes through and lists only the fitting prices", async () => {
    switchCalls.length = 0;
    switchAllowedPriceIds.length = 0;
    const admin = adminFor(7202);
    await seedStock(admin.tenantId, 5);
    await subscribeToStarter(admin);

    await stack.http.writeOk(SubscriptionFoundationHandlers.switchPlan, { tier: "team" }, admin);

    expect(switchCalls).toEqual(["price_team"]);
    const [allowedPriceIds] = switchAllowedPriceIds;
    expect(allowedPriceIds).toContain("price_team");
    expect(allowedPriceIds).not.toContain("price_pro");
  });
});
