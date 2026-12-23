// § 312k contract termination: anonymous declarations through real
// HTTP (/api/write and the public pages), the account path through
// /api/write with a session, provider cancel recorded by a mock plugin, mails
// captured by the in-memory email transport after the job cascade drained.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asRawClient, withEsMaintenance } from "@cosmicdrift/kumiko-framework/db";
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
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { createInMemoryTransport } from "../../channel-email/index.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { templateResourcesTable } from "../../template-resolver/table.ts";
import { TEXT_BLOCK_KIND } from "../../template-resolver/web/constants.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { UserHandlers } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { subscriptionAggregateId, terminationUnmatchedAggregateId } from "../aggregate-id.ts";
import { createContractTerminationRoutes } from "../consumer-protection/termination-pages.ts";
import {
  CONTRACT_TERMINATION_DECLARED_EVENT_QN,
  CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
  CONTRACT_TERMINATION_UNMATCHED_EVENT_QN,
} from "../events.ts";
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
import { normalizedReceipt, REVOKE_LINK_PARAGRAPH } from "./termination-receipt.ts";
import { createTerminationTestStack, type StackAnonymousAccess } from "./termination-stack.ts";

const PROVIDER = "mock-termination-provider";
const TERMS_SLUG = "billing-terms";
const ANONYMOUS_TENANT = testTenantId(8100);
const OPERATOR_EMAIL = "billing@example.com";
const DECLARANT_NAME = "Zebra Quirkmann";
const DECLARANT_REASON = "reason-needle-4711";
const WRITE_REQUEST_ID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const RECEIVED = "Deine Erklärung ist eingegangen";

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
  return createTerminationTestStack({
    emailTransport,
    consumerProtection: {
      ...consumerProtection,
      ...(stackOptions.terminationScope !== undefined && {
        terminationScope: stackOptions.terminationScope,
      }),
    },
    catalog: stackOptions.catalog ?? catalog,
    now: () => Temporal.Now.instant().add({ hours: clockOffsetDays * 24 }),
    extraFeatures: [mockProviderFeature, ...(stackOptions.extraFeatures ?? [])],
    routes: [
      createSubscriptionWebhookRoute(),
      ...(stackOptions.terminationRoutes ?? createContractTerminationRoutes()),
    ],
    anonymousAccess,
    queueNameSuffix: "contract-termination",
  });
}

beforeAll(async () => {
  stack = await createTerminationStack({ defaultTenantId: ANONYMOUS_TENANT });
});

afterAll(async () => {
  await stack.cleanup();
});

async function resetStack(target: TestStack): Promise<void> {
  await withEsMaintenance(target.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE kumiko_events, read_subscriptions, read_payments CASCADE`),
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

type Caller = {
  readonly target?: TestStack;
  readonly headers?: Record<string, string>;
  readonly ip?: string;
};

async function post(path: string, contentType: string, body: string, caller: Caller) {
  const { target = stack, headers = {}, ip = nextClientIp() } = caller;
  const init = { method: "POST", headers: { "content-type": contentType, ...headers }, body };
  return target.app.request(path, init, ip);
}
const postJson = (path: string, body: object, caller: Caller = {}) =>
  post(path, "application/json", JSON.stringify(body), caller);
const postForm = (path: string, fields: Record<string, string>, caller: Caller = {}) =>
  post(path, "application/x-www-form-urlencoded", new URLSearchParams(fields).toString(), caller);
const getPage = async (target: TestStack, path: string, headers: Record<string, string>) =>
  target.app.request(path, { headers }, nextClientIp());

const formFields = (email: string, step = "confirm") => ({
  declarationType: "termination",
  terminationKind: "ordinary",
  name: DECLARANT_NAME,
  email,
  step,
});

async function sixthAfterFiveAccepted(
  send: (email: string, ip: string) => Promise<Response>,
  prefix = "ip-limit",
): Promise<Response> {
  const ip = nextClientIp();
  for (let i = 0; i < 5; i += 1) {
    // A distinct address per request: the per-recipient limit (3/day) would
    // otherwise trip before the per-IP one under test.
    expect((await send(`${prefix}-${i}@example.com`, ip)).status).toBe(200);
  }
  return send(`${prefix}-5@example.com`, ip);
}

async function expectApiError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ error: { code } });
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

// One user, a member of each listed tenant, each tenant with its own subscription.
async function subscriber(
  email: string,
  subscriptions: readonly (readonly [number, string])[],
  { target = stack, roles = ["TenantAdmin"] }: { target?: TestStack; roles?: string[] } = {},
): Promise<void> {
  const userId = await createUser(email, target);
  for (const [tenantNumber] of subscriptions) {
    await addMember(userId, tenantNumber, roles, target);
  }
  for (const [tenantNumber, subscriptionId] of subscriptions) {
    await seedSubscription(tenantNumber, subscriptionId, target);
  }
}

type DeclarationInput = {
  readonly email: string;
  readonly declarationType?: "termination" | "withdrawal";
  readonly terminationKind?: "ordinary" | "extraordinary";
  readonly reason?: string;
};

function declarationPayload(input: DeclarationInput) {
  return {
    declarationType: input.declarationType ?? "termination",
    terminationKind: input.terminationKind ?? "ordinary",
    name: DECLARANT_NAME,
    email: input.email,
    locale: "de",
    ...(input.reason !== undefined && { reason: input.reason }),
  };
}

const declarationCommand = (input: DeclarationInput) => ({
  type: SubscriptionFoundationHandlers.requestContractTermination,
  payload: declarationPayload(input),
});

const postDeclaration = (input: DeclarationInput, caller: Caller = {}) =>
  postJson("/api/write", declarationCommand(input), caller);

const postRevocationWrite = (target: TestStack, headers: Record<string, string>) =>
  postJson(
    "/api/write",
    {
      type: SubscriptionFoundationHandlers.revokeContractTermination,
      payload: { requestId: generateId(), token: "unknown", tenantId: generateId() },
    },
    { target, headers },
  );

type DeclarationReceipt = { readonly requestId: string; readonly receivedAtIso: string };

async function declare(
  input: DeclarationInput,
  target: TestStack = stack,
): Promise<DeclarationReceipt> {
  const res = await postDeclaration(input, { target });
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

const contractEvents = (
  tenantNumber: number,
  target: TestStack = stack,
  type: string = CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
) => {
  const tenantId = testTenantId(tenantNumber);
  return eventsOf(subscriptionAggregateId(tenantId), tenantId, type, target);
};

const unmatchedEvents = (requestId: string, target: TestStack = stack) =>
  eventsOf(
    terminationUnmatchedAggregateId(requestId),
    SYSTEM_TENANT_ID,
    CONTRACT_TERMINATION_UNMATCHED_EVENT_QN,
    target,
  );

const mailsTo = (address: string) => emailTransport.sent.filter((mail) => mail.to === address);

function expectCancelled(providerSubscriptionId: string, when = "period-end"): void {
  expect(cancelCalls).toEqual([{ providerSubscriptionId, when }]);
}

function holdProviderCancel() {
  const release = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const hold = { wasEntered: false, entered: entered.promise, release: () => release.resolve() };
  providerCancelHold = {
    released: release.promise,
    entered: () => {
      hold.wasEntered = true;
      entered.resolve();
    },
  };
  return hold;
}

describe("public pages", () => {
  test.each([
    ["/legal/kuendigen", "Vertrag kündigen oder widerrufen", "Jetzt kündigen"],
    ["/legal/cancel", "Terminate or withdraw from your contract", "Cancel now"],
  ])("GET %s without a token serves the form with framing denied", async (path, title) => {
    const res = await getPage(stack, path, {});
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
  });

  const hostileFields = {
    declarationType: "termination",
    terminationKind: "extraordinary",
    name: "<script>alert(1)</script>",
    email: "page@example.com",
    customerReference: '"><img src=x onerror=alert(2)>',
    reason: "<script>alert(3)</script> because",
  };

  test("review step echoes the values escaped and offers the confirm button", async () => {
    const res = await postForm("/legal/cancel", { ...hostileFields, step: "review" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Cancel now");
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
  });

  test("invalid input returns the form again with messages and no declaration", async () => {
    const fields = { ...hostileFields, reason: "", email: "not-an-email", step: "review" };
    const res = await postForm("/legal/kuendigen", fields);
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("Bitte gib eine gültige E-Mail-Adresse an.");
    expect(html).toContain("außerordentlichen Kündigung ist eine Begründung nötig");
    expect(html).not.toContain("<script>alert");
  });

  test("confirm step submits the declaration and shows time of receipt and request id", async () => {
    const res = await postForm("/legal/kuendigen", { ...hostileFields, step: "confirm" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(WRITE_REQUEST_ID_PATTERN.exec(html)?.[0]).toBeDefined();
    expect(html).toContain(RECEIVED);
    expect(html).toMatch(/Eingegangen am: <strong>[^<]+\d{2}:\d{2}:\d{2}/);
    await stack.drainJobs();
    expect(mailsTo("page@example.com")).toHaveLength(1);
    expect(mailsTo("page@example.com")[0]?.html ?? "").not.toContain("alert(1)");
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
      const slashPost = await postForm("/legal/kuendigen/", {});
      expect(slashPost.status).not.toBe(200);
      expect(slashPost.status).not.toBe(301);
      const configured = await postForm(to.split("?")[0] ?? to, {
        ...hostileFields,
        step: "review",
      });
      expect(configured.status).toBe(200);
    },
  );

  test("the sixth confirm from one IP gets a friendly 429 page", async () => {
    const limited = await sixthAfterFiveAccepted((email, ip) =>
      postForm("/legal/cancel", { ...hostileFields, email, step: "confirm" }, { ip }),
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
    await subscriber(email, [[8101, "sub_matched"]]);

    const receipt = await declare({ email });

    expectCancelled("sub_matched");
    const events = await contractEvents(8101);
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
    const receiptHtml = mails[0]?.html ?? "";
    expect(receiptHtml).not.toContain(DECLARANT_NAME);
    expect(receiptHtml).toContain(receipt.requestId);
    expect(receiptHtml.indexOf("Hallo,")).toBeGreaterThan(-1);
    expect(receiptHtml.indexOf("Hallo,")).toBeLessThan(receiptHtml.indexOf("wir bestätigen"));
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(0);
  });

  test("unknown and ambiguous emails answer and mail the receipt exactly like a match", async () => {
    const matchedEmail = "matched-twin@example.com";
    await subscriber(matchedEmail, [[8102, "sub_twin"]]);
    const ambiguousEmail = "ambiguous@example.com";
    await subscriber(ambiguousEmail, [
      [8103, "sub_amb_a"],
      [8104, "sub_amb_b"],
    ]);
    const unknownEmail = "nobody@example.com";

    const matched = await declare({ email: matchedEmail });
    const unknown = await declare({ email: unknownEmail });
    const ambiguous = await declare({ email: ambiguousEmail });

    const matchedMail = mailsTo(matchedEmail)[0];
    expect(matchedMail?.html).toMatch(REVOKE_LINK_PARAGRAPH);
    const expected = normalizedReceipt(matchedMail?.html ?? "", matched, matchedEmail);
    for (const [receipt, email] of [
      [unknown, unknownEmail],
      [ambiguous, ambiguousEmail],
    ] as const) {
      expect(Object.keys(receipt).sort()).toEqual(Object.keys(matched).sort());
      const mail = mailsTo(email)[0];
      expect(matchedMail && mail).toBeTruthy();
      expect(mail?.html).not.toContain("zuruecknehmen");
      expect(normalizedReceipt(mail?.html ?? "", receipt, email)).toBe(expected);
      expect(mail?.subject).toBe(matchedMail?.subject);
    }

    expect((await unmatchedEvents(unknown.requestId)).map((e) => e.payload)).toEqual([
      {
        requestId: unknown.requestId,
        declarationType: "termination",
        terminationKind: "ordinary",
        channel: "public",
        receivedAtIso: unknown.receivedAtIso,
        matchResult: "none",
      },
    ]);
    const ambiguousEvents = await unmatchedEvents(ambiguous.requestId);
    expect(ambiguousEvents[0]?.payload).toMatchObject({ matchResult: "ambiguous" });

    expectCancelled("sub_twin");
    const operatorMails = mailsTo(OPERATOR_EMAIL);
    expect(operatorMails).toHaveLength(2);
    const operatorHtml = operatorMails.map((m) => m.html).join("\n");
    expect(operatorHtml).toContain(unknown.requestId);
    expect(operatorHtml).toContain(DECLARANT_NAME);
  });

  test("a matched declaration is answered without waiting for the provider cancel", async () => {
    const email = "slow-provider@example.com";
    await subscriber(email, [[8111, "sub_slow_provider"]]);
    const hold = holdProviderCancel();

    let matchedAnswered = false;
    const matched = postDeclaration({ email }).then((res) => {
      matchedAnswered = true;
      return res;
    });
    const unmatched = await postDeclaration({ email: "nobody-slow@example.com" });
    expect(unmatched.status).toBe(200);
    // Either the matched answer arrives, or the provider call is reached while the
    // answer is still pending; the latter makes the answer time depend on the match.
    await Promise.race([matched, hold.entered]);
    const answeredBeforeProviderReturned = matchedAnswered;
    hold.release();
    expect((await matched).status).toBe(200);
    await stack.drainJobs();

    expect(answeredBeforeProviderReturned).toBe(true);
    expect(hold.wasEntered).toBe(true);
    expectCancelled("sub_slow_provider");
  });

  test("a public withdrawal records and notifies the operator but never calls the provider", async () => {
    const email = "withdrawer@example.com";
    await subscriber(email, [[8105, "sub_withdraw"]]);

    const receipt = await declare({ email, declarationType: "withdrawal" });

    expect(cancelCalls).toEqual([]);
    expect((await contractEvents(8105))[0]?.payload).toMatchObject({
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
    await subscriber(email, [[8106, "sub_error"]]);
    providerCancelFails = true;

    await declare({ email });

    const payload = (await contractEvents(8106))[0]?.payload;
    expect(payload).toMatchObject({ providerCancel: "none", effectiveAtIso: null });
    expect(mailsTo(email)).toHaveLength(1);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(1);
  });

  test("a non-admin member email is treated as unmatched", async () => {
    const email = "plain-member@example.com";
    await subscriber(email, [[8107, "sub_member"]], { roles: ["User"] });

    await declare({ email });

    expect(cancelCalls).toEqual([]);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(1);
  });

  test("no event payload carries the name, email or reason", async () => {
    const email = "pii-check@example.com";
    await subscriber(email, [[8108, "sub_pii"]]);
    const extraordinary = { terminationKind: "extraordinary", reason: DECLARANT_REASON } as const;
    await declare({ email, ...extraordinary });
    await declare({ email: "pii-unknown@example.com", ...extraordinary });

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
    const sixth = await sixthAfterFiveAccepted((email, ip) => postDeclaration({ email }, { ip }));
    await expectApiError(sixth, 429, "rate_limited");
    expect((await postDeclaration({ email: "limit@example.com" })).status).toBe(200);
  });

  test("an authenticated caller cannot use the anonymous handler", async () => {
    const userId = await createUser("auth-caller@example.com");
    const tenantId = testTenantId(8109);
    const caller = createTestUser({ id: userId, tenantId, roles: ["TenantAdmin"] });
    const error = await stack.http.writeErr(
      SubscriptionFoundationHandlers.requestContractTermination,
      declarationPayload({ email: "auth-caller@example.com" }),
      caller,
    );
    expect(error.httpStatus).toBe(403);
  });
});

describe("terminate-contract (account path)", () => {
  async function memberOf(tenantNumber: number, email: string, sub: string, role = "TenantAdmin") {
    const userId = await createUser(email);
    const tenantId = testTenantId(tenantNumber);
    const user = createTestUser({ id: userId, tenantId, roles: [role] });
    await seedSubscription(tenantNumber, sub);
    return user;
  }

  const input = (declarationType: "termination" | "withdrawal") => ({
    declarationType,
    terminationKind: "ordinary",
  });

  const terminate = (
    declarationType: "termination" | "withdrawal",
    user: ReturnType<typeof createTestUser>,
  ) =>
    stack.http.writeOk<{ providerCancel: string; effectiveAtIso: string | null }>(
      SubscriptionFoundationHandlers.terminateContract,
      input(declarationType),
      user,
    );

  test("a TenantAdmin termination cancels at period end and mails the caller", async () => {
    const admin = await memberOf(8110, "admin-term@example.com", "sub_account_term");

    const result = await terminate("termination", admin);
    await stack.drainJobs();

    expect(result.providerCancel).toBe("period-end");
    expect(result.effectiveAtIso).toContain("2026-11-02");
    expectCancelled("sub_account_term");
    expect(mailsTo("admin-term@example.com")).toHaveLength(1);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(0);
    const events = await contractEvents(8110);
    expect(events[0]?.payload).toMatchObject({ channel: "account", providerCancel: "period-end" });
  });

  test("a withdrawal cancels immediately and notifies the operator", async () => {
    const admin = await memberOf(8111, "admin-withdraw@example.com", "sub_account_withdraw");

    const result = await terminate("withdrawal", admin);
    await stack.drainJobs();

    expect(result.providerCancel).toBe("immediately");
    expectCancelled("sub_account_withdraw", "immediately");
    expect(mailsTo("admin-withdraw@example.com")).toHaveLength(1);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(1);
  });

  test("a withdrawal after the withdrawal period cancels at period end and tells the operator", async () => {
    const admin = await memberOf(8113, "admin-late@example.com", "sub_account_late");
    clockOffsetDays = 15;

    const result = await terminate("withdrawal", admin);
    await stack.drainJobs();

    expect(result.providerCancel).toBe("period-end");
    expect(result.effectiveAtIso).toContain("2026-11-02");
    expectCancelled("sub_account_late");
    const notices = mailsTo(OPERATOR_EMAIL);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.html).toContain("Withdrawal after the withdrawal period");
  });

  test("a withdrawal on the last day of the withdrawal period still cancels immediately", async () => {
    const admin = await memberOf(8114, "admin-edge@example.com", "sub_account_edge");
    clockOffsetDays = 13;

    expect((await terminate("withdrawal", admin)).providerCancel).toBe("immediately");
    expectCancelled("sub_account_edge", "immediately");
  });

  test("a user without a purchase role is denied and nothing is cancelled", async () => {
    const member = await memberOf(8112, "plain@example.com", "sub_denied", "User");

    const error = await stack.http.writeErr(
      SubscriptionFoundationHandlers.terminateContract,
      input("termination"),
      member,
    );

    expect(error.httpStatus).toBe(403);
    expect(cancelCalls).toEqual([]);
  });
});

const TENANT_HOST = "tenant-a.example.com";
const APEX_HOST = "platform.example.com";
const HOST_TENANT_NUMBER = 8200;
const tenantHost = { host: TENANT_HOST };
const apex = { host: APEX_HOST };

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

// An extra stack owned by the enclosing describe block.
function suiteStack(
  anonymousAccess: StackAnonymousAccess,
  options: TerminationStackOptions,
): () => TestStack {
  let owned: TestStack;
  beforeAll(async () => {
    owned = await createTerminationStack(anonymousAccess, options);
  });
  afterAll(async () => {
    await owned.cleanup();
  });
  beforeEach(async () => {
    await resetStack(owned);
  });
  return () => owned;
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
    const hold = holdProviderCancel();
    const held = record();
    await hold.entered;

    // The second run waits for the per-tenant lock the first one holds, then finds the record.
    providerCancelHold = undefined;
    const second = record();
    hold.release();
    expectSuccess(await held);
    expectSuccess(await second);
    await stack.drainJobs();
    expect(
      cancelCalls.filter((call) => call.providerSubscriptionId === "sub_concurrent_record"),
    ).toHaveLength(1);
    expect(await contractEvents(8120)).toHaveLength(1);
  });
});

describe("public declaration with custom purchase roles", () => {
  const roleStack = suiteStack(
    { defaultTenantId: ANONYMOUS_TENANT },
    { catalog: { ...catalog, purchaseRoles: ["Billing"] } },
  );

  test("a member with the catalog's purchase role is matched, a TenantAdmin without it is not", async () => {
    const target = roleStack();
    const billing = "billing-role@example.com";
    await subscriber(billing, [[8120, "sub_billing_role"]], { target, roles: ["Billing"] });
    const tenantAdmin = "tenant-admin-only@example.com";
    await subscriber(tenantAdmin, [[8121, "sub_admin_only"]], { target });

    await declare({ email: billing }, target);
    await declare({ email: tenantAdmin }, target);

    expectCancelled("sub_billing_role");
  });
});

describe("public pages on a host-resolved tenant", () => {
  const hostStack = suiteStack(hostAnonymousAccess(), {
    extraFeatures: [unflaggedAnonymousFeature],
  });

  test("the confirm POST on a tenant host records the declaration and cancels via the job", async () => {
    const target = hostStack();
    const email = "host-matched@example.com";
    await subscriber(email, [[HOST_TENANT_NUMBER, "sub_host"]], { target });
    await expectBothPagesServed(target, tenantHost);

    const caller = { target, headers: tenantHost };
    const res = await postForm("/legal/kuendigen", formFields(email), caller);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(RECEIVED);
    const requestId = WRITE_REQUEST_ID_PATTERN.exec(html)?.[0] ?? "";
    await target.drainJobs();

    const declared = await contractEvents(
      HOST_TENANT_NUMBER,
      target,
      CONTRACT_TERMINATION_DECLARED_EVENT_QN,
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
    const recorded = await contractEvents(HOST_TENANT_NUMBER, target);
    expect(recorded[0]?.payload).toMatchObject({
      requestId,
      channel: "public",
      providerCancel: "period-end",
    });
    expectCancelled("sub_host");
    expect(mailsTo(email)).toHaveLength(1);
  });

  test("the revoke handler also runs on a host that resolves no tenant, the receipt link may point there", async () => {
    const res = await postRevocationWrite(hostStack(), apex);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { outcome: "invalid" } });
  });

  test("a host that resolves no tenant still answers tenant_required, on the page and on /api/write", async () => {
    const email = "host-unknown@example.com";
    const caller = { target: hostStack(), headers: apex };
    const page = await postForm("/legal/kuendigen", formFields(email), caller);
    expect(page.status).toBe(400);
    expect(await page.text()).not.toContain(RECEIVED);

    await expectApiError(await postDeclaration({ email }, caller), 400, "tenant_required");
  });
});

describe("public pages in platform mode on a host that resolves no tenant", () => {
  const platformStack = suiteStack(hostAnonymousAccess(), {
    terminationScope: "platform",
    extraFeatures: [unflaggedAnonymousFeature],
  });
  const onApex = (headers: Record<string, string> = {}, ip?: string) => ({
    target: platformStack(),
    headers: { ...apex, ...headers },
    ip,
  });
  const confirm = (path: string, email: string, caller: Caller = onApex()) =>
    postForm(path, formFields(email), caller);

  test("the revoke handler runs on the platform host and answers an unknown link with the generic invalid", async () => {
    const res = await postRevocationWrite(platformStack(), apex);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { outcome: "invalid" } });
  });

  test("both pages are served on the platform host", async () => {
    await expectBothPagesServed(platformStack(), apex);
  });

  test("a matched TenantAdmin email is recorded on that tenant and cancelled by the job", async () => {
    const target = platformStack();
    const email = "platform-matched@example.com";
    await subscriber(email, [[8201, "sub_platform"]], { target });

    const res = await confirm("/legal/cancel", email);
    expect(res.status).toBe(200);
    const requestId = WRITE_REQUEST_ID_PATTERN.exec(await res.text())?.[0] ?? "";
    await target.drainJobs();

    expect((await contractEvents(8201, target))[0]?.payload).toMatchObject({
      requestId,
      channel: "public",
      providerCancel: "period-end",
    });
    expectCancelled("sub_platform");
    expect(mailsTo(email)).toHaveLength(1);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(0);
  });

  test("unknown and ambiguous emails get the same response as a match and are recorded as unmatched", async () => {
    const target = platformStack();
    const matchedEmail = "platform-twin@example.com";
    await subscriber(matchedEmail, [[8202, "sub_platform_twin"]], { target });
    const ambiguousEmail = "platform-ambiguous@example.com";
    const ambiguousSubscriptions = [
      [8203, "sub_platform_amb_a"],
      [8204, "sub_platform_amb_b"],
    ] as const;
    await subscriber(ambiguousEmail, ambiguousSubscriptions, { target });
    const unknownEmail = "platform-nobody@example.com";

    const responses = [];
    for (const email of [matchedEmail, unknownEmail, ambiguousEmail]) {
      const res = await confirm("/legal/kuendigen", email);
      const html = await res.text();
      const requestId = WRITE_REQUEST_ID_PATTERN.exec(html)?.[0] ?? "";
      const receivedAtIso = /Eingegangen am: <strong>([^<]+)<\/strong>/.exec(html)?.[1] ?? "";
      responses.push({
        status: res.status,
        requestId,
        normalized: html.replaceAll(requestId, "<REQUEST_ID>").replace(receivedAtIso, "<AT>"),
      });
    }
    await target.drainJobs();

    const [matched, unknown, ambiguous] = responses;
    expect(matched?.status).toBe(200);
    for (const [response, matchResult] of [
      [unknown, "none"],
      [ambiguous, "ambiguous"],
    ] as const) {
      expect(response?.status).toBe(matched?.status);
      expect(response?.normalized).toBe(matched?.normalized);
      const events = await unmatchedEvents(response?.requestId ?? "", target);
      expect(events[0]?.payload).toMatchObject({ matchResult });
    }
    expectCancelled("sub_platform_twin");
    expect(mailsTo(unknownEmail)).toHaveLength(1);
    expect(mailsTo(ambiguousEmail)).toHaveLength(1);
    expect(mailsTo(OPERATOR_EMAIL)).toHaveLength(2);
  });

  test("an ambient tenant cookie on the platform host does not block the declaration", async () => {
    const target = platformStack();
    const email = "platform-cookie@example.com";
    await subscriber(email, [[8205, "sub_platform_cookie"]], { target });

    const cookie = `kumiko_tenant=${testTenantId(8299)}`;
    const res = await confirm("/legal/kuendigen", email, onApex({ cookie }));
    expect(res.status).toBe(200);
    await target.drainJobs();

    expectCancelled("sub_platform_cookie");
    expect(mailsTo(email)).toHaveLength(1);
  });

  test("the sixth confirm from one IP on the platform host gets the friendly 429 page", async () => {
    const limited = await sixthAfterFiveAccepted((email, ip) =>
      confirm("/legal/cancel", email, onApex({}, ip)),
    );
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain("Too many requests");
  });

  test("a client-supplied tenant on the platform host does not open the exemption", async () => {
    const caller = onApex({ "x-tenant": testTenantId(8299) });
    const res = await postDeclaration({ email: "x@example.com" }, caller);
    await expectApiError(res, 400, "tenant_required");
  });

  test("an unflagged anonymous handler still answers tenant_required there", async () => {
    const command = { type: UNFLAGGED_PING_QN, payload: {} };
    const res = await postJson("/api/write", command, onApex());
    await expectApiError(res, 400, "tenant_required");
  });

  test("/api/batch with the flagged command still answers tenant_required", async () => {
    const commands = [declarationCommand({ email: "batch@example.com" })];
    const res = await postJson("/api/batch", { commands }, onApex());
    await expectApiError(res, 400, "tenant_required");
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
  const layoutStack = suiteStack(hostAnonymousAccess(), {
    extraFeatures: [unflaggedAnonymousFeature],
    terminationRoutes: createContractTerminationRoutes({
      paths: CUSTOM_PATHS,
      wrapLayout: echoLayout,
    }),
  });
  const defaultLayoutStack = suiteStack(hostAnonymousAccess(), {
    extraFeatures: [unflaggedAnonymousFeature],
    terminationRoutes: createContractTerminationRoutes({ paths: CUSTOM_PATHS }),
  });

  const postStep = (path: string, step: string, email: string, ip?: string) =>
    postForm(path, formFields(email, step), { target: layoutStack(), headers: tenantHost, ip });

  function expectInLayout(html: string, lang: string): void {
    expect(html).toStartWith(LAYOUT_MARKER);
    expect(html).toContain(`data-lang="${lang}"`);
    expect(html).toContain('data-slug="contract-termination"');
    expect(html).toContain(`data-alternates='${JSON.stringify(CUSTOM_PATHS)}'`);
    expect(html).toContain('<div data-kumiko-page="contract-termination" data-kumiko-page-step="');
  }

  test("form, review, result, 429 and error pages render inside the layout", async () => {
    const form = await getPage(layoutStack(), "/legal/kuendigen/", tenantHost);
    expect(form.status).toBe(200);
    const formHtml = await form.text();
    expectInLayout(formHtml, "de");
    expect(formHtml).toContain('data-kumiko-form="contract-termination"');
    expect(formHtml).toContain('data-kumiko-field-group="email"');

    const review = await postStep("/termination", "review", "layout@example.com");
    expect(review.status).toBe(200);
    const reviewHtml = await review.text();
    expectInLayout(reviewHtml, "en");
    expect(reviewHtml).toContain("data-kumiko-review-table");
    expect(reviewHtml).toContain('data-kumiko-button="confirm"');

    const result = await postStep("/legal/kuendigen/", "confirm", "layout@example.com");
    expect(result.status).toBe(200);
    expectInLayout(await result.text(), "de");

    const limited = await sixthAfterFiveAccepted(
      (email, ip) => postStep("/termination", "confirm", email, ip),
      "layout-limit",
    );
    expect(limited.status).toBe(429);
    expectInLayout(await limited.text(), "en");

    const fields = formFields("layout-error@example.com");
    const caller = { target: layoutStack(), headers: apex };
    const failed = await postForm("/legal/kuendigen/", fields, caller);
    expect(failed.status).toBe(400);
    expectInLayout(await failed.text(), "de");
  });

  test("the page headers are identical with and without wrapLayout", async () => {
    const withLayout = await getPage(layoutStack(), "/termination", tenantHost);
    const withoutLayout = await getPage(defaultLayoutStack(), "/termination", tenantHost);
    expect(withLayout.status).toBe(200);
    expect(withoutLayout.status).toBe(200);
    expect(withoutLayout.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(withLayout.headers.get("x-frame-options")).toBe("DENY");
    expect(withLayout.headers.get("cache-control")).toBe("no-store");
    const names = ["content-security-policy", "x-frame-options", "cache-control", "content-type"];
    for (const name of names) {
      expect(withLayout.headers.get(name)).toBe(withoutLayout.headers.get(name));
    }
    expect(await withoutLayout.text()).not.toContain(LAYOUT_MARKER);
  });

  test("the slash form is derived from custom paths in both directions", async () => {
    for (const method of ["GET", "HEAD"]) {
      for (const [from, to] of [
        ["/legal/kuendigen", "/legal/kuendigen/"],
        ["/termination/?x=1", "/termination?x=1"],
      ] as const) {
        const init = { method, headers: tenantHost };
        const res = await layoutStack().app.request(from, init, nextClientIp());
        expect(res.status).toBe(301);
        expect(res.headers.get("location")).toBe(to);
      }
    }
  });
});
