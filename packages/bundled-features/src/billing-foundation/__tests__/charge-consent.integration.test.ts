// requireChargeConsent: consent for a charge that is not a checkout (an app write handler raising
// a quantity on a running subscription). Real HTTP through setupTestStack; the mail is captured by
// the in-memory email transport after the job cascade drained.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asRawClient, withEsMaintenance } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables, seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferenceEntity } from "../../delivery/tables.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverApi } from "../../template-resolver/api.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { templateResourceEntity, templateResourcesTable } from "../../template-resolver/table.ts";
import { SYSTEM_TENANT_ID, TEXT_BLOCK_KIND } from "../../template-resolver/web/constants.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { subscriptionAggregateId } from "../aggregate-id.ts";
import { consentPayloadSchema, requireChargeConsent } from "../consumer-protection/consent-gate.ts";
import { CONSENT_TEXTS, consentTextVersion } from "../consumer-protection/consent-text.ts";
import {
  CHECKOUT_CONSENT_RECORDED_EVENT_QN,
  CONTRACT_CONFIRMATION_ISSUED_EVENT_QN,
} from "../events.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import type { ConsumerProtectionOptions, SubscriptionProviderPlugin } from "../types.ts";

const TERMS_SLUG = "billing-terms";
const TERMS_EN = "General terms and conditions, version 1";
const BUYER_EMAIL = "charge-buyer@example.com";
const ADD_SEAT = "test-charge-app:write:add-seat";
const ADD_UNKNOWN_PRICE = "test-charge-app:write:add-unknown-price";
const ADD_SEAT_PROVIDER_FAILS = "test-charge-app:write:add-seat-provider-fails";

const consumerProtection: ConsumerProtectionOptions = {
  termsTextBlock: TERMS_SLUG,
  vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
  operatorEmail: "billing@example.com",
  legalLinks: {
    terms: "/legal/terms",
    withdrawal: "/legal/withdrawal",
    privacy: "https://example.com/privacy",
  },
};

const emailTransport = createInMemoryTransport();
const configResolver = createConfigResolver();

const PROVIDER = "mock-charge-provider";

const providerFeature = defineFeature("test-mock-charge-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    retrievePrices: async (_ctx, priceIds) =>
      [
        {
          priceId: SEAT_PRICE,
          unitAmount: 500,
          currency: "eur",
          interval: "month" as const,
          intervalCount: 1,
          active: true,
          metadata: {},
        },
      ].filter((p) => priceIds.includes(p.priceId)),
  };
  r.applyExtension({ name: "subscriptionProvider", entity: PROVIDER, ...plugin });
});

const SEAT_PRICE = "price_seat";

function addSeatHandler(name: string, priceId: string, afterConsent?: () => Promise<void>) {
  return defineWriteHandler({
    name,
    schema: z.object({ consent: consentPayloadSchema.optional() }).strict(),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      const { consentId } = await requireChargeConsent(ctx, event.payload.consent, {
        tier: null,
        priceId,
        providerName: PROVIDER,
        orderItem: { labelKey: "test-charge-app:seat.label" },
      });
      await afterConsent?.();
      return { isSuccess: true as const, data: { consentId } };
    },
  });
}

const chargeApp = defineFeature("test-charge-app", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.writeHandler(addSeatHandler("add-seat", SEAT_PRICE));
  r.writeHandler(addSeatHandler("add-unknown-price", "price_unknown"));
  r.writeHandler(
    addSeatHandler("add-seat-provider-fails", SEAT_PRICE, async () => {
      throw new Error("provider call failed");
    }),
  );
  r.translations({ keys: { "seat.label": { en: "Additional app" } } });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createBillingFoundationFeature({ baseUrl: "https://app.example.com", consumerProtection }),
      providerFeature,
      chargeApp,
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      templateResolver: createTemplateResolverApi(deps.db, deps.registry),
      configResolver: configResolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, configResolver),
    }),
    jobs: { consumerLane: "worker", queueNamePrefix: testRunQueueNamePrefix("charge-consent") },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(stack.db, templateResourceEntity);
  await unsafeCreateEntityTable(stack.db, notificationPreferenceEntity);
  await unsafePushTables(stack.db, { configValuesTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  emailTransport.sent.length = 0;
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events, read_subscriptions CASCADE`),
  );
  await resetTestTables(stack.db, [userTable, templateResourcesTable]);
  await seedRowViaEventStore(stack.db, templateResourcesTable, {
    tenantId: SYSTEM_TENANT_ID,
    slug: TERMS_SLUG,
    kind: TEXT_BLOCK_KIND,
    locale: "en",
    scope: "system",
    status: "active",
    content: TERMS_EN,
    contentFormat: "markdown",
    variableSchema: JSON.stringify({}),
    linkedResources: JSON.stringify({}),
    parentTemplateId: null,
  });
  await seedNotificationTemplates(stack.db, stack.registry);
});

async function createBuyer(tenantNumber: number) {
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email: BUYER_EMAIL, passwordHash: "not-a-real-hash", displayName: "Buyer" },
    TestUsers.systemAdmin,
  );
  return createTestUser({
    id: created.id,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin"],
  });
}

async function consentEventsOf(tenantId: TenantId) {
  const events = await loadAggregate(stack.db, subscriptionAggregateId(tenantId), tenantId, {
    includeArchived: true,
  });
  return {
    consents: events.filter((e) => e.type === CHECKOUT_CONSENT_RECORDED_EVENT_QN),
    issued: events.filter((e) => e.type === CONTRACT_CONFIRMATION_ISSUED_EVENT_QN),
  };
}

const validConsent = {
  earlyPerformanceRequested: true,
  withdrawalLossAcknowledged: true,
  consentTextVersion: consentTextVersion("en"),
  locale: "en",
};

describe("requireChargeConsent", () => {
  test("without consent or with an unchecked box the handler answers 422 consent_required and records nothing", async () => {
    const buyer = await createBuyer(8301);
    const missing = await stack.http.writeErr(ADD_SEAT, {}, buyer);
    const unchecked = await stack.http.writeErr(
      ADD_SEAT,
      { consent: { ...validConsent, withdrawalLossAcknowledged: false } },
      buyer,
    );
    expect(missing.httpStatus).toBe(422);
    expect(JSON.stringify(missing)).toContain("consent_required");
    expect(unchecked.httpStatus).toBe(422);
    expect(JSON.stringify(unchecked)).toContain("consent_required");
    expect((await consentEventsOf(buyer.tenantId)).consents).toEqual([]);
  });

  test("an unknown priceId answers 422 before anything is recorded", async () => {
    const buyer = await createBuyer(8304);
    const error = await stack.http.writeErr(ADD_UNKNOWN_PRICE, { consent: validConsent }, buyer);
    expect(error.httpStatus).toBe(422);
    expect(JSON.stringify(error)).toContain("price_unavailable");
    expect((await consentEventsOf(buyer.tenantId)).consents).toEqual([]);
  });

  test("the record-charge-consent handler is not reachable over HTTP", async () => {
    const buyer = await createBuyer(8305);
    const error = await stack.http.writeErr(
      "billing-foundation:write:record-charge-consent",
      {
        consent: validConsent,
        tier: null,
        priceId: "price_seat",
        providerName: PROVIDER,
      },
      buyer,
    );
    expect(error.httpStatus).toBe(404);
    expect((await consentEventsOf(buyer.tenantId)).consents).toEqual([]);
  });

  test("a failing provider call after the consent rolls the consent back: no event, no mail", async () => {
    const buyer = await createBuyer(8306);
    const error = await stack.http.writeErr(
      ADD_SEAT_PROVIDER_FAILS,
      { consent: validConsent },
      buyer,
    );
    await stack.drainJobs();

    expect(error.httpStatus).toBe(500);
    const { consents, issued } = await consentEventsOf(buyer.tenantId);
    expect(consents).toEqual([]);
    expect(issued).toEqual([]);
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("without an active terms text block the charge answers 422 terms_unavailable and records nothing", async () => {
    const buyer = await createBuyer(8307);
    await resetTestTables(stack.db, [templateResourcesTable]);
    const error = await stack.http.writeErr(ADD_SEAT, { consent: validConsent }, buyer);
    await stack.drainJobs();

    expect(error.httpStatus).toBe(422);
    expect(JSON.stringify(error)).toContain("terms_unavailable");
    expect((await consentEventsOf(buyer.tenantId)).consents).toEqual([]);
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("an outdated consent text version answers 422 consent_text_outdated", async () => {
    const buyer = await createBuyer(8302);
    const error = await stack.http.writeErr(
      ADD_SEAT,
      { consent: { ...validConsent, consentTextVersion: "stale" } },
      buyer,
    );
    expect(error.httpStatus).toBe(422);
    expect(JSON.stringify(error)).toContain("consent_text_outdated");
  });

  test("with consent the CHECKOUT_CONSENT_RECORDED event is written and one confirmation mail follows", async () => {
    const buyer = await createBuyer(8303);
    const result = await stack.http.writeOk<{ consentId: string }>(
      ADD_SEAT,
      { consent: validConsent },
      buyer,
    );
    await stack.drainJobs();

    const { consents, issued } = await consentEventsOf(buyer.tenantId);
    expect(consents).toHaveLength(1);
    expect(consents[0]?.payload).toMatchObject({
      consentId: result.consentId,
      mode: "subscription",
      priceId: "price_seat",
      unitAmount: 500,
      currency: "eur",
      interval: "month",
      itemLabelKey: "test-charge-app:seat.label",
      isChargeOnRunningContract: true,
      actorUserId: buyer.id,
    });
    expect(issued).toHaveLength(1);
    expect(emailTransport.sent).toHaveLength(1);
    expect(emailTransport.sent[0]?.to).toBe(BUYER_EMAIL);
    expect(emailTransport.sent[0]?.html ?? "").toContain(CONSENT_TEXTS.en.earlyPerformance);
  });
});
