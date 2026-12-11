// Drives the real tenant-lifecycle destruction sweep: a direct hook call with a hand-built
// TenantDb hides the escapeHatch grant the "app-data" stage actually resolves.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { asRawClient, selectMany, withEsMaintenance } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { isStreamArchived, loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetPiiSubjectKmsForTests,
  resetTestTables,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  ComplianceProfileHandlers,
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
  tenantComplianceProfileTable,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferenceEntity } from "../../delivery/tables.ts";
import { createTemplateResolverApi } from "../../template-resolver/api.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { templateResourceEntity, templateResourcesTable } from "../../template-resolver/table.ts";
import { SYSTEM_TENANT_ID, TEXT_BLOCK_KIND } from "../../template-resolver/web/constants.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipEntity } from "../../tenant/index.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import { consentTextVersion } from "../consumer-protection/consent-text.ts";
import { CHECKOUT_CONSENT_RECORDED_EVENT_QN } from "../events.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import { paymentsProjectionTable, subscriptionsProjectionTable } from "../projection.ts";
import { SubscriptionEventTypes, SubscriptionFoundationHandlers } from "../web/constants.ts";
import { ledgerWriteAs, openSubscriptionCheckout } from "./ledgered-subscription.ts";

const DESTROY_PROVIDER = "mock-destroy-provider";

const mockProviderFeature = defineFeature("test-mock-destroy-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.applyExtension({
    name: "subscriptionProvider",
    entity: DESTROY_PROVIDER,
    verifyAndParseWebhook: async () => null,
    oneOffPriceIds: ["price_topup"],
    priceToTier: { price_pro: "pro" },
    retrievePrices: async () => [
      {
        priceId: "price_topup",
        unitAmount: 500,
        currency: "eur",
        interval: null,
        intervalCount: null,
        active: true,
        metadata: {},
      },
    ],
    createCheckoutSession: async () => ({
      url: "https://mock.example/checkout",
      providerCheckoutId: "cs_destroy",
    }),
  });
});

let stack: TestStack;
let db: DbConnection;

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

const tenantA = adminFor(9001);
const tenantB = adminFor(9002);

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createTemplateResolverFeature(),
      createDeliveryFeature(),
      createBillingFoundationFeature({
        baseUrl: "https://app.example.com",
        consumerProtection: {
          termsTextBlock: "billing-terms",
          vatNote: { de: "inkl. USt.", en: "incl. VAT" },
          operatorEmail: "billing@example.com",
          legalLinks: { terms: "/terms", withdrawal: "/withdrawal", privacy: "/privacy" },
        },
      }),
      mockProviderFeature,
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      templateResolver: createTemplateResolverApi(deps.db, deps.registry),
    }),
  });
  db = stack.db;
  await unsafeCreateEntityTable(db, tenantEntity);
  await unsafeCreateEntityTable(db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(db, tenantMembershipEntity);
  await unsafeCreateEntityTable(db, templateResourceEntity);
  await unsafeCreateEntityTable(db, notificationPreferenceEntity);
  await seedRowViaEventStore(db, templateResourcesTable, {
    tenantId: SYSTEM_TENANT_ID,
    slug: "billing-terms",
    kind: TEXT_BLOCK_KIND,
    locale: "de",
    scope: "system",
    status: "active",
    content: "Terms",
    contentFormat: "markdown",
    variableSchema: JSON.stringify({}),
    linkedResources: JSON.stringify({}),
    parentTemplateId: null,
  });
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(async () => {
  stack.events.reset();
  await resetTestTables(db, [tenantTable, tenantComplianceProfileTable]);
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, read_subscriptions, read_payments RESTART IDENTITY CASCADE`,
    ),
  );
});

async function seedTenant(user: typeof tenantA, profileKey = "eu-dsgvo"): Promise<void> {
  await stack.http.writeOk(
    TenantHandlers.create,
    { id: user.tenantId, key: `t-${user.tenantId}`, name: "Tenant" },
    TestUsers.systemAdmin,
  );
  await stack.http.writeOk(ComplianceProfileHandlers.setProfile, { profileKey }, user);
}

async function seedSubscription(user: typeof tenantA, eventIdSuffix: string): Promise<void> {
  const providerCheckoutId = await openSubscriptionCheckout(ledgerWriteAs(stack, user.tenantId), {
    providerName: DESTROY_PROVIDER,
    providerSubscriptionId: `sub_${eventIdSuffix}`,
    priceId: "price_pro",
  });
  await stack.http.writeOk(
    SubscriptionFoundationHandlers.processEvent,
    {
      providerEventId: `evt_${eventIdSuffix}`,
      providerName: DESTROY_PROVIDER,
      providerCheckoutId,
      type: SubscriptionEventTypes.created,
      status: "active",
      tier: "pro",
      providerCustomerId: `cus_${eventIdSuffix}`,
      providerSubscriptionId: `sub_${eventIdSuffix}`,
      currentPeriodEndIso: "2030-01-01T00:00:00Z",
    },
    user,
  );
}

async function seedPayment(user: typeof tenantA, eventIdSuffix: string): Promise<void> {
  const providerCheckoutId = await openSubscriptionCheckout(ledgerWriteAs(stack, user.tenantId), {
    providerName: DESTROY_PROVIDER,
    providerSubscriptionId: `pay_${eventIdSuffix}`,
    priceId: "price_one_off",
    mode: "payment",
  });
  await stack.http.writeOk(
    SubscriptionFoundationHandlers.processPaymentEvent,
    {
      providerEventId: `evt_pay_${eventIdSuffix}`,
      providerName: DESTROY_PROVIDER,
      providerCheckoutId,
      providerCustomerId: `cus_pay_${eventIdSuffix}`,
      priceId: "price_one_off",
    },
    user,
  );
}

describe("billing-foundation :: tenant destroy", () => {
  test("deletes the subscription row for the destroyed tenant, archives its stream, leaves another tenant's row untouched", async () => {
    await seedTenant(tenantA);
    await seedTenant(tenantB);

    await seedSubscription(tenantA, "a");
    await seedSubscription(tenantB, "b");
    await seedPayment(tenantA, "a");
    await seedPayment(tenantB, "b");

    await seedDestroyingTenant(stack, tenantA.tenantId);

    const finalStatus = await driveDestructionToCompletion(stack, db, tenantA.tenantId);
    expect(finalStatus).toBe("destroyed");

    const rowsA = await selectMany(db, subscriptionsProjectionTable, {
      id: subscriptionAggregateId(tenantA.tenantId),
    });
    expect(rowsA).toHaveLength(0);

    const rowsB = await selectMany(db, subscriptionsProjectionTable, {
      id: subscriptionAggregateId(tenantB.tenantId),
    });
    expect(rowsB).toHaveLength(1);

    expect(
      await isStreamArchived(db, tenantA.tenantId, subscriptionAggregateId(tenantA.tenantId)),
    ).toBe(true);

    expect(
      await selectMany(db, paymentsProjectionTable, { tenantId: tenantA.tenantId }),
    ).toHaveLength(0);
    expect(
      await selectMany(db, paymentsProjectionTable, { tenantId: tenantB.tenantId }),
    ).toHaveLength(1);
    expect(await isStreamArchived(db, tenantA.tenantId, paymentAggregateId(tenantA.tenantId))).toBe(
      true,
    );
  });

  test("HGB profile: redacts PII fields but keeps the row and archives its stream", async () => {
    const tenantHgb = adminFor(9003);
    await seedTenant(tenantHgb, "de-hr-dsgvo-hgb");

    await seedSubscription(tenantHgb, "c");
    await seedPayment(tenantHgb, "c");

    await seedDestroyingTenant(stack, tenantHgb.tenantId);

    const finalStatus = await driveDestructionToCompletion(stack, db, tenantHgb.tenantId);
    expect(finalStatus).toBe("destroyed");

    const rowsA = await selectMany(db, subscriptionsProjectionTable, {
      id: subscriptionAggregateId(tenantHgb.tenantId),
    });
    expect(rowsA).toHaveLength(1);
    expect(rowsA[0]?.["providerCustomerId"]).toBe("[erased]");
    expect(rowsA[0]?.["providerSubscriptionId"]).toBe("[erased]");

    expect(
      await isStreamArchived(db, tenantHgb.tenantId, subscriptionAggregateId(tenantHgb.tenantId)),
    ).toBe(true);

    const paymentRows = await selectMany(db, paymentsProjectionTable, {
      tenantId: tenantHgb.tenantId,
    });
    expect(paymentRows).toHaveLength(1);
    expect(paymentRows[0]?.["providerCustomerId"]).toBe("[erased]");
    expect(
      await isStreamArchived(db, tenantHgb.tenantId, paymentAggregateId(tenantHgb.tenantId)),
    ).toBe(true);
  });

  test("archives a recorded checkout consent together with its stream and keeps it readable", async () => {
    const tenant = adminFor(9004);
    await seedTenant(tenant);
    const consent = {
      earlyPerformanceRequested: true,
      withdrawalLossAcknowledged: true,
      consentTextVersion: consentTextVersion("de"),
      locale: "de",
    };
    await stack.http.writeOk(
      SubscriptionFoundationHandlers.createCheckoutSession,
      {
        providerName: "mock-destroy-provider",
        priceId: "price_topup",
        successUrl: "https://app.example.com/ok",
        cancelUrl: "https://app.example.com/cancel",
        mode: "payment",
        consent,
      },
      tenant,
    );
    const paymentStream = paymentAggregateId(tenant.tenantId);
    const before = await loadAggregate(db, paymentStream, tenant.tenantId);
    expect(before.filter((e) => e.type === CHECKOUT_CONSENT_RECORDED_EVENT_QN)).toHaveLength(1);

    await seedDestroyingTenant(stack, tenant.tenantId);
    expect(await driveDestructionToCompletion(stack, db, tenant.tenantId)).toBe("destroyed");

    expect(await isStreamArchived(db, tenant.tenantId, paymentStream)).toBe(true);
    expect(await loadAggregate(db, paymentStream, tenant.tenantId)).toHaveLength(0);
    const archived = await loadAggregate(db, paymentStream, tenant.tenantId, {
      includeArchived: true,
    });
    expect(archived.filter((e) => e.type === CHECKOUT_CONSENT_RECORDED_EVENT_QN)).toHaveLength(1);
  });
});
