import { describe, expect, test } from "bun:test";
import type { BillingPlansResult } from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { createStubSubscriptionProvider } from "@cosmicdrift/kumiko-bundled-features/billing-foundation/testing";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import {
  createTemplateResolverApi,
  createTemplateResolverFeature,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import {
  createTierEngineFeature,
  TierEngineHandlers,
} from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { billingFeature, billingRoutes } from "../feature";

const paddle = createStubSubscriptionProvider({
  providerName: "paddle",
  plans: [{ tier: "pro", priceId: "price_pro", unitAmount: 1900 }],
});
const configResolver = createConfigResolver();

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createTenantFeature(),
    createUserFeature(),
    createComplianceProfilesFeature(),
    createTenantLifecycleFeature(),
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport: createInMemoryTransport(),
      resolveEmail: async () => "unused@test.local",
    }),
    createTierEngineFeature({ defaultTier: "free" }),
    billingFeature,
    paddle.feature,
  ],
  extraContext: (deps) => ({
    ...createDeliveryTestContext(deps),
    templateResolver: createTemplateResolverApi(deps.db, deps.registry),
    configResolver,
    configAccessorFactory: createConfigAccessorFactory(deps.registry, configResolver),
  }),
  extraRoutes: billingRoutes,
  anonymousAccess: { defaultTenantId: testTenantId(1) },
  jobs: { consumerLane: "worker", queueNamePrefix: testRunQueueNamePrefix("billing-recipe") },
}));

describe("billing with consumer protection", () => {
  test("the plans query shows the provider's checkout note", async () => {
    const admin = createTestUser({ roles: ["TenantAdmin"] });
    const result = await stack.http.queryOk<BillingPlansResult>(
      "billing-foundation:query:billing-plans",
      {},
      admin,
    );
    expect(result.providers?.[0]?.note).toEqual({
      de: "Vertragspartner ist Paddle.",
      en: "Your contract partner is Paddle.",
    });
  });

  test("the plans query shows the stored tier as the current one", async () => {
    const admin = createTestUser({ roles: ["TenantAdmin"] });
    const currentTier = async () =>
      (
        await stack.http.queryOk<BillingPlansResult>(
          "billing-foundation:query:billing-plans",
          {},
          admin,
        )
      ).currentTier.tier;
    expect(await currentTier()).toBe("free");

    await stack.http.writeOk(
      TierEngineHandlers.setTenantTier,
      { tenantId: admin.tenantId, tier: "pro" },
      TestUsers.systemAdmin,
    );

    expect(await currentTier()).toBe("pro");
  });

  test("anyone can open the termination page", async () => {
    const response = await stack.app.request("/legal/cancel", {}, "10.0.0.1");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Terminate or withdraw from your contract");
  });
});
