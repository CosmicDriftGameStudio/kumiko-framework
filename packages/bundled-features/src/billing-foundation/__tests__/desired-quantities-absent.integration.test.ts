// Without `desiredQuantities` billing-foundation never touches quantities: no reconcile handler, no
// activation job, and the daily sync-subscriptions job only syncs status.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import type { SubscriptionProviderPlugin } from "../types.ts";
import { SubscriptionFoundationHandlers, SubscriptionStatuses } from "../web/constants.ts";
import { openSubscriptionCheckout } from "./ledgered-subscription.ts";

const PLAN_PRICE = "price_absent_pro";
const retrieveCalls: string[] = [];
const quantityCalls: string[] = [];

const mockProviderFeature = defineFeature("test-mock-absent-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    priceToTier: { [PLAN_PRICE]: "pro" },
    quantityPriceIds: ["price_absent_seat"],
    setQuantities: async (_ctx, { providerSubscriptionId }) => {
      quantityCalls.push(providerSubscriptionId);
    },
    retrieveSubscription: async (_ctx, providerSubscriptionId) => {
      retrieveCalls.push(providerSubscriptionId);
      return {
        providerCustomerId: "cus_absent",
        providerSubscriptionId,
        status: SubscriptionStatuses.active,
        tier: "pro",
        currentPeriodEnd: "2026-06-01T00:00:00Z",
        cancelAt: null,
        items: [
          { priceId: PLAN_PRICE, quantity: 1 },
          { priceId: "price_absent_seat", quantity: 7 },
        ],
      };
    },
  };
  r.applyExtension({ name: "subscriptionProvider", entity: "mock-absent-provider", ...plugin });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createBillingFoundationFeature({ baseUrl: "https://example.com" }),
      mockProviderFeature,
    ],
    jobs: { consumerLane: "worker" },
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("billing-foundation without desiredQuantities", () => {
  test("registers no reconcile handler or activation job and the daily sync never sets quantities", async () => {
    const registry = stack.registry;
    expect(registry.getJob("billing-foundation:job:set-desired-quantities")).toBeUndefined();
    expect(
      registry.getJob("billing-foundation:job:reconcile-subscription-quantities"),
    ).toBeUndefined();
    expect(
      registry.getWriteHandler(SubscriptionFoundationHandlers.reconcileQuantities),
    ).toBeUndefined();

    const admin = createTestUser({
      id: 8201,
      tenantId: testTenantId(8201),
      roles: ["TenantAdmin", "SystemAdmin"],
    });
    await stack.http.writeOk(
      TenantHandlers.create,
      { id: admin.tenantId, key: `t-${admin.tenantId}`, name: "No hook tenant" },
      admin,
    );
    const providerCheckoutId = await openSubscriptionCheckout(
      (handler, payload) => stack.http.writeOk(handler, payload, admin),
      {
        providerName: "mock-absent-provider",
        providerSubscriptionId: "sub_absent_1",
        priceId: PLAN_PRICE,
      },
    );
    await stack.http.writeOk(
      SubscriptionFoundationHandlers.processEvent,
      {
        providerEventId: "evt_absent_create",
        providerName: "mock-absent-provider",
        type: "subscription.created",
        providerCheckoutId,
        providerCustomerId: "cus_absent",
        providerSubscriptionId: "sub_absent_1",
        status: SubscriptionStatuses.active,
        tier: "pro",
        currentPeriodEndIso: "2026-06-01T00:00:00Z",
        items: [{ priceId: PLAN_PRICE, quantity: 1 }],
      },
      admin,
    );

    await stack.jobRunner?.dispatch("billing-foundation:job:sync-subscriptions", {});
    await stack.drainJobs();

    expect(retrieveCalls).toContain("sub_absent_1");
    expect(quantityCalls).toHaveLength(0);
  });
});
