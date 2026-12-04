// § 312k contract termination: anonymous declarations through real
// HTTP (/api/write and the public pages), the account path through
// /api/write with a session, provider cancel recorded by a mock plugin, mails
// captured by the in-memory email transport after the job cascade drained.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type FeatureDefinition,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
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
import * as z from "zod";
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
import { subscriptionAggregateId, terminationUnmatchedAggregateId } from "../aggregate-id.ts";
import { formatReceivedAt } from "../consumer-protection/termination-mail.ts";
import { createContractTerminationRoutes } from "../consumer-protection/termination-pages.ts";
import {
  CONTRACT_TERMINATION_DECLARED_EVENT_QN,
  CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
  CONTRACT_TERMINATION_UNMATCHED_EVENT_QN,
} from "../events.ts";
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
  type TerminationScope,
} from "../web/constants.ts";
import { createSubscriptionWebhookRoute } from "../webhook-handler.ts";
import { ledgerWriteAs, openSubscriptionCheckout } from "./ledgered-subscription.ts";

const PROVIDER = "mock-termination-provider";
const TERMS_SLUG = "billing-terms";
const ANONYMOUS_TENANT = testTenantId(8100);
const OPERATOR_EMAIL = "billing@example.com";
const DECLARANT_NAME = "Zebra Quirkmann";
const DECLARANT_REASON = "reason-needle-4711";
const WRITE_REQUEST_ID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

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
type CancelCall = { readonly providerSubscriptionId: string; readonly when: string };
const cancelCalls: CancelCall[] = [];
let providerCancelFails = false;
let clockOffsetDays = 0;
type ProviderCancelHold = {
  readonly released: Promise<void>;
  readonly entered: () => void;
};
let providerCancelHold: ProviderCancelHold | undefined;

const mockProviderFeature = defineFeature("test-mock-termination-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async (rawBody) => JSON.parse(rawBody) as SubscriptionEvent | null,
    priceToTier: { price_starter: "starter", price_pro: "pro" },
    cancelSubscription: async (_ctx, options) => {
      if (providerCancelHold) {
        providerCancelHold.entered();
        await providerCancelHold.released;
      }
      if (providerCancelFails) throw new Error("provider down");
      cancelCalls.push({
        providerSubscriptionId: options.providerSubscriptionId,
        when: options.when,
      });
    },
  };
  r.applyExtension({ name: "subscriptionProvider", entity: PROVIDER, ...plugin });
});

let stack: TestStack;
let ipCounter = 0;

type StackAnonymousAccess = NonNullable<Parameters<typeof setupTestStack>[0]["anonymousAccess"]>;

type TerminationStackOptions = {
  readonly terminationScope?: TerminationScope;
  readonly catalog?: BillingPlanCatalog;
  readonly extraFeatures?: readonly FeatureDefinition[];
  readonly terminationRoutes?: ReturnType<typeof createContractTerminationRoutes>;
};

async function createTerminationStack(
  anonymousAccess: StackAnonymousAccess,
  stackOptions: TerminationStackOptions = {},
): Promise<TestStack> {
  const terminationStack = await setupTestStack({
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
        catalog: stackOptions.catalog ?? catalog,
        now: () => Temporal.Now.instant().add({ hours: clockOffsetDays * 24 }),
        consumerProtection: {
          ...consumerProtection,
          ...(stackOptions.terminationScope !== undefined && {
            terminationScope: stackOptions.terminationScope,
          }),
        },
      }),
      mockProviderFeature,
      ...(stackOptions.extraFeatures ?? []),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      templateResolver: createTemplateResolverApi(deps.db, deps.registry),
    }),
    extraRoutes: [
      createSubscriptionWebhookRoute(),
      ...(stackOptions.terminationRoutes ?? createContractTerminationRoutes()),
    ],
    anonymousAccess,
    jobs: {
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix("contract-termination"),
    },
  });
  await unsafeCreateEntityTable(terminationStack.db, userEntity);
  await unsafeCreateEntityTable(terminationStack.db, tenantEntity);
  await unsafeCreateEntityTable(terminationStack.db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(terminationStack.db, templateResourceEntity);
  await unsafeCreateEntityTable(terminationStack.db, notificationPreferenceEntity);
  return terminationStack;
}

beforeAll(async () => {
  stack = await createTerminationStack({ defaultTenantId: ANONYMOUS_TENANT });
});

afterAll(async () => {
  await stack.cleanup();
});

async function resetStack(target: TestStack): Promise<void> {
  await asRawClient(target.db).unsafe(
    `TRUNCATE kumiko_events, read_subscriptions, read_payments CASCADE`,
  );
  await resetTestTables(target.db, [userTable, templateResourcesTable]);
  await seedNotificationTemplates(target.db, target.registry);
  await seedRowViaEventStore(target.db, templateResourcesTable, {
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
}

beforeEach(async () => {
  // Public declarations queue operator-notice mails; a test that never drains would otherwise deliver them during the next test.
  await stack.drainJobs();
  emailTransport.sent.length = 0;
  cancelCalls.length = 0;
  providerCancelFails = false;
  clockOffsetDays = 0;
  providerCancelHold = undefined;
  await resetStack(stack);
});

// A distinct client IP per test keeps the handler's per-IP bucket from
// leaking between tests; the bucket itself is never raised.
function nextClientIp(): string {
  ipCounter += 1;
  return `10.8.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

async function createUser(email: string, target: TestStack = stack): Promise<string> {
  const created = await target.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash: "not-a-real-hash", displayName: "Declarant" },
    TestUsers.systemAdmin,
  );
  return created.id;
}

async function addMember(
  userId: string,
  tenantNumber: number,
  roles: string[],
  target: TestStack = stack,
): Promise<void> {
  expectSuccess(
    await target.dispatcher.write(
      TenantHandlers.addMember,
      { userId, tenantId: testTenantId(tenantNumber), roles },
      createSystemUser(TestUsers.systemAdmin.tenantId, ["SystemAdmin"]),
    ),
  );
}

async function seedSubscription(
  tenantNumber: number,
  providerSubscriptionId: string,
  target: TestStack = stack,
) {
  const tenantId = testTenantId(tenantNumber);
  const providerCheckoutId = await openSubscriptionCheckout(ledgerWriteAs(target, tenantId), {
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
    currentPeriodEnd: "2026-11-02T00:00:00Z",
  };
  const res = await target.app.request(`/api/subscription/webhook/${PROVIDER}`, {
    method: "POST",
    body: JSON.stringify(event),
    headers: { "stripe-signature": "test_sig" },
  });
  expect(res.status).toBe(200);
}

type DeclarationInput = {
  readonly email: string;
  readonly declarationType?: "termination" | "withdrawal";
  readonly terminationKind?: "ordinary" | "extraordinary";
  readonly reason?: string;
  readonly contractReference?: string;
};

function declarationPayload(input: DeclarationInput) {
  return {
    declarationType: input.declarationType ?? "termination",
    terminationKind: input.terminationKind ?? "ordinary",
    name: DECLARANT_NAME,
    email: input.email,
    locale: "de",
    ...(input.reason !== undefined && { reason: input.reason }),
    ...(input.contractReference !== undefined && { contractReference: input.contractReference }),
  };
}

async function postDeclaration(
  input: DeclarationInput,
  clientIp: string,
  target: TestStack = stack,
  headers: Record<string, string> = {},
): Promise<Response> {
  return target.app.request(
    "/api/write",
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({
        type: SubscriptionFoundationHandlers.requestContractTermination,
        payload: declarationPayload(input),
      }),
    },
    clientIp,
  );
}

async function postRevocationWrite(target: TestStack, headers: Record<string, string>) {
  return target.app.request(
    "/api/write",
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({
        type: SubscriptionFoundationHandlers.revokeContractTermination,
        payload: { requestId: generateId(), token: "unknown", tenantId: generateId() },
      }),
    },
    nextClientIp(),
  );
}

type DeclarationReceipt = { readonly requestId: string; readonly receivedAtIso: string };

async function declare(
  input: DeclarationInput,
  target: TestStack = stack,
  headers: Record<string, string> = {},
): Promise<DeclarationReceipt> {
  const res = await postDeclaration(input, nextClientIp(), target, headers);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { isSuccess: boolean; data: DeclarationReceipt };
  expect(body.isSuccess).toBe(true);
  await target.drainJobs();
  return body.data;
}

async function eventsOf(
  aggregateId: string,
  tenantId: string,
  type: string,
  target: TestStack = stack,
) {
  const events = await loadAggregate(target.db, aggregateId, tenantId as never, {
    includeArchived: true,
  });
  return events.filter((e) => e.type === type);
}

function mailsTo(address: string) {
  return emailTransport.sent.filter((mail) => mail.to === address);
}

const REVOKE_LINK_PARAGRAPH = /<p>[^<]*<a href="[^"]*zuruecknehmen[^"]*"[^>]*>[^<]*<\/a><\/p>/;
const CONTRACT_END_ROW = /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*Vertragsende:(?:(?!<\/tr>)[\s\S])*<\/tr>/;
const CONTRACT_END_DATE_DE = formatReceivedAt("2026-11-02T00:00:00Z", "de");
const CONTRACT_END_DATE_EN = formatReceivedAt("2026-11-02T00:00:00Z", "en");

// Strips what legitimately differs per request so receipts of different
// branches can be compared byte for byte. The revoke link and the contract end
// row are the intended differences: they only go to the entered address, and
// only for a match.
function normalizedReceipt(html: string, receipt: DeclarationReceipt, email: string): string {
  return html
    .replace(REVOKE_LINK_PARAGRAPH, "")
    .replace(CONTRACT_END_ROW, "")
    .replaceAll(receipt.requestId, "<REQUEST_ID>")
    .replaceAll(formatReceivedAt(receipt.receivedAtIso, "de"), "<RECEIVED_AT>")
    .replaceAll(email, "<EMAIL>");
}

describe("public pages", () => {
  test.each([
    ["/legal/kuendigen", "Vertrag kündigen oder widerrufen", "Jetzt kündigen"],
    ["/legal/cancel", "Terminate or withdraw from your contract", "Cancel now"],
  ])("GET %s without a token serves the form with framing denied", async (path, title) => {
    const res = await stack.app.request(path, {}, nextClientIp());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    const directives = csp.split(";").map((d) => d.trim());
    expect(directives.filter((d) => d.startsWith("form-action"))).toEqual(["form-action 'self'"]);
    expect(directives.filter((d) => d.startsWith("frame-ancestors"))).toEqual([
      "frame-ancestors 'none'",
    ]);
    expect(csp).toContain("default-src 'none'");
    const html = await res.text();
    expect(html).toContain(title);
    expect(html).toContain('name="email"');
    expect(html).toContain('name="declarationType"');
    expect(html).toContain('name="contractReference"');
    expect(html).toContain('data-kumiko-page-step="form"');
  });

  test.each([
    ["/legal/kuendigen", "nur bei außerordentlicher Kündigung nötig", "Nur nötig, wenn du mehrere"],
    [
      "/legal/cancel",
      "only needed for an extraordinary termination",
      "Only needed if you have more",
    ],
  ])(
    "GET %s shows the reason and contract hints and the end-of-period text",
    async (path, reasonHint, contractHint) => {
      const html = await (await stack.app.request(path, {}, nextClientIp())).text();
      expect(html).toContain(`(${reasonHint})`);
      expect(html).toContain(contractHint);
      expect(html).toMatch(/billing period|Abrechnungszeitraums/);
    },
  );

  async function postForm(path: string, fields: Record<string, string>, clientIp: string) {
    return stack.app.request(
      path,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields).toString(),
      },
      clientIp,
    );
  }

  const hostileFields = {
    declarationType: "termination",
    terminationKind: "extraordinary",
    name: "<script>alert(1)</script>",
    email: "page@example.com",
    customerReference: '"><img src=x onerror=alert(2)>',
    contractReference: '"><img src=y onerror=alert(4)>',
    reason: "<script>alert(3)</script> because",
  };

  test("review step echoes the values escaped and offers the confirm button", async () => {
    const res = await postForm(
      "/legal/cancel",
      { ...hostileFields, step: "review" },
      nextClientIp(),
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Cancel now");
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<img src=y");
    expect(html).toContain('data-kumiko-page-step="review"');
    expect(html).toContain("Contract");
  });

  test("invalid input returns the form again with messages and no declaration", async () => {
    const res = await postForm(
      "/legal/kuendigen",
      { ...hostileFields, reason: "", email: "not-an-email", step: "review" },
      nextClientIp(),
    );
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("Bitte gib eine gültige E-Mail-Adresse an.");
    expect(html).toContain("außerordentlichen Kündigung ist eine Begründung nötig");
    expect(html).not.toContain("<script>alert");
  });

  test("confirm step submits the declaration and shows time of receipt and request id", async () => {
    const ip = nextClientIp();
    const res = await postForm("/legal/kuendigen", { ...hostileFields, step: "confirm" }, ip);
    expect(res.status).toBe(200);
    const html = await res.text();
    const requestId = WRITE_REQUEST_ID_PATTERN.exec(html)?.[0];
    expect(requestId).toBeDefined();
    expect(html).toContain("Deine Erklärung ist eingegangen");
    expect(html).toContain('data-kumiko-page-step="result"');
    expect(html).toMatch(/Eingegangen am: <strong>[^<]+\d{2}:\d{2}:\d{2}/);
    await stack.drainJobs();
    expect(mailsTo("page@example.com")).toHaveLength(1);
    const mailHtml = mailsTo("page@example.com")[0]?.html ?? "";
    expect(mailHtml).not.toContain("alert(1)");
    expect(mailHtml).not.toContain("alert(4)");
  });

  test.each([
    ["/legal/kuendigen/", "/legal/kuendigen"],
    ["/legal/cancel/", "/legal/cancel"],
    ["/legal/kuendigen/?utm=1", "/legal/kuendigen?utm=1"],
  ])(
    "GET and HEAD %s redirect with 301 to %s, POST stays on the configured path",
    async (from, to) => {
      for (const method of ["GET", "HEAD"]) {
        const res = await stack.app.request(from, { method }, nextClientIp());
        expect(res.status).toBe(301);
        expect(res.headers.get("location")).toBe(to);
      }
      const post = await stack.app.request(
        "/legal/kuendigen/",
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: "",
        },
        nextClientIp(),
      );
      expect(post.status).not.toBe(200);
      expect(post.status).not.toBe(301);
      const configured = await postForm(
        to.split("?")[0] ?? to,
        { ...hostileFields, step: "review" },
        nextClientIp(),
      );
      expect(configured.status).toBe(200);
    },
  );

  test("the sixth confirm from one IP gets a friendly 429 page", async () => {
    const ip = nextClientIp();
    for (let i = 0; i < 5; i += 1) {
      // A distinct address per request: the per-recipient limit (3/day) would
      // otherwise trip before the per-IP one under test.
      const email = `ip-limit-${i}@example.com`;
      const ok = await postForm("/legal/cancel", { ...hostileFields, email, step: "confirm" }, ip);
      expect(ok.status).toBe(200);
    }
    const limited = await postForm(
      "/legal/cancel",
      { ...hostileFields, email: "ip-limit-5@example.com", step: "confirm" },
      ip,
    );
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain("Too many requests");
    // The five accepted confirms queued their mails; they must not land in the next test.
    await stack.drainJobs();
  });
});

describe("public declaration through /api/write", () => {
  test("a matched TenantAdmin email cancels at period end and gets the receipt", async () => {
    const email = "matched@example.com";
    const userId = await createUser(email);
    await addMember(userId, 8101, ["TenantAdmin"]);
    await seedSubscription(8101, "sub_matched");

    const receipt = await declare({ email });

    expect(cancelCalls).toEqual([{ providerSubscriptionId: "sub_matched", when: "period-end" }]);
    const events = await eventsOf(
      subscriptionAggregateId(testTenantId(8101)),
      testTenantId(8101),
      CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({
      requestId: receipt.requestId,
      declarationType: "termination",
      terminationKind: "ordinary",
      channel: "public",
      receivedAtIso: expect.any(String),
      effectiveAtIso: expect.stringContaining("2026-11-02"),
      providerCancel: "period-end",
    });
    const mails = mailsTo(email);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.html).not.toContain(DECLARANT_NAME);
    expect(mails[0]?.html).toContain(receipt.requestId);
    const receiptHtml = mails[0]?.html ?? "";
    expect(receiptHtml.indexOf("Hallo,")).toBeGreaterThan(-1);
    expect(receiptHtml.indexOf("Hallo,")).toBeLessThan(receiptHtml.indexOf("wir bestätigen"));
    expect(receiptHtml).toContain(`Vertragsende: ${CONTRACT_END_DATE_DE}`);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(0);
  });

  test("unknown and ambiguous emails answer and mail the receipt exactly like a match", async () => {
    const matchedEmail = "matched-twin@example.com";
    const matchedUser = await createUser(matchedEmail);
    await addMember(matchedUser, 8102, ["TenantAdmin"]);
    await seedSubscription(8102, "sub_twin");
    const ambiguousEmail = "ambiguous@example.com";
    const ambiguousUser = await createUser(ambiguousEmail);
    await addMember(ambiguousUser, 8103, ["TenantAdmin"]);
    await addMember(ambiguousUser, 8104, ["TenantAdmin"]);
    await seedSubscription(8103, "sub_amb_a");
    await seedSubscription(8104, "sub_amb_b");
    const unknownEmail = "nobody@example.com";

    const matched = await declare({ email: matchedEmail });
    const unknown = await declare({ email: unknownEmail });
    const ambiguous = await declare({ email: ambiguousEmail });

    expect(Object.keys(unknown).sort()).toEqual(Object.keys(matched).sort());
    expect(Object.keys(ambiguous).sort()).toEqual(Object.keys(matched).sort());

    const matchedMail = mailsTo(matchedEmail)[0];
    const unknownMail = mailsTo(unknownEmail)[0];
    const ambiguousMail = mailsTo(ambiguousEmail)[0];
    expect(matchedMail && unknownMail && ambiguousMail).toBeTruthy();
    expect(matchedMail?.html).toMatch(REVOKE_LINK_PARAGRAPH);
    expect(matchedMail?.html).toContain("Vertragsende:");
    expect(unknownMail?.html).not.toContain("zuruecknehmen");
    expect(ambiguousMail?.html).not.toContain("zuruecknehmen");
    expect(unknownMail?.html).not.toContain("Vertragsende");
    expect(ambiguousMail?.html).not.toContain("Vertragsende");
    const expected = normalizedReceipt(matchedMail?.html ?? "", matched, matchedEmail);
    expect(normalizedReceipt(unknownMail?.html ?? "", unknown, unknownEmail)).toBe(expected);
    expect(normalizedReceipt(ambiguousMail?.html ?? "", ambiguous, ambiguousEmail)).toBe(expected);
    expect(unknownMail?.subject).toBe(matchedMail?.subject);
    expect(ambiguousMail?.subject).toBe(matchedMail?.subject);

    const unknownEvents = await eventsOf(
      terminationUnmatchedAggregateId(unknown.requestId),
      SYSTEM_TENANT_ID,
      CONTRACT_TERMINATION_UNMATCHED_EVENT_QN,
    );
    expect(unknownEvents.map((e) => e.payload)).toEqual([
      {
        requestId: unknown.requestId,
        declarationType: "termination",
        terminationKind: "ordinary",
        channel: "public",
        receivedAtIso: unknown.receivedAtIso,
        matchResult: "none",
      },
    ]);
    const ambiguousEvents = await eventsOf(
      terminationUnmatchedAggregateId(ambiguous.requestId),
      SYSTEM_TENANT_ID,
      CONTRACT_TERMINATION_UNMATCHED_EVENT_QN,
    );
    expect(ambiguousEvents[0]?.payload).toMatchObject({ matchResult: "ambiguous" });

    expect(cancelCalls).toEqual([{ providerSubscriptionId: "sub_twin", when: "period-end" }]);
    const operatorMails = mailsTo(OPERATOR_EMAIL);
    expect(operatorMails).toHaveLength(2);
    expect(operatorMails.map((m) => m.html).join("\n")).toContain(unknown.requestId);
    expect(operatorMails.map((m) => m.html).join("\n")).toContain(DECLARANT_NAME);
  });

  test("a matched declaration is answered without waiting for the provider cancel", async () => {
    const email = "slow-provider@example.com";
    const userId = await createUser(email);
    await addMember(userId, 8111, ["TenantAdmin"]);
    await seedSubscription(8111, "sub_slow_provider");
    const release = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    let providerEntered = false;
    providerCancelHold = {
      released: release.promise,
      entered: () => {
        providerEntered = true;
        entered.resolve();
      },
    };

    let matchedAnswered = false;
    const matched = postDeclaration({ email }, nextClientIp()).then((res) => {
      matchedAnswered = true;
      return res;
    });
    const unmatched = await postDeclaration({ email: "nobody-slow@example.com" }, nextClientIp());
    expect(unmatched.status).toBe(200);
    // Either the matched answer arrives, or the provider call is reached while the
    // answer is still pending; the latter makes the answer time depend on the match.
    await Promise.race([matched, entered.promise]);
    const answeredBeforeProviderReturned = matchedAnswered;
    release.resolve();
    expect((await matched).status).toBe(200);
    await stack.drainJobs();

    expect(answeredBeforeProviderReturned).toBe(true);
    expect(providerEntered).toBe(true);
    expect(cancelCalls).toEqual([
      { providerSubscriptionId: "sub_slow_provider", when: "period-end" },
    ]);
  });

  test("a public withdrawal records and notifies the operator but never calls the provider", async () => {
    const email = "withdrawer@example.com";
    const userId = await createUser(email);
    await addMember(userId, 8105, ["TenantAdmin"]);
    await seedSubscription(8105, "sub_withdraw");

    const receipt = await declare({ email, declarationType: "withdrawal" });

    expect(cancelCalls).toEqual([]);
    const events = await eventsOf(
      subscriptionAggregateId(testTenantId(8105)),
      testTenantId(8105),
      CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
    );
    expect(events[0]?.payload).toMatchObject({
      requestId: receipt.requestId,
      declarationType: "withdrawal",
      providerCancel: "none",
      effectiveAtIso: null,
    });
    expect(mailsTo(email)).toHaveLength(1);
    const operatorMails = mailsTo(OPERATOR_EMAIL);
    expect(operatorMails).toHaveLength(1);
    expect(operatorMails[0]?.html).toContain(DECLARANT_NAME);
    expect(operatorMails[0]?.html).toContain(email);
  });

  test("a provider error still records the declaration with providerCancel none and notifies the operator", async () => {
    const email = "provider-error@example.com";
    const userId = await createUser(email);
    await addMember(userId, 8106, ["TenantAdmin"]);
    await seedSubscription(8106, "sub_error");
    providerCancelFails = true;

    await declare({ email });

    const events = await eventsOf(
      subscriptionAggregateId(testTenantId(8106)),
      testTenantId(8106),
      CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
    );
    expect(events[0]?.payload).toMatchObject({ providerCancel: "none", effectiveAtIso: null });
    expect(mailsTo(email)).toHaveLength(1);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(1);
  });

  test("a non-admin member email is treated as unmatched", async () => {
    const email = "plain-member@example.com";
    const userId = await createUser(email);
    await addMember(userId, 8107, ["User"]);
    await seedSubscription(8107, "sub_member");

    await declare({ email });

    expect(cancelCalls).toEqual([]);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(1);
  });

  test("no event payload carries the name, email or reason", async () => {
    const email = "pii-check@example.com";
    const userId = await createUser(email);
    await addMember(userId, 8108, ["TenantAdmin"]);
    await seedSubscription(8108, "sub_pii");
    await declare({ email, terminationKind: "extraordinary", reason: DECLARANT_REASON });
    await declare({
      email: "pii-unknown@example.com",
      terminationKind: "extraordinary",
      reason: DECLARANT_REASON,
    });

    const rows = (await asRawClient(stack.db).unsafe(
      `SELECT type, row_to_json(e)::text AS raw FROM kumiko_events e`,
    )) as { type: string; raw: string }[];
    expect(rows.length).toBeGreaterThan(0);
    const everything = rows.map((row) => row.raw).join("\n");
    expect(everything).toContain("contract-termination-requested");
    expect(everything).toContain("contract-termination-unmatched");
    // Name and reason appear in no stored event at all.
    expect(everything).not.toContain(DECLARANT_NAME);
    expect(everything).not.toContain(DECLARANT_REASON);
    // The email is legitimate in the seeded user and in the delivery
    // attempt audit rows (delivery's own recipient record); never elsewhere.
    const rest = rows
      .filter((row) => row.type !== "user.created" && row.type !== "delivery:event:attempt")
      .map((row) => row.raw)
      .join("\n");
    expect(rest).not.toContain("pii-check@");
    expect(rest).not.toContain("pii-unknown@");
  });

  test("the sixth request from one IP within the window is rejected", async () => {
    const ip = nextClientIp();
    for (let i = 0; i < 5; i += 1) {
      expect((await postDeclaration({ email: `ip-limit-${i}@example.com` }, ip)).status).toBe(200);
    }
    const sixth = await postDeclaration({ email: "ip-limit-5@example.com" }, ip);
    expect(sixth.status).toBe(429);
    expect(((await sixth.json()) as { error: { code: string } }).error.code).toBe("rate_limited");
    expect((await postDeclaration({ email: "limit@example.com" }, nextClientIp())).status).toBe(
      200,
    );
  });

  test("an authenticated caller cannot use the anonymous handler", async () => {
    const userId = await createUser("auth-caller@example.com");
    const caller = createTestUser({
      id: userId,
      tenantId: testTenantId(8109),
      roles: ["TenantAdmin"],
    });
    const error = await stack.http.writeErr(
      SubscriptionFoundationHandlers.requestContractTermination,
      declarationPayload({ email: "auth-caller@example.com" }),
      caller,
    );
    expect(error.httpStatus).toBe(403);
  });
});

describe("terminate-contract (account path)", () => {
  async function adminOf(tenantNumber: number, email: string, roles: string[]) {
    const userId = await createUser(email);
    return createTestUser({ id: userId, tenantId: testTenantId(tenantNumber), roles });
  }

  test("a TenantAdmin termination cancels at period end and mails the caller", async () => {
    const admin = await adminOf(8110, "admin-term@example.com", ["TenantAdmin"]);
    await seedSubscription(8110, "sub_account_term");

    const result = await stack.http.writeOk<{
      requestId: string;
      receivedAtIso: string;
      effectiveAtIso: string | null;
      providerCancel: string;
    }>(
      SubscriptionFoundationHandlers.terminateContract,
      { declarationType: "termination", terminationKind: "ordinary" },
      admin,
    );
    await stack.drainJobs();

    expect(result.providerCancel).toBe("period-end");
    expect(result.effectiveAtIso).toContain("2026-11-02");
    expect(cancelCalls).toEqual([
      { providerSubscriptionId: "sub_account_term", when: "period-end" },
    ]);
    expect(mailsTo("admin-term@example.com")).toHaveLength(1);
    expect(mailsTo("admin-term@example.com")[0]?.html).toContain(
      `Contract ends: ${CONTRACT_END_DATE_EN}`,
    );
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(0);
    const events = await eventsOf(
      subscriptionAggregateId(testTenantId(8110)),
      testTenantId(8110),
      CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
    );
    expect(events[0]?.payload).toMatchObject({ channel: "account", providerCancel: "period-end" });
  });

  test("a withdrawal cancels immediately and notifies the operator", async () => {
    const admin = await adminOf(8111, "admin-withdraw@example.com", ["TenantAdmin"]);
    await seedSubscription(8111, "sub_account_withdraw");

    const result = await stack.http.writeOk<{ providerCancel: string; effectiveAtIso: string }>(
      SubscriptionFoundationHandlers.terminateContract,
      { declarationType: "withdrawal", terminationKind: "ordinary" },
      admin,
    );
    await stack.drainJobs();

    expect(result.providerCancel).toBe("immediately");
    expect(cancelCalls).toEqual([
      { providerSubscriptionId: "sub_account_withdraw", when: "immediately" },
    ]);
    expect(mailsTo("admin-withdraw@example.com")).toHaveLength(1);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(1);
  });

  test("a withdrawal after the withdrawal period cancels at period end and tells the operator", async () => {
    const admin = await adminOf(8113, "admin-late@example.com", ["TenantAdmin"]);
    await seedSubscription(8113, "sub_account_late");
    clockOffsetDays = 15;

    const result = await stack.http.writeOk<{ providerCancel: string; effectiveAtIso: string }>(
      SubscriptionFoundationHandlers.terminateContract,
      { declarationType: "withdrawal", terminationKind: "ordinary" },
      admin,
    );
    await stack.drainJobs();

    expect(result.providerCancel).toBe("period-end");
    expect(result.effectiveAtIso).toContain("2026-11-02");
    expect(cancelCalls).toEqual([
      { providerSubscriptionId: "sub_account_late", when: "period-end" },
    ]);
    const notices = mailsTo(OPERATOR_EMAIL);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.html).toContain("Withdrawal after the withdrawal period");
  });

  test("a withdrawal on the last day of the withdrawal period still cancels immediately", async () => {
    const admin = await adminOf(8114, "admin-edge@example.com", ["TenantAdmin"]);
    await seedSubscription(8114, "sub_account_edge");
    clockOffsetDays = 13;

    const result = await stack.http.writeOk<{ providerCancel: string }>(
      SubscriptionFoundationHandlers.terminateContract,
      { declarationType: "withdrawal", terminationKind: "ordinary" },
      admin,
    );

    expect(result.providerCancel).toBe("immediately");
    expect(cancelCalls).toEqual([
      { providerSubscriptionId: "sub_account_edge", when: "immediately" },
    ]);
  });

  test("a user without a purchase role is denied and nothing is cancelled", async () => {
    const member = await adminOf(8112, "plain@example.com", ["User"]);
    await seedSubscription(8112, "sub_denied");

    const error = await stack.http.writeErr(
      SubscriptionFoundationHandlers.terminateContract,
      { declarationType: "termination", terminationKind: "ordinary" },
      member,
    );

    expect(error.httpStatus).toBe(403);
    expect(cancelCalls).toEqual([]);
  });
});

const TENANT_HOST = "tenant-a.example.com";
const APEX_HOST = "platform.example.com";
const HOST_TENANT_NUMBER = 8200;

const unflaggedAnonymousFeature = defineFeature("test-unflagged-anonymous", (r) => {
  r.writeHandler({
    name: "ping",
    schema: z.object({}).strict(),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 5, windowSeconds: 600 },
    handler: async () => ({ isSuccess: true as const, data: { pong: true } }),
  });
});
const UNFLAGGED_PING_QN = "test-unflagged-anonymous:write:ping";

// Reads the Host header on purpose: the pages re-enter /api/write, which
// only sees the headers the re-entry forwards.
function hostTenantResolver(c: { req: { header: (name: string) => string | undefined } }) {
  return c.req.header("host") === TENANT_HOST ? testTenantId(HOST_TENANT_NUMBER) : null;
}

function hostAnonymousAccess(): StackAnonymousAccess {
  return {
    tenantResolver: hostTenantResolver,
    resolverTrust: "authoritative",
    tenantExists: async (id) => id === testTenantId(HOST_TENANT_NUMBER),
  };
}

async function postConfirmForm(
  target: TestStack,
  path: string,
  email: string,
  headers: Record<string, string>,
  clientIp: string = nextClientIp(),
): Promise<Response> {
  return target.app.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body: new URLSearchParams({
        declarationType: "termination",
        terminationKind: "ordinary",
        name: DECLARANT_NAME,
        email,
        step: "confirm",
      }).toString(),
    },
    clientIp,
  );
}

async function getPage(target: TestStack, path: string, headers: Record<string, string>) {
  return target.app.request(path, { headers }, nextClientIp());
}

async function expectBothPagesServed(target: TestStack, headers: Record<string, string>) {
  for (const path of ["/legal/kuendigen", "/legal/cancel"]) {
    const res = await getPage(target, path, headers);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('name="email"');
  }
}

describe("record-contract-termination with a concurrent run of the same requestId", () => {
  test("a second run waits for the first one and neither calls the provider nor appends again", async () => {
    await seedSubscription(8120, "sub_concurrent_record");
    const requestId = generateId();
    const record = () =>
      stack.dispatcher.write(
        SubscriptionFoundationHandlers.recordContractTermination,
        {
          requestId,
          declarationType: "termination",
          terminationKind: "ordinary",
          channel: "public",
          when: "period-end",
        },
        createSystemUser(testTenantId(8120)),
      );

    // The first run stands at the provider, past its early idempotency check.
    const release = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    providerCancelHold = { released: release.promise, entered: () => entered.resolve() };
    const held = record();
    await entered.promise;

    // The second run waits for the per-tenant lock the first one holds, then finds the record.
    providerCancelHold = undefined;
    const second = record();
    release.resolve();
    expectSuccess(await held);
    expectSuccess(await second);
    await stack.drainJobs();
    expect(
      cancelCalls.filter((call) => call.providerSubscriptionId === "sub_concurrent_record"),
    ).toHaveLength(1);

    const events = await eventsOf(
      subscriptionAggregateId(testTenantId(8120)),
      testTenantId(8120),
      CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
    );
    expect(events).toHaveLength(1);
  });
});

describe("public declaration with custom purchase roles", () => {
  let roleStack: TestStack;

  beforeAll(async () => {
    roleStack = await createTerminationStack(
      { defaultTenantId: ANONYMOUS_TENANT },
      { catalog: { ...catalog, purchaseRoles: ["Billing"] } },
    );
  });

  afterAll(async () => {
    await roleStack.cleanup();
  });

  beforeEach(async () => {
    await resetStack(roleStack);
  });

  test("a member with the catalog's purchase role is matched, a TenantAdmin without it is not", async () => {
    const billing = "billing-role@example.com";
    const billingUser = await createUser(billing, roleStack);
    await addMember(billingUser, 8120, ["Billing"], roleStack);
    await seedSubscription(8120, "sub_billing_role", roleStack);
    const tenantAdmin = "tenant-admin-only@example.com";
    const adminUser = await createUser(tenantAdmin, roleStack);
    await addMember(adminUser, 8121, ["TenantAdmin"], roleStack);
    await seedSubscription(8121, "sub_admin_only", roleStack);

    await declare({ email: billing }, roleStack);
    await declare({ email: tenantAdmin }, roleStack);

    expect(cancelCalls).toEqual([
      { providerSubscriptionId: "sub_billing_role", when: "period-end" },
    ]);
  });
});

describe("public pages on a host-resolved tenant", () => {
  let hostStack: TestStack;

  beforeAll(async () => {
    hostStack = await createTerminationStack(hostAnonymousAccess(), {
      extraFeatures: [unflaggedAnonymousFeature],
    });
  });

  afterAll(async () => {
    await hostStack.cleanup();
  });

  beforeEach(async () => {
    await resetStack(hostStack);
  });

  test("the confirm POST on a tenant host records the declaration and cancels via the job", async () => {
    const email = "host-matched@example.com";
    const userId = await createUser(email, hostStack);
    await addMember(userId, HOST_TENANT_NUMBER, ["TenantAdmin"], hostStack);
    await seedSubscription(HOST_TENANT_NUMBER, "sub_host", hostStack);
    const headers = { host: TENANT_HOST };
    await expectBothPagesServed(hostStack, headers);

    const res = await postConfirmForm(hostStack, "/legal/kuendigen", email, headers);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Deine Erklärung ist eingegangen");
    expect(html).toContain('data-kumiko-page-step="result"');
    const requestId = WRITE_REQUEST_ID_PATTERN.exec(html)?.[0] ?? "";
    await hostStack.drainJobs();

    const aggregateId = subscriptionAggregateId(testTenantId(HOST_TENANT_NUMBER));
    const declared = await eventsOf(
      aggregateId,
      testTenantId(HOST_TENANT_NUMBER),
      CONTRACT_TERMINATION_DECLARED_EVENT_QN,
      hostStack,
    );
    expect(declared.map((e) => e.payload)).toEqual([
      {
        requestId,
        declarationType: "termination",
        terminationKind: "ordinary",
        receivedAtIso: expect.any(String),
        locale: "de",
        revocationTokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
    const recorded = await eventsOf(
      aggregateId,
      testTenantId(HOST_TENANT_NUMBER),
      CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
      hostStack,
    );
    expect(recorded[0]?.payload).toMatchObject({
      requestId,
      channel: "public",
      providerCancel: "period-end",
    });
    expect(cancelCalls).toEqual([{ providerSubscriptionId: "sub_host", when: "period-end" }]);
    expect(mailsTo(email)).toHaveLength(1);
  });

  test("the revoke handler also runs on a host that resolves no tenant, the receipt link may point there", async () => {
    const res = await postRevocationWrite(hostStack, { host: APEX_HOST });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { outcome: string } }).data.outcome).toBe("invalid");
  });

  test("a host that resolves no tenant still answers tenant_required, on the page and on /api/write", async () => {
    const email = "host-unknown@example.com";
    const page = await postConfirmForm(hostStack, "/legal/kuendigen", email, { host: APEX_HOST });
    expect(page.status).toBe(400);
    expect(await page.text()).not.toContain("Deine Erklärung ist eingegangen");

    const direct = await postDeclaration({ email }, nextClientIp(), hostStack, { host: APEX_HOST });
    expect(direct.status).toBe(400);
    expect(((await direct.json()) as { error: { code: string } }).error.code).toBe(
      "tenant_required",
    );
  });
});

describe("public pages in platform mode on a host that resolves no tenant", () => {
  let platformStack: TestStack;
  const apex = { host: APEX_HOST };

  beforeAll(async () => {
    platformStack = await createTerminationStack(hostAnonymousAccess(), {
      terminationScope: "platform",
      extraFeatures: [unflaggedAnonymousFeature],
    });
  });

  afterAll(async () => {
    await platformStack.cleanup();
  });

  beforeEach(async () => {
    await resetStack(platformStack);
  });

  test("the revoke handler runs on the platform host and answers an unknown link with the generic invalid", async () => {
    const res = await postRevocationWrite(platformStack, apex);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { outcome: string } }).data.outcome).toBe("invalid");
  });

  test("both pages are served on the platform host", async () => {
    await expectBothPagesServed(platformStack, apex);
  });

  test("a matched TenantAdmin email is recorded on that tenant and cancelled by the job", async () => {
    const email = "platform-matched@example.com";
    const userId = await createUser(email, platformStack);
    await addMember(userId, 8201, ["TenantAdmin"], platformStack);
    await seedSubscription(8201, "sub_platform", platformStack);

    const res = await postConfirmForm(platformStack, "/legal/cancel", email, apex);
    expect(res.status).toBe(200);
    const requestId = WRITE_REQUEST_ID_PATTERN.exec(await res.text())?.[0] ?? "";
    await platformStack.drainJobs();

    const recorded = await eventsOf(
      subscriptionAggregateId(testTenantId(8201)),
      testTenantId(8201),
      CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
      platformStack,
    );
    expect(recorded[0]?.payload).toMatchObject({
      requestId,
      channel: "public",
      providerCancel: "period-end",
    });
    expect(cancelCalls).toEqual([{ providerSubscriptionId: "sub_platform", when: "period-end" }]);
    expect(mailsTo(email)).toHaveLength(1);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(0);
  });

  test("unknown and ambiguous emails get the same response as a match and are recorded as unmatched", async () => {
    const matchedEmail = "platform-twin@example.com";
    const matchedUser = await createUser(matchedEmail, platformStack);
    await addMember(matchedUser, 8202, ["TenantAdmin"], platformStack);
    await seedSubscription(8202, "sub_platform_twin", platformStack);
    const ambiguousEmail = "platform-ambiguous@example.com";
    const ambiguousUser = await createUser(ambiguousEmail, platformStack);
    await addMember(ambiguousUser, 8203, ["TenantAdmin"], platformStack);
    await addMember(ambiguousUser, 8204, ["TenantAdmin"], platformStack);
    await seedSubscription(8203, "sub_platform_amb_a", platformStack);
    await seedSubscription(8204, "sub_platform_amb_b", platformStack);
    const unknownEmail = "platform-nobody@example.com";

    const responses = [];
    for (const email of [matchedEmail, unknownEmail, ambiguousEmail]) {
      const res = await postConfirmForm(platformStack, "/legal/kuendigen", email, apex);
      const html = await res.text();
      const requestId = WRITE_REQUEST_ID_PATTERN.exec(html)?.[0] ?? "";
      const receivedAtIso = /Eingegangen am: <strong>([^<]+)<\/strong>/.exec(html)?.[1] ?? "";
      responses.push({
        status: res.status,
        requestId,
        normalized: html.replaceAll(requestId, "<REQUEST_ID>").replace(receivedAtIso, "<AT>"),
      });
    }
    await platformStack.drainJobs();

    const [matched, unknown, ambiguous] = responses;
    expect(matched?.status).toBe(200);
    expect(unknown?.status).toBe(matched?.status);
    expect(ambiguous?.status).toBe(matched?.status);
    expect(unknown?.normalized).toBe(matched?.normalized);
    expect(ambiguous?.normalized).toBe(matched?.normalized);

    for (const [response, matchResult] of [
      [unknown, "none"],
      [ambiguous, "ambiguous"],
    ] as const) {
      const events = await eventsOf(
        terminationUnmatchedAggregateId(response?.requestId ?? ""),
        SYSTEM_TENANT_ID,
        CONTRACT_TERMINATION_UNMATCHED_EVENT_QN,
        platformStack,
      );
      expect(events[0]?.payload).toMatchObject({ matchResult });
    }
    expect(cancelCalls).toEqual([
      { providerSubscriptionId: "sub_platform_twin", when: "period-end" },
    ]);
    expect(mailsTo(unknownEmail)).toHaveLength(1);
    expect(mailsTo(ambiguousEmail)).toHaveLength(1);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(2);
  });

  test("an ambient tenant cookie on the platform host does not block the declaration", async () => {
    const email = "platform-cookie@example.com";
    const userId = await createUser(email, platformStack);
    await addMember(userId, 8205, ["TenantAdmin"], platformStack);
    await seedSubscription(8205, "sub_platform_cookie", platformStack);

    const res = await postConfirmForm(platformStack, "/legal/kuendigen", email, {
      ...apex,
      cookie: `kumiko_tenant=${testTenantId(8299)}`,
    });
    expect(res.status).toBe(200);
    await platformStack.drainJobs();

    expect(cancelCalls).toEqual([
      { providerSubscriptionId: "sub_platform_cookie", when: "period-end" },
    ]);
    expect(mailsTo(email)).toHaveLength(1);
  });

  test("the sixth confirm from one IP on the platform host gets the friendly 429 page", async () => {
    const ip = nextClientIp();
    for (let i = 0; i < 5; i += 1) {
      const ok = await postConfirmForm(
        platformStack,
        "/legal/cancel",
        `ip-limit-${i}@example.com`,
        apex,
        ip,
      );
      expect(ok.status).toBe(200);
    }
    const limited = await postConfirmForm(
      platformStack,
      "/legal/cancel",
      "ip-limit-5@example.com",
      apex,
      ip,
    );
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain("Too many requests");
  });

  test("a client-supplied tenant on the platform host does not open the exemption", async () => {
    const res = await postDeclaration({ email: "x@example.com" }, nextClientIp(), platformStack, {
      ...apex,
      "x-tenant": testTenantId(8299),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("tenant_required");
  });

  test("an unflagged anonymous handler still answers tenant_required there", async () => {
    const res = await platformStack.app.request(
      "/api/write",
      {
        method: "POST",
        headers: { "content-type": "application/json", ...apex },
        body: JSON.stringify({ type: UNFLAGGED_PING_QN, payload: {} }),
      },
      nextClientIp(),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("tenant_required");
  });

  test("/api/batch with the flagged command still answers tenant_required", async () => {
    const res = await platformStack.app.request(
      "/api/batch",
      {
        method: "POST",
        headers: { "content-type": "application/json", ...apex },
        body: JSON.stringify({
          commands: [
            {
              type: SubscriptionFoundationHandlers.requestContractTermination,
              payload: declarationPayload({ email: "batch@example.com" }),
            },
          ],
        }),
      },
      nextClientIp(),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("tenant_required");
  });
});

const LAYOUT_MARKER = "<!--test-layout-->";
const CUSTOM_PATHS = { de: "/legal/kuendigen/", en: "/termination" } as const;

function echoLayout(opts: {
  readonly title: string;
  readonly bodyHtml: string;
  readonly lang: string;
  readonly slug?: string;
  readonly alternates?: Readonly<Record<string, string>>;
}): string {
  return `${LAYOUT_MARKER}<html data-lang="${opts.lang}" data-slug="${opts.slug}" data-alternates='${JSON.stringify(opts.alternates)}'><body>${opts.bodyHtml}</body></html>`;
}

describe("wrapLayout and slash redirects with custom paths", () => {
  let layoutStack: TestStack;
  let defaultLayoutStack: TestStack;
  const tenantHost = { host: TENANT_HOST };

  beforeAll(async () => {
    layoutStack = await createTerminationStack(hostAnonymousAccess(), {
      extraFeatures: [unflaggedAnonymousFeature],
      terminationRoutes: createContractTerminationRoutes({
        paths: CUSTOM_PATHS,
        wrapLayout: echoLayout,
      }),
    });
    defaultLayoutStack = await createTerminationStack(hostAnonymousAccess(), {
      extraFeatures: [unflaggedAnonymousFeature],
      terminationRoutes: createContractTerminationRoutes({ paths: CUSTOM_PATHS }),
    });
  });

  afterAll(async () => {
    await layoutStack.cleanup();
    await defaultLayoutStack.cleanup();
  });

  beforeEach(async () => {
    await resetStack(layoutStack);
    await resetStack(defaultLayoutStack);
  });

  async function postStep(
    target: TestStack,
    path: string,
    step: string,
    email: string,
    headers: Record<string, string>,
    clientIp: string = nextClientIp(),
  ): Promise<Response> {
    return await target.app.request(
      path,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
        body: new URLSearchParams({
          declarationType: "termination",
          terminationKind: "ordinary",
          name: DECLARANT_NAME,
          email,
          step,
        }).toString(),
      },
      clientIp,
    );
  }

  function expectInLayout(html: string, lang: string): void {
    expect(html).toStartWith(LAYOUT_MARKER);
    expect(html).toContain(`data-lang="${lang}"`);
    expect(html).toContain('data-slug="contract-termination"');
    expect(html).toContain(`data-alternates='${JSON.stringify(CUSTOM_PATHS)}'`);
    expect(html).toContain('<div data-kumiko-page="contract-termination" data-kumiko-page-step="');
  }

  test("form, review, result, 429 and error pages render inside the layout", async () => {
    const form = await getPage(layoutStack, "/legal/kuendigen/", tenantHost);
    expect(form.status).toBe(200);
    const formHtml = await form.text();
    expectInLayout(formHtml, "de");
    expect(formHtml).toContain('data-kumiko-form="contract-termination"');
    expect(formHtml).toContain('data-kumiko-page-step="form"');
    expect(formHtml).toContain('data-kumiko-field-group="email"');

    const review = await postStep(
      layoutStack,
      "/termination",
      "review",
      "layout@example.com",
      tenantHost,
    );
    expect(review.status).toBe(200);
    const reviewHtml = await review.text();
    expectInLayout(reviewHtml, "en");
    expect(reviewHtml).toContain("data-kumiko-review-table");
    expect(reviewHtml).toContain('data-kumiko-page-step="review"');
    expect(reviewHtml).toContain('data-kumiko-button="confirm"');

    const result = await postStep(
      layoutStack,
      "/legal/kuendigen/",
      "confirm",
      "layout@example.com",
      tenantHost,
    );
    expect(result.status).toBe(200);
    const resultHtml = await result.text();
    expectInLayout(resultHtml, "de");
    expect(resultHtml).toContain('data-kumiko-page-step="result"');

    const ip = nextClientIp();
    for (let i = 0; i < 5; i += 1) {
      const ok = await postStep(
        layoutStack,
        "/termination",
        "confirm",
        `layout-limit-${i}@example.com`,
        tenantHost,
        ip,
      );
      expect(ok.status).toBe(200);
    }
    const limited = await postStep(
      layoutStack,
      "/termination",
      "confirm",
      "layout-limit-5@example.com",
      tenantHost,
      ip,
    );
    expect(limited.status).toBe(429);
    expectInLayout(await limited.text(), "en");

    const failed = await postStep(
      layoutStack,
      "/legal/kuendigen/",
      "confirm",
      "layout-error@example.com",
      { host: APEX_HOST },
    );
    expect(failed.status).toBe(400);
    expectInLayout(await failed.text(), "de");
  });

  test("the page headers are identical with and without wrapLayout", async () => {
    const withLayout = await getPage(layoutStack, "/termination", tenantHost);
    const withoutLayout = await getPage(defaultLayoutStack, "/termination", tenantHost);
    expect(withLayout.status).toBe(200);
    expect(withoutLayout.status).toBe(200);
    expect(withoutLayout.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(withLayout.headers.get("x-frame-options")).toBe("DENY");
    expect(withLayout.headers.get("cache-control")).toBe("no-store");
    for (const name of [
      "content-security-policy",
      "x-frame-options",
      "cache-control",
      "content-type",
    ]) {
      expect(withLayout.headers.get(name)).toBe(withoutLayout.headers.get(name));
    }
    expect(await withoutLayout.text()).not.toContain(LAYOUT_MARKER);
  });

  test("the slash form is derived from custom paths in both directions", async () => {
    for (const method of ["GET", "HEAD"]) {
      const noSlash = await layoutStack.app.request(
        "/legal/kuendigen",
        { method, headers: tenantHost },
        nextClientIp(),
      );
      expect(noSlash.status).toBe(301);
      expect(noSlash.headers.get("location")).toBe("/legal/kuendigen/");
      const withSlash = await layoutStack.app.request(
        "/termination/?x=1",
        { method, headers: tenantHost },
        nextClientIp(),
      );
      expect(withSlash.status).toBe(301);
      expect(withSlash.headers.get("location")).toBe("/termination?x=1");
    }
  });
});
