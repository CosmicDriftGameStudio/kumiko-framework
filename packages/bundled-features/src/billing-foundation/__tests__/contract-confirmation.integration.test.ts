// § 312f contract confirmation: consent recorded through real HTTP,
// provider webhooks through the real signature extraRoute, the mail captured by
// the in-memory email transport after the job cascade drained.

import { beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { asRawClient, withEsMaintenance } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  expectError,
  expectSuccess,
  resetTestTables,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverApi } from "../../template-resolver/api.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { TemplateResolverHandlers } from "../../template-resolver/index.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { templateResourcesTable } from "../../template-resolver/table.ts";
import { SYSTEM_TENANT_ID, TEXT_BLOCK_KIND } from "../../template-resolver/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import { findCheckoutOpened } from "../checkout-ledger.ts";
import { CONSENT_TEXTS, consentTextVersion } from "../consumer-protection/consent-text.ts";
import {
  CHECKOUT_CONSENT_RECORDED_EVENT_QN,
  CONTRACT_CONFIRMATION_ISSUED_EVENT_QN,
} from "../events.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import type {
  BillingPlanCatalog,
  ConsumerProtectionOptions,
  PaymentEvent,
  SubscriptionEvent,
  SubscriptionProviderPlugin,
} from "../types.ts";
import {
  BillingEventKinds,
  SubscriptionEventTypes,
  SubscriptionFoundationHandlers,
  type SubscriptionStatus,
  SubscriptionStatuses,
} from "../web/constants.ts";
import { createSubscriptionWebhookRoute } from "../webhook-handler.ts";
import { priceRow } from "./ledgered-subscription.ts";

const PROVIDER = "mock-confirm-provider";
const TERMS_SLUG = "billing-terms";
const TERMS_DE = "Allgemeine Geschäftsbedingungen, Fassung 1";
const TERMS_EN = "General terms and conditions, version 1";
const BUYER_EMAIL = "buyer@example.com";

const consumerProtection: ConsumerProtectionOptions = {
  termsTextBlock: TERMS_SLUG,
  vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
  operatorEmail: "billing@example.com",
  oneOffItemLabel: async (_ctx, priceId) =>
    priceId === "price_topup"
      ? {
          labelKey: "test-mock-confirm-provider:credits.pack.label",
          params: { count: 500 },
        }
      : undefined,
  legalLinks: {
    terms: "/legal/terms",
    withdrawal: "/legal/withdrawal",
    privacy: "https://example.com/privacy",
  },
};

const catalog: BillingPlanCatalog = {
  plans: ["starter", "pro"],
  // Server-side i18n only resolves keys qualified with the registering feature.
  tierLabelKey: (tier) => `test-mock-confirm-provider:plan.${tier}.label`,
  benefits: () => [],
  resolveCurrentTier: async () => "free",
  viewRoles: ["TenantAdmin", "SystemAdmin"],
  successPath: "/billing/success",
  cancelPath: "/billing/cancel",
  providerName: PROVIDER,
};

const emailTransport = createInMemoryTransport();
const configResolver = createConfigResolver();
let lastCheckoutId: string | undefined;

const mockProviderFeature = defineFeature("test-mock-confirm-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.translations({
    keys: {
      "plan.pro.label": { en: "Pro plan" },
      "credits.pack.label": { en: "{count} credits" },
    },
  });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async (rawBody) =>
      JSON.parse(rawBody) as SubscriptionEvent | PaymentEvent | null,
    priceToTier: { price_starter: "starter", price_pro: "pro" },
    oneOffPriceIds: ["price_topup"],
    retrievePrices: async (_ctx, priceIds) =>
      [
        priceRow("price_starter", 900, "month"),
        priceRow("price_pro", 1900, "month"),
        priceRow("price_topup", 500, null),
      ].filter((p) => priceIds.includes(p.priceId)),
    createCheckoutSession: async (_ctx, options) => {
      lastCheckoutId = `cs_${options.priceId}`;
      return {
        url: `https://mock.example/checkout/${options.priceId}`,
        providerCheckoutId: lastCheckoutId,
      };
    },
    previewPlanSwitch: async () => ({
      amountDueNow: 667,
      tax: 106,
      currency: "eur",
      credit: 333,
      effectiveAt: "2026-11-01T10:00:00Z",
    }),
    applyPlanSwitch: async () => {},
  };
  r.applyExtension({ name: "subscriptionProvider", entity: PROVIDER, ...plugin });
});

// Stored events are stamped by the database; only the handler's clock can move away from them.
let billingClockOffsetHours = 0;

const stack = setupTestStackForSuite(() => ({
  features: [
    ...tenantLifecycleFeatures(),
    createUserFeature(),
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport: emailTransport,
      resolveEmail: async () => "unused@test.local",
    }),
    createBillingFoundationFeature({
      baseUrl: "https://app.example.com",
      catalog,
      consumerProtection,
      now: () => Temporal.Now.instant().add({ hours: billingClockOffsetHours }),
    }),
    mockProviderFeature,
  ],
  extraContext: (deps) => ({
    ...createDeliveryTestContext(deps),
    templateResolver: createTemplateResolverApi(deps.db, deps.registry),
    configResolver: configResolver,
    configAccessorFactory: createConfigAccessorFactory(deps.registry, configResolver),
  }),
  extraRoutes: [createSubscriptionWebhookRoute()],
  jobs: {
    consumerLane: "worker",
    queueNamePrefix: testRunQueueNamePrefix("contract-confirmation"),
  },
}));

beforeEach(async () => {
  emailTransport.sent.length = 0;
  lastCheckoutId = undefined;
  billingClockOffsetHours = 0;
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events, read_subscriptions, read_payments CASCADE`),
  );
  await resetTestTables(stack.db, [userTable, templateResourcesTable]);
  await seedTerms("de", TERMS_DE);
  await seedNotificationTemplates(stack.db, stack.registry);
  await seedTerms("en", TERMS_EN);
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

async function createBuyer(tenantNumber: number, timezone?: string) {
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    {
      email: BUYER_EMAIL,
      passwordHash: "not-a-real-hash",
      displayName: "Buyer",
      ...(timezone !== undefined && { timezone }),
    },
    TestUsers.systemAdmin,
  );
  return createTestUser({
    id: created.id,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

function consentFor(locale: "de" | "en") {
  return {
    earlyPerformanceRequested: true,
    withdrawalLossAcknowledged: true,
    consentTextVersion: consentTextVersion(locale),
    locale,
  };
}

type OpenedCheckout = { readonly consentId: string; readonly providerCheckoutId: string };

async function ledgerEntryOf(
  tenantId: string,
  mode: "subscription" | "payment",
): Promise<OpenedCheckout> {
  const providerCheckoutId = lastCheckoutId;
  if (!providerCheckoutId) throw new Error("provider did not open a checkout");
  const events = await loadAggregate(
    stack.db,
    mode === "subscription" ? subscriptionAggregateId(tenantId) : paymentAggregateId(tenantId),
    tenantId as never,
    { includeArchived: true },
  );
  const entry = findCheckoutOpened(events, { providerName: PROVIDER, providerCheckoutId, mode });
  if (!entry?.consentId) throw new Error("checkout ledger entry carries no consentId");
  return { consentId: entry.consentId, providerCheckoutId };
}

async function recordSubscriptionConsent(
  buyer: ReturnType<typeof createTestUser>,
  locale: "de" | "en",
  tier = "pro",
): Promise<OpenedCheckout> {
  await stack.http.writeOk(
    SubscriptionFoundationHandlers.startPlanCheckout,
    { tier, consent: consentFor(locale) },
    buyer,
  );
  return ledgerEntryOf(buyer.tenantId, "subscription");
}

async function openTopupCheckout(
  buyer: ReturnType<typeof createTestUser>,
): Promise<OpenedCheckout> {
  await stack.http.writeOk(
    SubscriptionFoundationHandlers.createCheckoutSession,
    {
      providerName: PROVIDER,
      priceId: "price_topup",
      successUrl: "https://app.example.com/billing/success",
      cancelUrl: "https://app.example.com/billing/cancel",
      mode: "payment",
      consent: consentFor("en"),
    },
    buyer,
  );
  return ledgerEntryOf(buyer.tenantId, "payment");
}

function subscriptionEvent(
  tenantId: string,
  overrides: {
    providerEventId: string;
    type?: SubscriptionEvent["type"];
    status?: SubscriptionStatus;
    providerCheckoutId?: string;
    tier?: string;
  },
): SubscriptionEvent {
  return {
    providerEventId: overrides.providerEventId,
    providerName: PROVIDER,
    type: overrides.type ?? SubscriptionEventTypes.created,
    tenantId,
    providerCustomerId: "cus_confirm",
    providerSubscriptionId: "sub_confirm",
    status: overrides.status ?? SubscriptionStatuses.active,
    tier: overrides.tier ?? "pro",
    currentPeriodEnd: "2026-11-02T00:00:00Z",
    ...(overrides.providerCheckoutId !== undefined && {
      providerCheckoutId: overrides.providerCheckoutId,
    }),
  };
}

async function postWebhook(body: unknown): Promise<void> {
  const res = await stack.app.request(`/api/subscription/webhook/${PROVIDER}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "stripe-signature": "test_sig" },
  });
  expect(res.status).toBe(200);
}

async function issuedEvents(aggregateId: string, tenantId: string) {
  const events = await loadAggregate(stack.db, aggregateId, tenantId as never, {
    includeArchived: true,
  });
  return events.filter((e) => e.type === CONTRACT_CONFIRMATION_ISSUED_EVENT_QN);
}

function isIssued(data: unknown): boolean {
  return typeof data === "object" && data !== null && "issued" in data && data.issued === true;
}

function isIssueReason(data: unknown, reason: string): boolean {
  return typeof data === "object" && data !== null && "reason" in data && data.reason === reason;
}

type Buyer = Awaited<ReturnType<typeof createBuyer>>;

async function activate(buyer: Buyer, providerCheckoutId: string, providerEventId = "evt_1") {
  await postWebhook(subscriptionEvent(buyer.tenantId, { providerEventId, providerCheckoutId }));
}

async function starterSubscriber(tenantNumber: number, providerEventId: string) {
  const buyer = await createBuyer(tenantNumber);
  const starter = await recordSubscriptionConsent(buyer, "de", "starter");
  await postWebhook(
    subscriptionEvent(buyer.tenantId, {
      providerEventId,
      tier: "starter",
      providerCheckoutId: starter.providerCheckoutId,
    }),
  );
  return { buyer, starter };
}

const switchPayload = () => ({ tier: "pro", consent: consentFor("de") });

function switchToPro(buyer: Buyer) {
  return stack.http.writeOk(SubscriptionFoundationHandlers.switchPlan, switchPayload(), buyer);
}

function refusedSwitch(buyer: Buyer) {
  return stack.http.writeErr(SubscriptionFoundationHandlers.switchPlan, switchPayload(), buyer);
}

function planUpdate(buyer: Buyer, providerEventId: string, tier?: string) {
  return subscriptionEvent(buyer.tenantId, {
    providerEventId,
    type: SubscriptionEventTypes.updated,
    ...(tier !== undefined && { tier }),
  });
}

function subscriptionIssued(buyer: Buyer) {
  return issuedEvents(subscriptionAggregateId(buyer.tenantId), buyer.tenantId);
}

async function issuedForOtherConsents(buyer: Buyer, consentId: string) {
  const issued = await subscriptionIssued(buyer);
  return issued.filter((e) => propertyOf(e.payload, "consentId") !== consentId);
}

async function recordedConsentPayload(aggregateId: string, tenantId: string) {
  const events = await loadAggregate(stack.db, aggregateId, tenantId as never, {
    includeArchived: true,
  });
  return events.find((e) => e.type === CHECKOUT_CONSENT_RECORDED_EVENT_QN)?.payload;
}

function issueConfirmation(buyer: Buyer, consentId: string, sourceAggregateId: string) {
  return stack.dispatcher.write(
    SubscriptionFoundationHandlers.issueContractConfirmation,
    { consentId, sourceAggregateId },
    createSystemUser(buyer.tenantId),
  );
}

function topupPayment(buyer: Buyer, providerEventId: string, providerCheckoutId: string) {
  return {
    kind: BillingEventKinds.payment,
    providerEventId,
    providerName: PROVIDER,
    tenantId: buyer.tenantId,
    providerCustomerId: "cus_confirm",
    priceId: "price_topup",
    providerCheckoutId,
  } satisfies PaymentEvent;
}

describe("contract confirmation mail on a subscription", () => {
  test("active webhook after a recorded consent sends one German mail with plan, price, VAT note, consent texts and the full terms", async () => {
    const buyer = await createBuyer(8201);
    const { consentId, providerCheckoutId } = await recordSubscriptionConsent(buyer, "de");

    await activate(buyer, providerCheckoutId);
    await stack.drainJobs();

    expect(emailTransport.sent).toHaveLength(1);
    const mail = emailTransport.sent[0];
    expect(mail?.to).toBe(BUYER_EMAIL);
    expect(mail?.subject).toBe("Vertragsbestätigung");
    const html = mail?.html ?? "";
    expect(html).toContain("Tarif: Pro plan");
    expect(html).toContain("19,00");
    expect(html).toContain("Preise inkl. USt.");
    expect(html).toContain(CONSENT_TEXTS.de.earlyPerformance);
    expect(html).toContain(CONSENT_TEXTS.de.withdrawalLoss);
    expect(html).toContain(TERMS_DE);
    expect(html).toContain("billing@example.com");

    const issued = await subscriptionIssued(buyer);
    expect(issued).toHaveLength(1);
    expect(issued[0]?.payload).toMatchObject({ consentId, locale: "de", termsTemplateVersion: 1 });
  });

  test("an in-app plan switch records its consent and the plan_changed webhook picks it up and sends the confirmation mail once", async () => {
    const { buyer, starter } = await starterSubscriber(8205, "evt_1");
    await stack.drainJobs();
    emailTransport.sent.length = 0;

    expect(await switchToPro(buyer)).toEqual({ applied: true });

    const changed = planUpdate(buyer, "evt_2");
    await postWebhook(changed);
    await postWebhook(changed);
    await stack.drainJobs();

    expect(emailTransport.sent).toHaveLength(1);
    const html = emailTransport.sent[0]?.html ?? "";
    expect(html).toContain("Tarif: Pro plan");
    expect(html).toContain(CONSENT_TEXTS.de.earlyPerformance);
    expect(await issuedForOtherConsents(buyer, starter.consentId)).toHaveLength(1);
  });

  test("an in-app plan switch keeps its consent when a same-tier update arrives before the tier change", async () => {
    const { buyer, starter } = await starterSubscriber(8225, "evt_win_1");
    await stack.drainJobs();
    emailTransport.sent.length = 0;
    await switchToPro(buyer);

    await postWebhook(planUpdate(buyer, "evt_win_2", "starter"));
    await postWebhook(planUpdate(buyer, "evt_win_3"));
    await stack.drainJobs();

    expect(emailTransport.sent).toHaveLength(1);
    expect(await issuedForOtherConsents(buyer, starter.consentId)).toHaveLength(1);
  });

  test("an abandoned in-app switch consent older than a day is not attached to a later tier change", async () => {
    const { buyer, starter } = await starterSubscriber(8235, "evt_old_1");
    await stack.drainJobs();
    await switchToPro(buyer);
    emailTransport.sent.length = 0;

    billingClockOffsetHours = 25;
    await postWebhook(planUpdate(buyer, "evt_old_2"));
    await stack.drainJobs();

    expect(emailTransport.sent).toHaveLength(0);
    expect(await issuedForOtherConsents(buyer, starter.consentId)).toHaveLength(0);
  });

  test("a second in-app switch is refused until the provider's webhook confirmed the first one", async () => {
    const { buyer } = await starterSubscriber(8215, "evt_pending_1");
    await switchToPro(buyer);

    expect(JSON.stringify(await refusedSwitch(buyer))).toContain("planSwitchPending");
    await postWebhook(planUpdate(buyer, "evt_pending_2"));
    expect(JSON.stringify(await refusedSwitch(buyer))).not.toContain("planSwitchPending");
  });

  test("an English consent produces the English mail with the English terms", async () => {
    const buyer = await createBuyer(8202);
    const { providerCheckoutId } = await recordSubscriptionConsent(buyer, "en");

    await activate(buyer, providerCheckoutId);
    await stack.drainJobs();

    expect(emailTransport.sent).toHaveLength(1);
    const mail = emailTransport.sent[0];
    expect(mail?.subject).toBe("Contract confirmation");
    const html = mail?.html ?? "";
    expect(html).toContain("Plan: Pro plan");
    expect(html).toContain("Prices include VAT.");
    expect(html).toContain(CONSENT_TEXTS.en.earlyPerformance);
    expect(html).toContain(TERMS_EN);
  });

  test("Markdown in the terms reaches the mail as formatting, never as literal markers", async () => {
    await asRawClient(stack.db).unsafe(
      `DELETE FROM "${templateResourcesTable.tableName}" WHERE slug = '${TERMS_SLUG}' AND locale = 'en'`,
    );
    await seedTerms(
      "en",
      [
        "## Cancellation",
        "",
        "**Right to cancel.** You have the right to cancel within *14 days*.",
        "",
        "- Write to [support](mailto:support@example.com)",
      ].join("\n"),
    );
    const buyer = await createBuyer(8204);
    const { providerCheckoutId } = await recordSubscriptionConsent(buyer, "en");

    await activate(buyer, providerCheckoutId);
    await stack.drainJobs();

    expect(emailTransport.sent).toHaveLength(1);
    const html = emailTransport.sent[0]?.html ?? "";
    const text = emailTransport.sent[0]?.text ?? "";
    expect(html).toContain("<strong>Right to cancel.</strong>");
    expect(html).toContain("<em>14 days</em>");
    expect(html).toContain("<strong>Cancellation</strong>");
    expect(html).toContain('href="mailto:support@example.com"');
    expect(html).not.toContain("**");
    expect(html).not.toContain("&lt;");
    expect(text).toContain("Right to cancel.");
    expect(text).not.toContain("**");
  });

  test("a webhook replay and a later invoice-paid with the same consentId do not send a second mail", async () => {
    const buyer = await createBuyer(8203);
    const { providerCheckoutId } = await recordSubscriptionConsent(buyer, "de");
    const created = subscriptionEvent(buyer.tenantId, {
      providerEventId: "evt_1",
      providerCheckoutId,
    });

    await postWebhook(created);
    await postWebhook(created);
    await stack.drainJobs();
    await postWebhook(
      subscriptionEvent(buyer.tenantId, {
        providerEventId: "evt_2",
        type: SubscriptionEventTypes.invoicePaid,
        providerCheckoutId,
      }),
    );
    await stack.drainJobs();

    expect(emailTransport.sent).toHaveLength(1);
    expect(await subscriptionIssued(buyer)).toHaveLength(1);
  });

  test("an event without a ledger checkout or with status incomplete sends no mail", async () => {
    const buyer = await createBuyer(8204);
    const { providerCheckoutId } = await recordSubscriptionConsent(buyer, "de");

    await postWebhook(subscriptionEvent(buyer.tenantId, { providerEventId: "evt_1" }));
    await postWebhook(
      subscriptionEvent(buyer.tenantId, {
        providerEventId: "evt_2",
        status: SubscriptionStatuses.incomplete,
        providerCheckoutId,
      }),
    );
    await stack.drainJobs();

    expect(emailTransport.sent).toHaveLength(0);
    expect(await subscriptionIssued(buyer)).toHaveLength(0);
  });

  test("two concurrent issue-contract-confirmation calls issue once and mail once", async () => {
    const buyer = await createBuyer(8205);
    const { consentId } = await recordSubscriptionConsent(buyer, "de");
    const issue = () =>
      issueConfirmation(buyer, consentId, subscriptionAggregateId(buyer.tenantId));

    const results = await Promise.all([issue(), issue()]);
    await stack.drainJobs();

    const issuedRuns = results.filter((r) => r.isSuccess && isIssued(r.data));
    expect(issuedRuns).toHaveLength(1);
    const others = results.filter((r) => !(r.isSuccess && isIssued(r.data)));
    expect(others).toHaveLength(1);
    const other = others[0];
    expect(
      other?.isSuccess === false ||
        (other?.isSuccess === true && isIssueReason(other.data, "already_issued")),
    ).toBe(true);
    expect(emailTransport.sent).toHaveLength(1);
    expect(await subscriptionIssued(buyer)).toHaveLength(1);
  });

  test("an unknown consentId is a no-op success without a mail", async () => {
    const buyer = await createBuyer(8206);
    const result = await issueConfirmation(
      buyer,
      "does-not-exist",
      subscriptionAggregateId(buyer.tenantId),
    );
    expectSuccess(result);
    expect(result.data).toEqual({ issued: false, reason: "consent_not_found" });
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("rejects a source aggregate that is not the caller tenant's own stream", async () => {
    const buyer = await createBuyer(8207);
    const foreignStream = subscriptionAggregateId(testTenantId(8299));
    const result = await issueConfirmation(buyer, "x", foreignStream);
    expectError(result);
    expect(result.error.httpStatus).toBe(422);
    expect(JSON.stringify(result.error)).toContain("invalid_source_aggregate");
  });
});

describe("contract confirmation mail time zone", () => {
  async function mailFor(buyer: Buyer): Promise<string> {
    const { providerCheckoutId } = await recordSubscriptionConsent(buyer, "en");
    await activate(buyer, providerCheckoutId, "evt_tz");
    await stack.drainJobs();
    expect(emailTransport.sent).toHaveLength(1);
    return emailTransport.sent[0]?.html ?? "";
  }

  function setTenantZone(buyer: Buyer, value: string) {
    return stack.http.writeOk("config:write:set", { key: "tenant:config:timezone", value }, buyer);
  }

  test("the recipient's own time zone wins", async () => {
    const buyer = await createBuyer(8210, "Asia/Tokyo");
    await setTenantZone(buyer, "Europe/Berlin");
    const html = await mailFor(buyer);
    expect(html).toContain("GMT+9");
    expect(html).not.toContain("UTC");
  });

  test("without a user zone the tenant zone is used", async () => {
    const buyer = await createBuyer(8211);
    await setTenantZone(buyer, "Asia/Tokyo");
    expect(await mailFor(buyer)).toContain("GMT+9");
  });

  test("without any user or tenant setting the tenant feature's default zone applies", async () => {
    const buyer = await createBuyer(8212);
    expect(await mailFor(buyer)).toMatch(/GMT\+[12]/);
  });
});

describe("contract confirmation terms source", () => {
  test("a tenant-owned block with the terms slug does not replace the system terms", async () => {
    const buyer = await createBuyer(8213);
    await stack.http.writeOk(
      TemplateResolverHandlers.set,
      {
        slug: TERMS_SLUG,
        locale: "en",
        title: "Own terms",
        content: "Tenant-authored replacement terms",
        contentFormat: "markdown",
      },
      buyer,
    );
    const { providerCheckoutId } = await recordSubscriptionConsent(buyer, "en");
    const aggregateId = subscriptionAggregateId(buyer.tenantId);
    expect(await recordedConsentPayload(aggregateId, buyer.tenantId)).toMatchObject({
      termsHash: createHash("sha256").update(TERMS_EN).digest("hex"),
    });

    await activate(buyer, providerCheckoutId, "evt_t");
    await stack.drainJobs();
    const html = emailTransport.sent[0]?.html ?? "";
    expect(html).toContain(TERMS_EN);
    expect(html).not.toContain("Tenant-authored replacement terms");
  });
});

describe("contract confirmation mail on a one-off payment", () => {
  test("the oneOffItemLabel option labels the consent and the mail", async () => {
    const buyer = await createBuyer(8214);
    const { providerCheckoutId } = await openTopupCheckout(buyer);
    const aggregateId = paymentAggregateId(buyer.tenantId);
    expect(await recordedConsentPayload(aggregateId, buyer.tenantId)).toMatchObject({
      itemLabelKey: "test-mock-confirm-provider:credits.pack.label",
      itemLabelParams: { count: 500 },
    });

    await postWebhook(topupPayment(buyer, "evt_pay_item", providerCheckoutId));
    await stack.drainJobs();
    expect(emailTransport.sent[0]?.html ?? "").toContain("Item: 500 credits");
  });

  test("payment-received for a ledger checkout sends one mail with the ledger's consent", async () => {
    const buyer = await createBuyer(8208);
    const { providerCheckoutId } = await openTopupCheckout(buyer);

    await postWebhook(topupPayment(buyer, "evt_pay_1", providerCheckoutId));
    await stack.drainJobs();

    expect(emailTransport.sent).toHaveLength(1);
    const html = emailTransport.sent[0]?.html ?? "";
    expect(html).toContain("Item: 500 credits");
    expect(html).toContain(TERMS_EN);
    expect(await issuedEvents(paymentAggregateId(buyer.tenantId), buyer.tenantId)).toHaveLength(1);
  });
});
