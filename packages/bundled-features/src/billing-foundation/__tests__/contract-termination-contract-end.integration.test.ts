// § 312k termination pages and receipts: the optional contract field, the form
// hints, the page-step attribute and the contract end date in the receipt, through
// real HTTP like contract-termination.integration.test.ts.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asRawClient, withEsMaintenance } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  expectSuccess,
  resetTestTables,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferenceEntity } from "../../delivery/tables.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverApi } from "../../template-resolver/api.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { templateResourceEntity, templateResourcesTable } from "../../template-resolver/table.ts";
import { TEXT_BLOCK_KIND } from "../../template-resolver/web/constants.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { createContractTerminationRoutes } from "../consumer-protection/termination-pages.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import type {
  BillingPlanCatalog,
  ConsumerProtectionOptions,
  SubscriptionEvent,
  SubscriptionProviderPlugin,
} from "../types.ts";
import {
  SubscriptionEventTypes,
  SubscriptionFoundationHandlers,
  SubscriptionStatuses,
} from "../web/constants.ts";
import { createSubscriptionWebhookRoute } from "../webhook-handler.ts";
import { ledgerWriteAs, openSubscriptionCheckout } from "./ledgered-subscription.ts";
import { CONTRACT_END_ROW, normalizedReceipt } from "./termination-receipt.ts";

const PROVIDER = "mock-contract-end-provider";
const TERMS_SLUG = "billing-terms";
const OPERATOR_EMAIL = "billing@example.com";
const FIXED_NOW = Temporal.Instant.from("2026-10-15T00:00:00Z");
const CURRENT_PERIOD_END = "2026-11-02T00:00:00Z";
const STALE_PERIOD_END = "2026-10-01T00:00:00Z";
const CONTRACT_END_DATE_DE = "2. November 2026";
const CONTRACT_END_DATE_EN = "November 2, 2026";

const consumerProtection: ConsumerProtectionOptions = {
  termsTextBlock: TERMS_SLUG,
  vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
  operatorEmail: OPERATOR_EMAIL,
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
  providerName: PROVIDER,
};

const emailTransport = createInMemoryTransport();

const mockProviderFeature = defineFeature("test-mock-contract-end-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async (rawBody) => JSON.parse(rawBody) as SubscriptionEvent | null,
    priceToTier: { price_starter: "starter", price_pro: "pro" },
    cancelSubscription: async () => {},
  };
  r.applyExtension({ name: "subscriptionProvider", entity: PROVIDER, ...plugin });
});

let stack: TestStack;
let ipCounter = 0;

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
      createBillingFoundationFeature({
        baseUrl: "https://app.example.com",
        catalog,
        now: () => FIXED_NOW,
        consumerProtection,
      }),
      mockProviderFeature,
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      templateResolver: createTemplateResolverApi(deps.db, deps.registry),
    }),
    extraRoutes: [createSubscriptionWebhookRoute(), ...createContractTerminationRoutes()],
    anonymousAccess: { defaultTenantId: testTenantId(8300) },
    jobs: {
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix("contract-termination-end"),
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(stack.db, templateResourceEntity);
  await unsafeCreateEntityTable(stack.db, notificationPreferenceEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await stack.drainJobs();
  emailTransport.sent.length = 0;
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events, read_subscriptions, read_payments CASCADE`),
  );
  await resetTestTables(stack.db, [userTable, templateResourcesTable]);
  await seedNotificationTemplates(stack.db, stack.registry);
  await seedRowViaEventStore(stack.db, templateResourcesTable, {
    tenantId: SYSTEM_TENANT_ID,
    slug: TERMS_SLUG,
    kind: TEXT_BLOCK_KIND,
    locale: "de",
    scope: "system",
    status: "active",
    content: "AGB",
    contentFormat: "markdown",
    variableSchema: JSON.stringify({}),
    linkedResources: JSON.stringify({}),
    parentTemplateId: null,
  });
});

function nextClientIp(): string {
  ipCounter += 1;
  return `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

function mailsTo(address: string) {
  return emailTransport.sent.filter((mail) => mail.to === address);
}

async function createUser(email: string): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash: "not-a-real-hash", displayName: "Declarant" },
    TestUsers.systemAdmin,
  );
  return created.id;
}

async function addAdmin(userId: string, tenantNumber: number): Promise<void> {
  expectSuccess(
    await stack.dispatcher.write(
      TenantHandlers.addMember,
      { userId, tenantId: testTenantId(tenantNumber), roles: ["TenantAdmin"] },
      createSystemUser(TestUsers.systemAdmin.tenantId, ["SystemAdmin"]),
    ),
  );
}

async function seedSubscription(
  tenantNumber: number,
  providerSubscriptionId: string,
  currentPeriodEnd = CURRENT_PERIOD_END,
) {
  const tenantId = testTenantId(tenantNumber);
  const providerCheckoutId = await openSubscriptionCheckout(ledgerWriteAs(stack, tenantId), {
    providerName: PROVIDER,
    providerSubscriptionId,
    priceId: "price_pro",
  });
  const event: SubscriptionEvent = {
    providerEventId: `evt_${providerSubscriptionId}`,
    providerName: PROVIDER,
    type: SubscriptionEventTypes.created,
    providerCheckoutId,
    tenantId,
    providerCustomerId: `cus_${providerSubscriptionId}`,
    providerSubscriptionId,
    status: SubscriptionStatuses.active,
    tier: "pro",
    currentPeriodEnd,
  };
  const res = await stack.app.request(`/api/subscription/webhook/${PROVIDER}`, {
    method: "POST",
    body: JSON.stringify(event),
    headers: { "stripe-signature": "test_sig" },
  });
  expect(res.status).toBe(200);
}

type DeclarationReceipt = { readonly requestId: string; readonly receivedAtIso: string };

async function declare(email: string, terminationKind = "ordinary"): Promise<DeclarationReceipt> {
  const res = await stack.app.request(
    "/api/write",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: SubscriptionFoundationHandlers.requestContractTermination,
        payload: {
          declarationType: "termination",
          terminationKind,
          name: "Zebra Quirkmann",
          email,
          locale: "de",
          ...(terminationKind === "extraordinary" && { reason: "important reason" }),
        },
      }),
    },
    nextClientIp(),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { isSuccess: boolean; data: DeclarationReceipt };
  expect(body.isSuccess).toBe(true);
  await stack.drainJobs();
  return body.data;
}

async function postForm(path: string, fields: Record<string, string>) {
  return stack.app.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    },
    nextClientIp(),
  );
}

const hostileFields = {
  declarationType: "termination",
  terminationKind: "extraordinary",
  name: "Page Declarant",
  email: "page@example.com",
  customerReference: '"><img src=x onerror=alert(2)>',
  contractReference: '"><img src=y onerror=alert(4)>',
  reason: "because",
};

describe("termination pages: contract field, hints and page steps", () => {
  test.each([
    ["/legal/kuendigen", "nur bei außerordentlicher Kündigung nötig", "Nur nötig, wenn du mehrere"],
    [
      "/legal/cancel",
      "only needed for an extraordinary termination",
      "Only needed if you have more",
    ],
  ])("GET %s shows the contract field, the hints and the step", async (path, reasonHint, hint) => {
    const html = await (await stack.app.request(path, {}, nextClientIp())).text();
    expect(html).toContain('name="contractReference"');
    expect(html).toContain(`(${reasonHint})`);
    expect(html).toContain(hint);
    expect(html).toMatch(/billing period|Abrechnungszeitraums/);
    expect(html).toContain('data-kumiko-page-step="form"');
  });

  test("review step escapes the contract field and carries the review step", async () => {
    const res = await postForm("/legal/cancel", { ...hostileFields, step: "review" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-kumiko-page-step="review"');
    expect(html).toContain("Contract");
    expect(html).not.toContain("<img src=y");
  });

  test("confirm step carries the result step and no free text reaches the receipt", async () => {
    const res = await postForm("/legal/kuendigen", { ...hostileFields, step: "confirm" });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('data-kumiko-page-step="result"');
    await stack.drainJobs();
    const mailHtml = mailsTo("page@example.com")[0]?.html ?? "";
    expect(mailHtml).not.toContain("alert(4)");
  });
});

describe("contract end date in the receipt", () => {
  test("a matched ordinary termination names the end, unknown and ambiguous emails do not", async () => {
    const matchedEmail = "end-matched@example.com";
    await addAdmin(await createUser(matchedEmail), 8301);
    await seedSubscription(8301, "sub_end_matched");
    const unknownEmail = "end-nobody@example.com";

    const matched = await declare(matchedEmail);
    const unknown = await declare(unknownEmail);

    const matchedHtml = mailsTo(matchedEmail)[0]?.html ?? "";
    const unknownHtml = mailsTo(unknownEmail)[0]?.html ?? "";
    expect(matchedHtml).toContain(`Vertragsende: ${CONTRACT_END_DATE_DE}`);
    expect(matchedHtml).toMatch(CONTRACT_END_ROW);
    expect(unknownHtml).not.toContain("Vertragsende");
    expect(normalizedReceipt(unknownHtml, unknown, unknownEmail)).toBe(
      normalizedReceipt(matchedHtml, matched, matchedEmail),
    );
  });

  test("a matched extraordinary termination names no end date", async () => {
    const email = "end-extraordinary@example.com";
    await addAdmin(await createUser(email), 8302);
    await seedSubscription(8302, "sub_end_extraordinary");

    await declare(email, "extraordinary");

    expect(mailsTo(email)[0]?.html).not.toContain("Vertragsende");
  });

  test("a period end before the receipt is never named as the contract end", async () => {
    const email = "end-stale@example.com";
    await addAdmin(await createUser(email), 8304);
    await seedSubscription(8304, "sub_end_stale", STALE_PERIOD_END);

    await declare(email);

    const html = mailsTo(email)[0]?.html ?? "";
    expect(html).not.toContain("Vertragsende");
    expect(html).not.toContain("1. Oktober 2026");
    expect(mailsTo(email)).toHaveLength(1);
  });

  test("the account path names no stale period end either", async () => {
    const email = "end-account-stale@example.com";
    const userId = await createUser(email);
    const admin = createTestUser({
      id: userId,
      tenantId: testTenantId(8305),
      roles: ["TenantAdmin"],
    });
    await seedSubscription(8305, "sub_end_account_stale", STALE_PERIOD_END);

    await stack.http.writeOk(
      SubscriptionFoundationHandlers.terminateContract,
      { declarationType: "termination", terminationKind: "ordinary" },
      admin,
    );
    await stack.drainJobs();

    const html = mailsTo(email)[0]?.html ?? "";
    expect(html).toBeTruthy();
    expect(html).not.toContain("Contract ends");
  });

  test("the account path names the end in the English receipt", async () => {
    const email = "end-account@example.com";
    const userId = await createUser(email);
    const admin = createTestUser({
      id: userId,
      tenantId: testTenantId(8303),
      roles: ["TenantAdmin"],
    });
    await seedSubscription(8303, "sub_end_account");

    await stack.http.writeOk(
      SubscriptionFoundationHandlers.terminateContract,
      { declarationType: "termination", terminationKind: "ordinary" },
      admin,
    );
    await stack.drainJobs();

    expect(mailsTo(email)[0]?.html).toContain(`Contract ends: ${CONTRACT_END_DATE_EN}`);
  });
});
