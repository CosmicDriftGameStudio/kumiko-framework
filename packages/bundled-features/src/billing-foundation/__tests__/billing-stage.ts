import { beforeAll, beforeEach } from "bun:test";
import { type DbRow, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type FeatureDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import {
  colleagueOf,
  seedRowViaEventStore,
  setupTestStackForSuite,
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStackOptions, testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { type AccountOptions, storedAccount } from "../../__tests__/account-stage.ts";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverApi } from "../../template-resolver/api.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { templateResourcesTable } from "../../template-resolver/table.ts";
import { TEXT_BLOCK_KIND } from "../../template-resolver/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import { consentTextVersion } from "../consumer-protection/consent-text.ts";
import {
  CHECKOUT_CONSENT_RECORDED_EVENT_QN,
  CHECKOUT_OPENED_EVENT_QN,
  CONTRACT_CONFIRMATION_ISSUED_EVENT_QN,
} from "../events.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import { paymentsProjectionTable, subscriptionsProjectionTable } from "../projection.ts";
import {
  createStubSubscriptionProvider,
  type StubSubscriptionProviderOptions,
} from "../testing.ts";
import type {
  BillingFoundationOptions,
  BillingPlanCatalog,
  BillingPlansResult,
  ConsumerProtectionOptions,
  PaymentEvent,
  SubscriptionEvent,
  SubscriptionProviderPlugin,
} from "../types.ts";
import {
  BillingEventKinds,
  SubscriptionEventTypes,
  SubscriptionFoundationHandlers,
  SubscriptionStatuses,
} from "../web/constants.ts";
import { createSubscriptionWebhookRoute } from "../webhook-handler.ts";
import {
  type LedgerWrite,
  openSubscriptionCheckout,
  priceIdForTier,
} from "./ledgered-subscription.ts";

type Row = Record<string, unknown>;
type SessionHook = "createCheckoutSession" | "createPortalSession" | "createPlanSwitchSession";

export const BASE_URL = "https://app.example.com";
export const PROVIDER = "stripe";
export const BILLING_PLANS = "billing-foundation:query:billing-plans";
export const TOPUP_PRICE = "price_topup";

const PLANS = [
  { tier: "starter", priceId: "price_starter", unitAmount: 900 },
  { tier: "pro", priceId: "price_pro", unitAmount: 1900 },
  { tier: "team", priceId: "price_team", unitAmount: 4900 },
];

/** Sells starter, pro, team and a top-up, takes a webhook body as the parsed event and records
 *  the full options of every session it opens. A tenant in `refusing` gets that error instead. */
export function stageProvider(
  providerName = PROVIDER,
  overrides: Partial<SubscriptionProviderPlugin> = {},
  changes: Partial<StubSubscriptionProviderOptions> = {},
) {
  const opened: { tenantId: string; hook: SessionHook; options: Row; checkoutId?: string }[] = [];
  const refusing = new Map<string, Error>();
  const open = (
    hook: SessionHook,
    tenantId: string,
    options: Row,
    path: string,
    checkoutId?: string,
  ) => {
    const refusal = refusing.get(tenantId);
    if (refusal !== undefined) throw refusal;
    opened.push({ tenantId, hook, options, checkoutId });
    return { url: `https://mock.example/${path}` };
  };
  const stub = createStubSubscriptionProvider({
    providerName,
    currency: "usd",
    plans: PLANS,
    oneOffPrices: [{ priceId: TOPUP_PRICE, unitAmount: 500 }],
    overrides: {
      verifyAndParseWebhook: async (rawBody) => JSON.parse(rawBody),
      createCheckoutSession: async ({ user: { tenantId } }, options) => {
        const providerCheckoutId = `cs_${crypto.randomUUID()}`;
        const path = `checkout/${options.priceId}`;
        const url = open("createCheckoutSession", tenantId, options, path, providerCheckoutId);
        return { ...url, providerCheckoutId };
      },
      createPortalSession: async ({ user }, options) =>
        open("createPortalSession", user.tenantId, options, `portal/${options.providerCustomerId}`),
      createPlanSwitchSession: async ({ user }, options) =>
        open("createPlanSwitchSession", user.tenantId, options, `switch/${options.targetPriceId}`),
      ...overrides,
    },
    ...changes,
  });
  return { ...stub, providerName, opened, refusing };
}

/** Sells starter and pro through the stage's provider; the tier follows the stored subscription. */
export function planCatalog(changes: Partial<BillingPlanCatalog> = {}): BillingPlanCatalog {
  return {
    plans: ["starter", "pro"],
    tierLabelKey: (tier) => `plan.${tier}.label`,
    benefits: (tier) => [{ labelKey: `plan.${tier}.benefit.core` }],
    resolveCurrentTier: async (db, tenantId) => {
      const own = { id: subscriptionAggregateId(tenantId) };
      const [row] = await db.selectMany(subscriptionsProjectionTable, own);
      const { active, trialing } = SubscriptionStatuses;
      const live = row?.["status"] === active || row?.["status"] === trialing;
      return live ? String(row["tier"]) : "free";
    },
    viewRoles: ["TenantAdmin", "SystemAdmin"],
    successPath: "/billing/success",
    cancelPath: "/billing/cancel",
    providerName: PROVIDER,
    ...changes,
  };
}

export const actionsOf = ({ plans }: BillingPlansResult): Record<string, string> =>
  Object.fromEntries(plans.map(({ tier, action }) => [tier, action]));

type SuiteOptions = Omit<TestStackOptions, "features"> & {
  readonly billing?: BillingFoundationOptions;
  readonly providers?: readonly ReturnType<typeof stageProvider>[];
  readonly features?: readonly FeatureDefinition[];
};

/** One stack with billing, its webhook route and providers; every actor has its own tenant. */
export function billingSuite(options: SuiteOptions = {}) {
  const {
    billing,
    providers = [stageProvider(), stageProvider("paypal")],
    features = [],
    ...stackOptions
  } = options;
  const stack = setupTestStackForSuite(() => ({
    features: [
      ...tenantLifecycleFeatures(),
      createBillingFoundationFeature({ baseUrl: BASE_URL, ...billing }),
      ...providers.map(({ feature }) => feature),
      ...features,
    ],
    extraRoutes: [createSubscriptionWebhookRoute()],
    ...stackOptions,
  }));
  subjectKeysForEachTest();

  const postWebhook = async (
    providerName: string,
    body: unknown,
    path = "/api/subscription/webhook/:providerName",
  ) =>
    stack.app.request(path.replace(":providerName", providerName), {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  return {
    stack,
    postWebhook,

    /** The commands and reads of one user, by default the admin of a new tenant. Provider events
     *  are written as the system, whatever the user may do. */
    as(user: SessionUser = userOfNewTenant()) {
      const { tenantId } = user;
      const system = colleagueOf(user, ["SystemAdmin"]);
      const systemWrite: LedgerWrite = (handler, payload) =>
        stack.http.writeOk(handler, payload, system);
      const write = <T = Row>(handler: string, payload: Row) =>
        stack.http.writeOk<T>(handler, payload, user);
      const refusal = (handler: string, payload: Row) =>
        stack.http.writeErr(handler, payload, user);

      const event = (change: Partial<SubscriptionEvent> = {}): SubscriptionEvent => ({
        providerEventId: `evt_${crypto.randomUUID()}`,
        providerName: PROVIDER,
        type: SubscriptionEventTypes.created,
        tenantId,
        providerCustomerId: `cus_${tenantId}`,
        providerSubscriptionId: `sub_${tenantId}`,
        status: SubscriptionStatuses.active,
        tier: "pro",
        currentPeriodEnd: "2026-06-01T00:00:00Z",
        ...change,
      });
      /** The event of a checkout the server opened before, for the price of its tier. */
      const ledgered = async (change: Partial<SubscriptionEvent> = {}) => {
        const { providerName, providerSubscriptionId, tier } = event(change);
        const provider = providers.find((candidate) => candidate.providerName === providerName);
        const providerCheckoutId = await openSubscriptionCheckout(systemWrite, {
          providerName,
          providerSubscriptionId: `${providerSubscriptionId}_${tier}`,
          priceId: priceIdForTier(provider?.plugin.priceToTier ?? {}, tier),
        });
        return event({ ...change, providerCheckoutId });
      };
      // Only a created event needs its checkout in the ledger; a later one has to be admitted
      // because the tenant holds the subscription, so it gets no ledger entry here.
      const admissible = async (change: Partial<SubscriptionEvent>) => {
        const { type, providerCheckoutId } = event(change);
        const opensOne = type === SubscriptionEventTypes.created && !providerCheckoutId;
        return opensOne ? ledgered(change) : event(change);
      };

      const paymentEvent = (change: Partial<PaymentEvent> = {}): PaymentEvent => ({
        kind: BillingEventKinds.payment,
        providerEventId: `evt_${crypto.randomUUID()}`,
        providerName: PROVIDER,
        tenantId,
        providerCheckoutId: `cs_${crypto.randomUUID()}`,
        providerCustomerId: `cus_${tenantId}`,
        priceId: TOPUP_PRICE,
        ...change,
      });
      const ledgeredPayment = async (change: Partial<PaymentEvent> = {}) => {
        const payment = paymentEvent(change);
        const { providerName, providerCheckoutId, priceId } = payment;
        const checkout = { providerName, providerCheckoutId, priceId, mode: "payment" };
        await systemWrite(SubscriptionFoundationHandlers.recordCheckoutOpened, checkout);
        return payment;
      };

      const checkoutPayload = (change: Row) => ({
        providerName: PROVIDER,
        priceId: "price_pro",
        successUrl: `${BASE_URL}/success`,
        cancelUrl: `${BASE_URL}/cancel`,
        ...change,
      });
      /** What happened to the stream; the ledger entry of a checkout is not part of it. */
      const eventsOf = async (aggregateId: string, includeArchived: boolean) => {
        const stored = await loadAggregate(stack.db, aggregateId, tenantId, { includeArchived });
        return stored
          .filter(({ type }) => type !== CHECKOUT_OPENED_EVENT_QN)
          .map(({ type, payload, metadata }) => ({ type, payload, headers: metadata.headers }));
      };

      return {
        user,
        tenantId,
        write,
        refusal,
        systemWrite,
        event,
        ledgered,
        paymentEvent,
        ledgeredPayment,

        /** Hands a subscription event to process-event and answers with its result. */
        async send(change: Partial<SubscriptionEvent> = {}) {
          const {
            tenantId: _tenantId,
            currentPeriodEnd,
            cancelAt,
            providerEventAt,
            ...rest
          } = await admissible(change);
          const payload = {
            ...rest,
            currentPeriodEndIso: currentPeriodEnd,
            // Stays absent when the event has none: absent keeps the stored date, null clears it.
            cancelAtIso: cancelAt,
            providerEventAtIso: providerEventAt,
          };
          const { processEvent } = SubscriptionFoundationHandlers;
          return stack.http.writeOk<Row>(processEvent, payload, system);
        },
        /** The same event as a webhook of its provider. */
        async webhook(change: Partial<SubscriptionEvent> = {}, path?: string) {
          const sent = await admissible(change);
          return postWebhook(sent.providerName, sent, path);
        },
        async sendPayment({ tenantId: _tenantId, kind: _kind, ...payload }: PaymentEvent) {
          const { processPaymentEvent } = SubscriptionFoundationHandlers;
          return stack.http.writeOk<Row>(processPaymentEvent, payload, system);
        },

        checkout: (change: Row = {}) =>
          write<{ url: string; providerName: string }>(
            SubscriptionFoundationHandlers.createCheckoutSession,
            checkoutPayload(change),
          ),
        checkoutRefusal: (change: Row = {}) =>
          refusal(SubscriptionFoundationHandlers.createCheckoutSession, checkoutPayload(change)),
        startPlan: (tier = "pro", change: Row = {}) =>
          write(SubscriptionFoundationHandlers.startPlanCheckout, { tier, ...change }),
        startPlanRefusal: (tier = "pro", change: Row = {}) =>
          refusal(SubscriptionFoundationHandlers.startPlanCheckout, { tier, ...change }),
        switchPlan: (tier = "pro", change: Row = {}) =>
          write(SubscriptionFoundationHandlers.switchPlan, { tier, ...change }),
        switchPlanRefusal: (tier = "pro", change: Row = {}) =>
          refusal(SubscriptionFoundationHandlers.switchPlan, { tier, ...change }),
        portal: () => write(SubscriptionFoundationHandlers.createPortalSession, {}),
        portalRefusal: (payload: Row = {}) =>
          refusal(SubscriptionFoundationHandlers.createPortalSession, payload),
        sync: () => systemWrite(SubscriptionFoundationHandlers.syncSubscription, {}),
        plans: () => stack.http.queryOk<BillingPlansResult>(BILLING_PLANS, {}, user),

        /** The options of every session this tenant opened at a provider. */
        sessions: (hook: SessionHook) =>
          providers
            .flatMap(({ opened }) =>
              opened.filter((call) => call.tenantId === tenantId && call.hook === hook),
            )
            .map((call) => call.options),

        /** The subscription as the list query answers it, provider ids decrypted. */
        async subscriptions() {
          const query = "billing-foundation:query:subscription:list";
          return (await stack.http.queryOk<{ rows: readonly Row[] }>(query, {}, system)).rows;
        },
        storedSubscriptions: () =>
          selectMany<DbRow>(stack.db, subscriptionsProjectionTable, { tenantId }),
        payments: () => selectMany<DbRow>(stack.db, paymentsProjectionTable, { tenantId }),
        subscriptionEvents: ({ includeArchived = false } = {}) =>
          eventsOf(subscriptionAggregateId(tenantId), includeArchived),
        paymentEvents: ({ includeArchived = false } = {}) =>
          eventsOf(paymentAggregateId(tenantId), includeArchived),
      };
    },
  };
}

export const CONSUMER_PROTECTION: ConsumerProtectionOptions = {
  termsTextBlock: "billing-terms",
  vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
  operatorEmail: "billing@example.com",
  legalLinks: {
    terms: "/legal/terms",
    withdrawal: "/legal/withdrawal",
    privacy: "https://example.com/privacy",
  },
};

export const TERMS = {
  de: "Allgemeine Geschäftsbedingungen, Fassung 1",
  en: "General terms and conditions, version 1",
};

/** What a buyer ticks before a paid checkout or an in-app plan switch. */
export const consentIn = (locale: keyof typeof TERMS, change: Row = {}) => ({
  earlyPerformanceRequested: true,
  withdrawalLossAcknowledged: true,
  consentTextVersion: consentTextVersion(locale),
  locale,
  ...change,
});
export const CONSENT = consentIn("en");

/** The answer to a write the billing rules turn down. */
export const refusedWith = (reason: string, httpStatus = 422) => ({
  httpStatus,
  details: { reason },
});

/** Billing for consumers: published terms, consent and the `mails` of the running test. */
export function consumerBillingSuite(
  options: SuiteOptions & { readonly terms?: typeof TERMS } = {},
) {
  const { billing, features = [], terms = TERMS, ...suiteOptions } = options;
  const transport = createInMemoryTransport();
  const configResolver = createConfigResolver();
  const suite = billingSuite({
    billing: { consumerProtection: CONSUMER_PROTECTION, ...billing },
    features: [
      createUserFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" }),
      ...features,
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      templateResolver: createTemplateResolverApi(deps.db, deps.registry),
      configResolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, configResolver),
    }),
    jobs: { consumerLane: "worker", queueNamePrefix: testRunQueueNamePrefix("consumer-billing") },
    ...suiteOptions,
  });
  const { stack } = suite;
  beforeAll(async () => {
    for (const [locale, content] of Object.entries(terms)) {
      await seedRowViaEventStore(stack.db, templateResourcesTable, {
        tenantId: SYSTEM_TENANT_ID,
        slug: CONSUMER_PROTECTION.termsTextBlock,
        kind: TEXT_BLOCK_KIND,
        locale,
        scope: "system",
        status: "active",
        content,
        contentFormat: "markdown",
        variableSchema: "{}",
        linkedResources: "{}",
        parentTemplateId: null,
      });
    }
    await seedNotificationTemplates(stack.db, stack.registry);
  });
  beforeEach(async () => {
    await stack.drainJobs();
    transport.sent.length = 0;
  });

  return {
    ...suite,
    mails: transport.sent,

    /** The stored admin of a new tenant: mails about the contract reach this account. */
    async buyer(account: AccountOptions = {}) {
      const user = await storedAccount(stack, { roles: ["TenantAdmin"], ...account });
      const { tenantId, email } = user;
      const stored = (type: string) => storedEvents(stack.db, { tenantId, type });
      return {
        ...suite.as(user),
        email,
        mails: () => transport.sent.filter(({ to }) => to === email),
        /** The events of one type in the tenant, whatever their stream. */
        stored,
        consents: () => stored(CHECKOUT_CONSENT_RECORDED_EVENT_QN),
        confirmations: () => stored(CONTRACT_CONFIRMATION_ISSUED_EVENT_QN),
      };
    },
  };
}
