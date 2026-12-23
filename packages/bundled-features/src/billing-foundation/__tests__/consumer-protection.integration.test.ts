// Consent gate on checkout: real HTTP writes through setupTestStack,
// a stub provider that records what createCheckoutSession received, and the
// event stream read back from the event store.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient, withEsMaintenance } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetPiiSubjectKmsForTests,
  resetTestTables,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createTemplateResolverApi } from "../../template-resolver/api.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { templateResourcesTable } from "../../template-resolver/table.ts";
import { SYSTEM_TENANT_ID, TEXT_BLOCK_KIND } from "../../template-resolver/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import { consentTextVersion } from "../consumer-protection/consent-text.ts";
import { CHECKOUT_CONSENT_RECORDED_EVENT_QN, CHECKOUT_OPENED_EVENT_QN } from "../events.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import type {
  BillingPlanCatalog,
  ConsumerProtectionOptions,
  SubscriptionProviderPlugin,
} from "../types.ts";
import { SubscriptionFoundationHandlers, SubscriptionStatuses } from "../web/constants.ts";
import { priceRow } from "./ledgered-subscription.ts";

const TERMS_SLUG = "billing-terms";
const TERMS_CONTENT_DE = "Allgemeine Geschäftsbedingungen, Fassung 1";

const consumerProtection: ConsumerProtectionOptions = {
  termsTextBlock: TERMS_SLUG,
  vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
  operatorEmail: "billing@example.com",
  oneOffItemLabel: async (_ctx, priceId) => {
    if (priceId === "price_badlabel") {
      return { labelKey: "shop:pack.credits", params: { count: 1, name: "x".repeat(101) } };
    }
    return priceId === "price_topup"
      ? { labelKey: "shop:pack.credits", params: { count: 500, name: "Pack" } }
      : undefined;
  },
  legalLinks: {
    terms: "/legal/terms",
    withdrawal: "/legal/withdrawal",
    privacy: "https://example.com/privacy",
  },
};

const catalog: BillingPlanCatalog = {
  plans: ["starter", "pro"],
  tierLabelKey: (tier) => `plan.${tier}.label`,
  benefits: () => [],
  resolveCurrentTier: async () => "free",
  viewRoles: ["TenantAdmin", "SystemAdmin"],
  successPath: "/billing/success",
  cancelPath: "/billing/cancel",
  providerName: "mock-consent-provider",
};

type CheckoutCall = {
  priceId: string;
  mode?: string;
  locale?: string;
  submitMessage?: string;
};
const checkoutCalls: CheckoutCall[] = [];
let providerThrows = false;
let billingEnabled = true;

const mockProviderFeature = defineFeature("test-mock-consent-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    priceToTier: { price_starter: "starter", price_pro: "pro" },
    oneOffPriceIds: ["price_topup", "price_unlisted", "price_badlabel"],
    isBillingEnabled: async () => billingEnabled,
    retrievePrices: async (_ctx, priceIds) =>
      [
        priceRow("price_starter", 900, "month"),
        priceRow("price_pro", 1900, "month"),
        priceRow("price_topup", 500, null),
        priceRow("price_badlabel", 500, null),
      ].filter((p) => priceIds.includes(p.priceId)),
    createCheckoutSession: async (_ctx, options) => {
      if (providerThrows) throw new Error("provider down");
      checkoutCalls.push({
        priceId: options.priceId,
        ...(options.mode && { mode: options.mode }),
        ...(options.locale && { locale: options.locale }),
        ...(options.submitMessage && { submitMessage: options.submitMessage }),
      });
      return {
        url: `https://mock.example/checkout/${options.priceId}`,
        providerCheckoutId: `cs_${options.priceId}`,
      };
    },
  };
  r.applyExtension({ name: "subscriptionProvider", entity: "mock-consent-provider", ...plugin });
});

// A provider that can open checkouts but cannot report live prices.
const mockProviderWithoutPricesFeature = defineFeature("test-mock-consent-no-prices", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    oneOffPriceIds: ["price_topup"],
    createCheckoutSession: async (_ctx, options) => {
      checkoutCalls.push({ priceId: options.priceId });
      return {
        url: `https://mock.example/checkout/${options.priceId}`,
        providerCheckoutId: `cs_${options.priceId}`,
      };
    },
  };
  r.applyExtension({ name: "subscriptionProvider", entity: "mock-consent-no-prices", ...plugin });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      ...tenantLifecycleFeatures(),
      createUserFeature(),
      createTemplateResolverFeature(),
      createDeliveryFeature(),
      createBillingFoundationFeature({
        baseUrl: "https://app.example.com",
        catalog,
        consumerProtection,
      }),
      mockProviderFeature,
      mockProviderWithoutPricesFeature,
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      templateResolver: createTemplateResolverApi(deps.db, deps.registry),
    }),
  });
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(async () => {
  checkoutCalls.length = 0;
  providerThrows = false;
  billingEnabled = true;
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events, read_subscriptions, read_payments CASCADE`),
  );
  await resetTestTables(stack.db, [templateResourcesTable]);
  await seedTerms("de", TERMS_CONTENT_DE);
});

async function seedTerms(locale: string, content: string): Promise<void> {
  await seedRowViaEventStore(stack.db, templateResourcesTable, {
    tenantId: SYSTEM_TENANT_ID,
    slug: TERMS_SLUG,
    kind: TEXT_BLOCK_KIND,
    locale,
    scope: "system",
    status: "active",
    content,
    contentFormat: "markdown",
    variableSchema: JSON.stringify({}),
    linkedResources: JSON.stringify({}),
    parentTemplateId: null,
  });
}

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

function consentFor(locale: string, version = consentTextVersion("de")) {
  return {
    earlyPerformanceRequested: true,
    withdrawalLossAcknowledged: true,
    consentTextVersion: version,
    locale,
  };
}

async function ledgerConsentId(aggregateId: string, tenantId: string): Promise<unknown> {
  const events = await loadAggregate(stack.db, aggregateId, tenantId as never, {
    includeArchived: true,
  });
  const entries = events.filter((e) => e.type === CHECKOUT_OPENED_EVENT_QN);
  expect(entries).toHaveLength(1);
  return propertyOf(entries[0]?.payload, "consentId");
}

async function consentEvents(aggregateId: string, tenantId: string) {
  const events = await loadAggregate(stack.db, aggregateId, tenantId as never, {
    includeArchived: true,
  });
  return events.filter((e) => e.type === CHECKOUT_CONSENT_RECORDED_EVENT_QN);
}

const PAYMENT_BODY = {
  providerName: "mock-consent-provider",
  priceId: "price_topup",
  successUrl: "https://app.example.com/billing/success",
  cancelUrl: "https://app.example.com/billing/cancel",
  mode: "payment",
} as const;

type Admin = ReturnType<typeof adminFor>;

function startPlan(admin: Admin, consent: ReturnType<typeof consentFor>) {
  return stack.http.writeOk(
    SubscriptionFoundationHandlers.startPlanCheckout,
    { tier: "pro", consent },
    admin,
  );
}

function startPlanError(admin: Admin, consent?: ReturnType<typeof consentFor>) {
  return stack.http.writeErr(
    SubscriptionFoundationHandlers.startPlanCheckout,
    { tier: "pro", ...(consent !== undefined && { consent }) },
    admin,
  );
}

function checkoutError(admin: Admin, body: Record<string, unknown>) {
  return stack.http.writeErr(SubscriptionFoundationHandlers.createCheckoutSession, body, admin);
}

function subscriptionConsents(admin: Admin) {
  return consentEvents(subscriptionAggregateId(admin.tenantId), admin.tenantId);
}

function paymentConsents(admin: Admin) {
  return consentEvents(paymentAggregateId(admin.tenantId), admin.tenantId);
}

function englishPayment(overrides: Record<string, unknown> = {}) {
  return { ...PAYMENT_BODY, consent: consentFor("en", consentTextVersion("en")), ...overrides };
}

describe("consumerProtection on — start-plan-checkout", () => {
  test("rejects a missing consent and a consent with an unchecked box, opens no checkout", async () => {
    const admin = adminFor(8101);
    const missing = await startPlanError(admin);
    const unchecked = await startPlanError(admin, {
      ...consentFor("de"),
      withdrawalLossAcknowledged: false,
    });
    for (const error of [missing, unchecked]) {
      expect(error.httpStatus).toBe(422);
      expect(JSON.stringify(error)).toContain("consent_required");
    }
    expect(checkoutCalls).toHaveLength(0);
    expect(await subscriptionConsents(admin)).toEqual([]);
  });

  test("records exactly one consent on the subscription stream and ties the same consentId to the checkout ledger entry", async () => {
    const admin = adminFor(8102);
    const version = consentTextVersion("de");
    await startPlan(admin, consentFor("de-AT", version));

    expect(checkoutCalls).toHaveLength(1);
    expect(checkoutCalls[0]?.locale).toBe("de");
    expect(checkoutCalls[0]?.submitMessage).toContain("Abonnement");

    const events = await subscriptionConsents(admin);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({
      consentId: await ledgerConsentId(subscriptionAggregateId(admin.tenantId), admin.tenantId),
      mode: "subscription",
      tier: "pro",
      priceId: "price_pro",
      providerName: "mock-consent-provider",
      unitAmount: 1900,
      currency: "eur",
      interval: "month",
      intervalCount: 1,
      consentTextVersion: version,
      termsHash: createHash("sha256").update(TERMS_CONTENT_DE).digest("hex"),
      termsTemplateVersion: 1,
      locale: "de",
      actorUserId: String(admin.id),
    });
  });

  test("rejects an outdated consent text version without recording or opening a checkout", async () => {
    const admin = adminFor(8103);
    const error = await startPlanError(admin, consentFor("de", "0000000000000000"));
    expect(error.httpStatus).toBe(422);
    expect(JSON.stringify(error)).toContain("consent_text_outdated");
    expect(checkoutCalls).toHaveLength(0);
    expect(await subscriptionConsents(admin)).toEqual([]);
  });

  test("rejects with terms_unavailable when the terms block does not exist", async () => {
    await asRawClient(stack.db).unsafe(`DELETE FROM "${templateResourcesTable.tableName}"`);
    const admin = adminFor(8104);
    const error = await startPlanError(admin, consentFor("de"));
    expect(error.httpStatus).toBe(422);
    expect(JSON.stringify(error)).toContain("terms_unavailable");
    expect(checkoutCalls).toHaveLength(0);
    expect(await subscriptionConsents(admin)).toEqual([]);
  });

  test("records nothing when the provider fails", async () => {
    providerThrows = true;
    const admin = adminFor(8105);
    const error = await startPlanError(admin, consentFor("de"));
    expect(error.httpStatus).toBe(500);
    expect(await subscriptionConsents(admin)).toEqual([]);
  });
});

describe("consumerProtection on — create-checkout-session", () => {
  test("payment mode records the consent on the payment stream with the payment submit message", async () => {
    const admin = adminFor(8106);
    await stack.http.writeOk(
      SubscriptionFoundationHandlers.createCheckoutSession,
      englishPayment(),
      admin,
    );

    expect(checkoutCalls).toHaveLength(1);
    expect(checkoutCalls[0]?.submitMessage).toContain("one-off");
    const events = await paymentConsents(admin);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      consentId: await ledgerConsentId(paymentAggregateId(admin.tenantId), admin.tenantId),
      mode: "payment",
      tier: null,
      priceId: "price_topup",
      unitAmount: 500,
      interval: null,
      locale: "en",
    });
    expect(await subscriptionConsents(admin)).toEqual([]);
  });

  test("requires the consent in payment mode", async () => {
    const error = await checkoutError(adminFor(8107), PAYMENT_BODY);
    expect(error.httpStatus).toBe(422);
    expect(JSON.stringify(error)).toContain("consent_required");
    expect(checkoutCalls).toHaveLength(0);
  });
});

describe("consumerProtection on — create-checkout-session gate order", () => {
  const SUBSCRIPTION_BODY = {
    providerName: "mock-consent-provider",
    priceId: "price_pro",
    successUrl: "https://app.example.com/billing/success",
    cancelUrl: "https://app.example.com/billing/cancel",
  } as const;

  test("a disabled provider fails as feature-disabled before the consent is looked at", async () => {
    billingEnabled = false;
    const error = await checkoutError(adminFor(8110), SUBSCRIPTION_BODY);
    expect(JSON.stringify(error)).not.toContain("consent_required");
    expect(JSON.stringify(error)).toContain("feature_disabled");
    expect(checkoutCalls).toHaveLength(0);
  });

  test("an existing subscription fails as conflict before the consent is looked at", async () => {
    const admin = adminFor(8111);
    await startPlan(admin, consentFor("de"));
    await stack.http.writeOk(
      SubscriptionFoundationHandlers.processEvent,
      {
        providerEventId: "evt_existing_8111",
        providerName: "mock-consent-provider",
        type: "subscription.created",
        providerCheckoutId: "cs_price_pro",
        providerCustomerId: "cus_existing",
        providerSubscriptionId: "sub_existing",
        status: SubscriptionStatuses.active,
        tier: "pro",
        currentPeriodEndIso: "2999-01-01T00:00:00Z",
      },
      admin,
    );
    checkoutCalls.length = 0;
    const error = await checkoutError(admin, SUBSCRIPTION_BODY);
    expect(error.httpStatus).toBe(409);
    expect(JSON.stringify(error)).not.toContain("consent_required");
  });

  test("an unknown priceId fails as unknown_price before the consent is looked at", async () => {
    const body = { ...SUBSCRIPTION_BODY, priceId: "price_nope" };
    const error = await checkoutError(adminFor(8112), body);
    expect(JSON.stringify(error)).toContain("unknown_price");
    expect(JSON.stringify(error)).not.toContain("consent_required");
  });

  test("a price the provider cannot resolve fails as price_unavailable before the provider is called", async () => {
    const admin = adminFor(8113);
    const error = await checkoutError(admin, englishPayment({ priceId: "price_unlisted" }));
    expect(error.httpStatus).toBe(422);
    expect(JSON.stringify(error)).toContain("price_unavailable");
    expect(checkoutCalls).toHaveLength(0);
    expect(await paymentConsents(admin)).toEqual([]);
  });

  test.each([
    ["an invalid oneOffItemLabel", 8115, { priceId: "price_badlabel" }],
    ["a provider without retrievePrices", 8116, { providerName: "mock-consent-no-prices" }],
  ])("%s fails as a configuration error before the provider is called", async (_, id, body) => {
    const admin = adminFor(id);
    const error = await checkoutError(admin, englishPayment(body));
    expect(error.httpStatus).toBe(500);
    expect(checkoutCalls).toHaveLength(0);
    expect(await paymentConsents(admin)).toEqual([]);
  });

  test("oneOffItemLabel is stored on the consent event; a client orderItem is rejected", async () => {
    const admin = adminFor(8114);
    await stack.http.writeOk(
      SubscriptionFoundationHandlers.createCheckoutSession,
      englishPayment(),
      admin,
    );
    const events = await paymentConsents(admin);
    expect(events[0]?.payload).toMatchObject({
      itemLabelKey: "shop:pack.credits",
      itemLabelParams: { count: 500, name: "Pack" },
    });

    const rejected = await checkoutError(admin, englishPayment({ orderItem: { labelKey: "x" } }));
    expect(rejected.httpStatus).toBe(400);
  });
});

describe("consumerProtection on — billing-plans query", () => {
  test("exposes the consent texts with their versions and the legal links", async () => {
    const result = (await stack.http.queryOk(
      "billing-foundation:query:billing-plans",
      {},
      adminFor(8108),
    )) as {
      consumerProtection: {
        consentTexts: Record<string, { consentTextVersion: string }>;
        legalLinks: unknown;
      };
    };
    for (const locale of ["de", "en"] as const) {
      expect(result.consumerProtection.consentTexts[locale]?.consentTextVersion).toBe(
        consentTextVersion(locale),
      );
    }
    expect(result.consumerProtection.legalLinks).toEqual({
      de: consumerProtection.legalLinks,
      en: consumerProtection.legalLinks,
    });
  });
});
