// A provider that cannot set quantities is a permanent condition: the reconcile run ends green with
// applied false, so the job's retries are not spent on it.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createSystemUser, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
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

const PLAN_PRICE = "price_unsupported_pro";
const hookCalls: string[] = [];

const mockProviderFeature = defineFeature("test-mock-unsupported-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    priceToTier: { [PLAN_PRICE]: "pro" },
  };
  r.applyExtension({
    name: "subscriptionProvider",
    entity: "mock-unsupported-provider",
    ...plugin,
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createBillingFoundationFeature({
        baseUrl: "https://example.com",
        desiredQuantities: async (ctx) => {
          hookCalls.push(ctx.user.tenantId);
          return [{ priceId: "price_seat", quantity: 4 }];
        },
      }),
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

describe("reconcile-quantities with a provider that cannot set quantities", () => {
  test("answers applied false without throwing, in the handler and in the daily job", async () => {
    const admin = createTestUser({
      id: 8301,
      tenantId: testTenantId(8301),
      roles: ["TenantAdmin", "SystemAdmin"],
    });
    await stack.http.writeOk(
      TenantHandlers.create,
      { id: admin.tenantId, key: `t-${admin.tenantId}`, name: "Unsupported provider tenant" },
      admin,
    );
    const providerCheckoutId = await openSubscriptionCheckout(
      (handler, payload) => stack.http.writeOk(handler, payload, admin),
      {
        providerName: "mock-unsupported-provider",
        providerSubscriptionId: "sub_unsupported_1",
        priceId: PLAN_PRICE,
      },
    );
    await stack.http.writeOk(
      SubscriptionFoundationHandlers.processEvent,
      {
        providerEventId: "evt_unsupported_create",
        providerName: "mock-unsupported-provider",
        type: "subscription.created",
        providerCheckoutId,
        providerCustomerId: "cus_unsupported",
        providerSubscriptionId: "sub_unsupported_1",
        status: SubscriptionStatuses.active,
        tier: "pro",
        currentPeriodEndIso: "2026-06-01T00:00:00Z",
      },
      admin,
    );

    const result = await stack.dispatcher.write(
      SubscriptionFoundationHandlers.reconcileQuantities,
      { source: "daily" },
      createSystemUser(admin.tenantId),
    );
    expect(result).toMatchObject({
      isSuccess: true,
      data: { applied: false, reason: "provider_unsupported" },
    });

    await stack.jobRunner?.dispatch("billing-foundation:job:reconcile-subscription-quantities", {});
    await stack.drainJobs();
    expect(hookCalls).toHaveLength(0);
  });
});
