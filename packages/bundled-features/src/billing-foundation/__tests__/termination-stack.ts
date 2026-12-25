import { afterAll, beforeAll, beforeEach, expect } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { SYSTEM_TENANT_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  resetBlindIndexKeyForTests,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { AccountOptions } from "../../__tests__/account-stage.ts";
import { subscriptionAggregateId, terminationUnmatchedAggregateId } from "../aggregate-id.ts";
import { formatReceivedAt } from "../consumer-protection/termination-mail.ts";
import {
  type ContractTerminationRoutesOptions,
  createContractTerminationRoutes,
} from "../consumer-protection/termination-pages.ts";
import {
  CONTRACT_TERMINATION_DECLARED_EVENT_QN,
  CONTRACT_TERMINATION_REQUESTED_EVENT_QN,
  CONTRACT_TERMINATION_REVOKED_EVENT_QN,
  CONTRACT_TERMINATION_UNMATCHED_EVENT_QN,
} from "../events.ts";
import type { BillingPlanCatalog, ConsumerProtectionOptions, SubscriptionEvent } from "../types.ts";
import { contractTerminationReference, SubscriptionFoundationHandlers } from "../web/constants.ts";
import { createSubscriptionWebhookRoute } from "../webhook-handler.ts";
import {
  CONSUMER_PROTECTION,
  consumerBillingSuite,
  PROVIDER,
  planCatalog,
  stageProvider,
} from "./billing-stage.ts";

type AnonymousAccess = NonNullable<TestStackOptions["anonymousAccess"]>;
type Caller = { readonly headers?: Record<string, string>; readonly ip?: string };
type Receipt = { readonly requestId: string; readonly receivedAtIso: string };

export const NOW = Temporal.Instant.from("2026-10-15T00:00:00Z");
/** End of the running period of every subscription of the stage: the day a contract ends. */
const PERIOD_END = "2026-11-02T00:00:00Z";
export const WITHOUT_RESUME = "without-resume";
export const DECLARANT = "Zebra Quirkmann";
export const RECEIVED = "Deine Erklärung ist eingegangen";
export const DECLARATION = {
  declarationType: "termination",
  terminationKind: "ordinary",
  name: DECLARANT,
};
export const ACCOUNT_TERMINATION = { declarationType: "termination", terminationKind: "ordinary" };

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
export const REVOKE_LINK_PARAGRAPH =
  /<p>[^<]*<a href="[^"]*zuruecknehmen[^"]*"[^>]*>[^<]*<\/a><\/p>/;
export const CONTRACT_SUMMARY_ROWS =
  /<tr[^>]*>(?:(?!<tr|<\/tr>)[\s\S])*(?:Konto|Tarif):(?:(?!<\/tr>)[\s\S])*<\/tr>/g;
export const CONTRACT_END_ROW =
  /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*Vertragsende:(?:(?!<\/tr>)[\s\S])*<\/tr>/;

/** A receipt without what may differ per request, so that a match and a miss compare byte for
 *  byte. Revoke link and contract end are meant to differ: only the matched address gets them. */
export const normalizedReceipt = (html: string, receipt: Receipt, email: string) =>
  html
    .replace(REVOKE_LINK_PARAGRAPH, "")
    .replace(CONTRACT_END_ROW, "")
    .replace(CONTRACT_SUMMARY_ROWS, "")
    .replaceAll(contractTerminationReference(receipt.requestId), "<REFERENCE>")
    .replaceAll(formatReceivedAt(receipt.receivedAtIso, "de"), "<RECEIVED_AT>")
    .replaceAll(email, "<EMAIL>");

export async function htmlOf(response: Response, status = 200): Promise<string> {
  expect(response.status).toBe(status);
  return response.text();
}
export const requestIdIn = (html: string): string => {
  const [requestId] = UUID.exec(html) ?? [];
  if (!requestId) throw new Error("the page shows no request id");
  return requestId;
};

/** Only this host name belongs to the tenant; every other host resolves none. */
export const hostAccess = (host: string, hostTenant: TenantId): AnonymousAccess => ({
  tenantResolver: (context) => (context.req.header("host") === host ? hostTenant : null),
  resolverTrust: "authoritative",
  tenantExists: async (id) => id === hostTenant,
});

let callers = 0;
let addresses = 0;
/** The limits per address and per recipient outlive a test, so each one takes new ones. */
export const newIp = () => {
  callers += 1;
  return `10.8.${callers >> 8}.${callers % 256}`;
};
export const newEmail = () => {
  addresses += 1;
  return `declarant-${addresses}@example.com`;
};

type TerminationSuiteOptions = {
  readonly anonymousAccess?: AnonymousAccess;
  readonly pages?: ContractTerminationRoutesOptions;
  readonly catalog?: Partial<BillingPlanCatalog>;
  readonly consumerProtection?: Partial<ConsumerProtectionOptions>;
  readonly features?: NonNullable<Parameters<typeof consumerBillingSuite>[0]>["features"];
};

/** The public pages, their handlers and a provider that records what it cancels and resumes. */
export function terminationSuite(options: TerminationSuiteOptions = {}) {
  const { anonymousAccess = { defaultTenantId: userOfNewTenant().tenantId } } = options;
  const clock = { now: NOW };
  const cancelled: { providerSubscriptionId: string; when: string }[] = [];
  const resumed: string[] = [];
  const failing = new Set<"cancel" | "resume">();
  let hold: { reached: () => void; released: Promise<void> } | undefined;

  const cancelSubscription = async (_ctx: unknown, call: (typeof cancelled)[number]) => {
    const held = hold;
    hold = undefined;
    held?.reached();
    await held?.released;
    if (failing.has("cancel")) throw new Error("provider down");
    cancelled.push({ providerSubscriptionId: call.providerSubscriptionId, when: call.when });
  };
  const resumeSubscription = async (_ctx: unknown, call: { providerSubscriptionId: string }) => {
    if (failing.has("resume")) throw new Error("provider down");
    resumed.push(call.providerSubscriptionId);
  };

  const suite = consumerBillingSuite({
    billing: {
      catalog: planCatalog(options.catalog),
      now: () => clock.now,
      consumerProtection: { ...CONSUMER_PROTECTION, ...options.consumerProtection },
    },
    providers: [
      stageProvider(PROVIDER, { cancelSubscription, resumeSubscription }),
      stageProvider(WITHOUT_RESUME, { cancelSubscription }),
    ],
    features: options.features,
    extraRoutes: [
      createSubscriptionWebhookRoute(),
      ...createContractTerminationRoutes(options.pages),
    ],
    anonymousAccess,
  });
  const { stack, mails } = suite;
  // Addresses are stored encrypted; the public declaration finds its account by their blind index.
  beforeAll(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
  afterAll(() => resetBlindIndexKeyForTests());
  beforeEach(() => {
    clock.now = NOW;
    cancelled.length = 0;
    resumed.length = 0;
    failing.clear();
    hold = undefined;
  });

  const request = async (path: string, init: RequestInit, { headers, ip }: Caller = {}) => {
    const sent = { ...init, headers: { ...init.headers, ...headers } };
    return stack.app.request(path, sent, ip ?? newIp());
  };
  const post = (type: string) => (path: string, body: string, caller?: Caller) =>
    request(path, { method: "POST", headers: { "content-type": type }, body }, caller);
  const postJson = (path: string, body: object, caller?: Caller) =>
    post("application/json")(path, JSON.stringify(body), caller);
  const requestTermination = (change: Record<string, unknown>, caller?: Caller) => {
    const type = SubscriptionFoundationHandlers.requestContractTermination;
    const payload = { ...DECLARATION, locale: "de", ...change };
    return postJson("/api/write", { type, payload }, caller);
  };

  return {
    ...suite,
    clock,
    cancelled,
    resumed,
    failing,
    request,
    postJson,
    page: (path: string, caller?: Caller) => request(path, {}, caller),
    postForm: (path: string, fields: Record<string, string>, caller?: Caller) =>
      post("application/x-www-form-urlencoded")(
        path,
        new URLSearchParams(fields).toString(),
        caller,
      ),

    /** The next cancellation waits at the provider until it is released. */
    holdNextCancel() {
      const reached = Promise.withResolvers<void>();
      const released = Promise.withResolvers<void>();
      hold = { reached: reached.resolve, released: released.promise };
      return { reached: reached.promise, release: () => released.resolve() };
    },

    requestTermination,
    /** A public declaration through the API, with everything that follows from it done. */
    async declare(change: Record<string, unknown>): Promise<Receipt> {
      const response = await requestTermination(change);
      expect(response.status).toBe(200);
      const { data } = await response.json();
      await stack.drainJobs();
      return data;
    },

    mailsTo: (address: string) => mails.filter(({ to }) => to === address),
    operatorMails: () => mails.filter(({ to }) => to === CONSUMER_PROTECTION.operatorEmail),
    unmatched: (requestId: string) =>
      storedEvents(stack.db, {
        aggregateId: terminationUnmatchedAggregateId(requestId),
        tenantId: SYSTEM_TENANT_ID,
        type: CONTRACT_TERMINATION_UNMATCHED_EVENT_QN,
      }),

    /** An account with a running subscription in each of its tenants. */
    async subscriber(account: AccountOptions = {}, change: Partial<SubscriptionEvent> = {}) {
      const buyer = await suite.buyer(account);
      const { tenantId, user } = buyer;
      for (const subscribed of account.tenants ?? [tenantId]) {
        const tenant = suite.as({ ...user, tenantId: subscribed });
        const response = await tenant.webhook({ currentPeriodEnd: PERIOD_END, ...change });
        expect(response.status).toBe(200);
      }
      const onContract = (type: string) =>
        storedEvents(stack.db, { aggregateId: subscriptionAggregateId(tenantId), tenantId, type });
      return {
        ...buyer,
        subscriptionId: `sub_${tenantId}`,
        declared: () => onContract(CONTRACT_TERMINATION_DECLARED_EVENT_QN),
        requested: () => onContract(CONTRACT_TERMINATION_REQUESTED_EVENT_QN),
        revoked: () => onContract(CONTRACT_TERMINATION_REVOKED_EVENT_QN),
      };
    },
  };
}
