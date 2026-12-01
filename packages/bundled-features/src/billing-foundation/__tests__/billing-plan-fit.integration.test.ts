// catalog.fit: a tier whose limit is below the tenant's current stock is listed with a reason
// by the plans query and refused with 422 by start-plan-checkout and switch-plan. The stock is
// cap-counter rows, standing in for any entity table an app caps.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createEntityExecutor, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  deleteRowsViaEventStore,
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
import { noteEntryEntity } from "../../notes-history/entity.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { subscriptionAggregateId } from "../aggregate-id.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import { defineBillingPlanFit } from "../plan-fit.ts";
import { subscriptionsProjectionTable } from "../projection.ts";
import type {
  BillingPlanCatalog,
  BillingPlanFitCheck,
  SubscriptionProviderPlugin,
} from "../types.ts";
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
  label: "test.fit.rows",
};
// No label: the reason names the field itself.
const unlabeledStockCap: StockCapSpec<Caps> = {
  table: stockTable,
  limit: (caps) => caps.rows,
  where: { capName: "y" },
  code: "rows-exceeded",
  i18nKey: "test.rows-exceeded",
  field: "capName",
};

const checkoutCalls: string[] = [];
const switchCalls: string[] = [];
const switchAllowedPriceIds: (readonly string[])[] = [];

const mockProviderFeature = defineFeature("test-mock-fit-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.translations({ keys: { "test.fit.rows": { en: "rows" } } });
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
    createCheckoutSession: async (_ctx, options) => {
      checkoutCalls.push(options.priceId);
      return { url: `https://mock.example/checkout/${options.priceId}`, providerCheckoutId: "cs" };
    },
    createPlanSwitchSession: async (_ctx, options) => {
      switchCalls.push(options.targetPriceId);
      switchAllowedPriceIds.push(options.allowedPriceIds);
      return { url: `https://mock.example/switch/${options.targetPriceId}` };
    },
  };
  r.applyExtension({ name: "subscriptionProvider", entity: "mock-fit-provider", ...plugin });
});

const germanCopyFeature = defineFeature("test-german-copy", (r) => {
  r.translations({
    keys: {
      "test.fit.rows": { de: "Zeilen" },
      "billing-foundation.plans.blockedByStockCap": {
        de: "Du nutzt {used} {label}, dieser Tarif erlaubt {limit}.",
      },
    },
  });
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

const realFit = defineBillingPlanFit({
  capsForTier: (tier) => CAPS_BY_TIER[tier as PlanTier],
  stockCaps: [stockCap, unlabeledStockCap],
});

let fitFault: "none" | "throws" | "count-fails" = "none";
// The table is never created in this stack, so counting it fails inside Postgres.
const countOnMissingTable: readonly BillingPlanFitCheck[] = [
  { table: createEntityExecutor(noteEntryEntity).table, field: "id", limit: 0 },
];

const catalog: BillingPlanCatalog<PlanTier> = {
  plans: ["starter", "pro", "team"],
  tierLabelKey: (tier) => `plan.${tier}.label`,
  benefits: () => [],
  resolveCurrentTier,
  viewRoles: ["TenantAdmin", "SystemAdmin"],
  successPath: "/billing/success",
  cancelPath: "/billing/cancel",
  providerName: "mock-fit-provider",
  fit: (tier) => {
    if (fitFault === "throws") throw new Error("capsForTier failed");
    if (fitFault === "count-fails") return countOnMissingTable;
    return realFit(tier);
  },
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
      germanCopyFeature,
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

async function seedStock(tenantId: string, rows: number, capName = "x"): Promise<void> {
  for (let i = 0; i < rows; i++) {
    await seedRowViaEventStore(stack.db, stockTable, {
      tenantId,
      capName,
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
      providerName: "mock-fit-provider",
      providerSubscriptionId,
      priceId: priceIdForTier(PRICE_TO_TIER, "starter"),
    },
  );
  await stack.http.writeOk(
    SubscriptionFoundationHandlers.processEvent,
    {
      providerEventId: `evt_${admin.tenantId}`,
      providerName: "mock-fit-provider",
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

type PlansResult = {
  currentTier: { tier: string; overLimitReasons?: string[] };
  plans: Array<{ tier: string; blockedReasons?: string[] }>;
};

async function applyProviderTierChange(
  admin: ReturnType<typeof adminFor>,
  tier: PlanTier,
): Promise<void> {
  await stack.http.writeOk(
    SubscriptionFoundationHandlers.processEvent,
    {
      providerEventId: `evt_${admin.tenantId}_${tier}`,
      providerName: "mock-fit-provider",
      type: "subscription.updated",
      providerCustomerId: `cus_${admin.tenantId}`,
      providerSubscriptionId: `sub_${admin.tenantId}`,
      status: SubscriptionStatuses.active,
      tier,
      currentPeriodEndIso: "2026-06-01T00:00:00Z",
    },
    admin,
  );
}

describe("catalog.fit", () => {
  test("billing-plans lists a reason only for the tier the stock exceeds", async () => {
    const admin = adminFor(7101);
    await seedStock(admin.tenantId, 5);

    const result = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      admin,
    )) as PlansResult;

    expect(result.plans.find((p) => p.tier === "starter")?.blockedReasons).toBeUndefined();
    expect(result.plans.find((p) => p.tier === "pro")?.blockedReasons).toEqual([
      "You use 5 rows, this plan allows 1.",
    ]);
  });

  test("a de user gets the reason from another feature's de texts", async () => {
    const admin = { ...adminFor(7108), locale: "de" };
    await seedStock(admin.tenantId, 5);

    const result = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      admin,
    )) as PlansResult;

    expect(result.plans.find((p) => p.tier === "pro")?.blockedReasons).toEqual([
      "Du nutzt 5 Zeilen, dieser Tarif erlaubt 1.",
    ]);
  });

  test("a spec without label names its field, one reason per exceeded spec", async () => {
    const admin = adminFor(7107);
    await seedStock(admin.tenantId, 5);
    await seedStock(admin.tenantId, 3, "y");

    const result = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      admin,
    )) as PlansResult;

    expect(result.plans.find((p) => p.tier === "pro")?.blockedReasons).toEqual([
      "You use 5 rows, this plan allows 1.",
      "You use 3 capName, this plan allows 1.",
    ]);
  });

  test("a tenant holding exactly the limit still fits", async () => {
    const admin = adminFor(7102);
    await seedStock(admin.tenantId, 1);

    const result = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      admin,
    )) as PlansResult;

    expect(result.plans.every((p) => p.blockedReasons === undefined)).toBe(true);
  });

  test("another tenant's rows do not count", async () => {
    await seedStock(testTenantId(7103), 5);
    const result = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      adminFor(7104),
    )) as PlansResult;

    expect(result.plans.every((p) => p.blockedReasons === undefined)).toBe(true);
  });

  test("start-plan-checkout answers 422 for the blocked tier and opens the one that fits", async () => {
    checkoutCalls.length = 0;
    const admin = adminFor(7105);
    await seedStock(admin.tenantId, 5);

    const error = await stack.http.writeErr(
      SubscriptionFoundationHandlers.startPlanCheckout,
      { tier: "pro" },
      admin,
    );
    expect(error.httpStatus).toBe(422);
    expect(checkoutCalls).toEqual([]);

    await stack.http.writeOk(
      SubscriptionFoundationHandlers.startPlanCheckout,
      { tier: "starter" },
      admin,
    );
    expect(checkoutCalls).toEqual(["price_starter"]);
  });

  test("switch-plan answers 422 for the blocked tier", async () => {
    switchCalls.length = 0;
    const admin = adminFor(7106);
    await seedStock(admin.tenantId, 5);
    await subscribeToStarter(admin);

    const error = await stack.http.writeErr(
      SubscriptionFoundationHandlers.switchPlan,
      { tier: "pro" },
      admin,
    );
    expect(error.httpStatus).toBe(422);
    expect(switchCalls).toEqual([]);
  });

  test("switch-plan offers the portal only the tiers that fit", async () => {
    switchCalls.length = 0;
    switchAllowedPriceIds.length = 0;
    const admin = adminFor(7109);
    await seedStock(admin.tenantId, 5);
    await subscribeToStarter(admin);

    await stack.http.writeOk(SubscriptionFoundationHandlers.switchPlan, { tier: "team" }, admin);

    expect(switchCalls).toEqual(["price_team"]);
    const [allowedPriceIds] = switchAllowedPriceIds;
    expect(allowedPriceIds).toContain("price_team");
    expect(allowedPriceIds).toContain("price_starter");
    expect(allowedPriceIds).not.toContain("price_pro");
  });
});

describe("a plan change the provider already applied", () => {
  test("is kept above the limits, lists the overage live and clears once the stock shrinks", async () => {
    const admin = adminFor(7110);
    await seedStock(admin.tenantId, 5);
    await subscribeToStarter(admin);

    const before = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      admin,
    )) as PlansResult;
    expect(before.currentTier.overLimitReasons).toBeUndefined();

    await applyProviderTierChange(admin, "pro");

    const over = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      admin,
    )) as PlansResult;
    expect(over.currentTier.tier).toBe("pro");
    expect(over.currentTier.overLimitReasons).toEqual(["You use 5 rows, this plan allows 1."]);

    await deleteRowsViaEventStore(
      stack.db,
      { table: stockTable, entity: capCounterEntity, entityName: "cap-counter" },
      { tenantId: admin.tenantId },
      { tenantId: admin.tenantId },
    );

    const after = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      admin,
    )) as PlansResult;
    expect(after.currentTier.tier).toBe("pro");
    expect(after.currentTier.overLimitReasons).toBeUndefined();
  });
});

describe("a tier fit check that fails while a provider change is applied", () => {
  async function expectPlanChangeKept(tenantNumber: number, fault: "throws" | "count-fails") {
    const admin = adminFor(tenantNumber);
    await subscribeToStarter(admin);

    fitFault = fault;
    try {
      await applyProviderTierChange(admin, "pro");
    } finally {
      fitFault = "none";
    }

    const plans = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      admin,
    )) as PlansResult;
    expect(plans.currentTier.tier).toBe("pro");
  }

  test("a fit that throws leaves the event applied", async () => {
    await expectPlanChangeKept(7120, "throws");
  });

  test("a count that fails in Postgres leaves the event applied", async () => {
    await expectPlanChangeKept(7121, "count-fails");
  });
});
