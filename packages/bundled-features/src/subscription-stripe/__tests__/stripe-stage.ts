import { afterAll, afterEach, expect } from "bun:test";
import {
  type FeatureDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  createTestMasterKeyProvider,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import Stripe from "stripe";
import { billingSuite, PROVIDER } from "../../billing-foundation/__tests__/billing-stage.ts";
import {
  checkoutIdFor,
  openSubscriptionCheckout,
} from "../../billing-foundation/__tests__/ledgered-subscription.ts";
import type { BillingFoundationOptions } from "../../billing-foundation/types.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createSecretsContext, createSecretsFeature } from "../../secrets/index.ts";
import { createSubscriptionStripeFeature, type SubscriptionStripeOptions } from "../feature.ts";

type Row = Record<string, unknown>;
/** Price id to quantity. */
type Positions = Readonly<Record<string, number>>;
type StripeWrite = {
  readonly method: string;
  readonly path: string;
  readonly form: Record<string, string>;
};

export const PLAN_PRICE = "price_pro_monthly";
export const BUSINESS_PRICE = "price_business_yearly";
export const SEAT_PRICE = "price_seat";
export const EXTRA_PRICE = "price_extra";
export const ADDON_PRICE = "price_addon";
export const CHECKOUT_URL = "https://checkout.stripe.test/c/pay/1";
export const WEBHOOK_SECRET = "not-a-real-webhook-secret";

const SUBSCRIPTION_PATH = /^\/v1\/subscriptions\/(\w[\w-]+)$/;
const ITEM_FIELD = /^items\[(\d+)\]\[(\w+)\]$/;
const itemId = (priceId: string) => `si_${priceId}`;

/** Stands in for the Stripe API: holds the positions of every subscription and records writes. */
function startStripeApi() {
  const subscriptions = new Map<string, Record<string, number>>();
  const writes: StripeWrite[] = [];
  let failsCancels = false;

  const subscriptionObject = (id: string) => ({
    id,
    object: "subscription",
    customer: id.replace("sub_", "cus_"),
    status: "active",
    metadata: { tenantId: id.replace("sub_", "") },
    items: {
      object: "list",
      has_more: false,
      data: Object.entries(subscriptions.get(id) ?? {}).map(([priceId, quantity]) => ({
        id: itemId(priceId),
        object: "subscription_item",
        quantity,
        current_period_end: 1_780_000_000,
        price: { id: priceId, object: "price" },
      })),
    },
  });

  function applyItems(id: string, form: Record<string, string>): void {
    const changes: Record<string, string>[] = [];
    for (const [field, value] of Object.entries(form)) {
      const [, index, key] = ITEM_FIELD.exec(field) ?? [];
      if (index && key) changes[Number(index)] = { ...changes[Number(index)], [key]: value };
    }
    const held = { ...subscriptions.get(id) };
    for (const { id: changed, price, quantity, deleted } of changes) {
      const priceId = price ?? Object.keys(held).find((candidate) => itemId(candidate) === changed);
      if (!priceId) throw new Error(`Stripe holds no item ${changed}`);
      if (deleted) delete held[priceId];
      else held[priceId] = Number(quantity);
    }
    subscriptions.set(id, held);
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { method } = request;
      const { pathname: path, searchParams } = new URL(request.url);
      const form = Object.fromEntries(new URLSearchParams(await request.text()));
      if (method !== "GET") writes.push({ method, path, form });

      const subscriptionId = SUBSCRIPTION_PATH.exec(path)?.[1];
      if (subscriptionId) {
        if (method === "DELETE" && failsCancels) {
          const error = { type: "api_error", message: "cancel failed" };
          return Response.json({ error }, { status: 500 });
        }
        if (method === "POST") applyItems(subscriptionId, form);
        return Response.json(subscriptionObject(subscriptionId));
      }
      if (path !== "/v1/checkout/sessions") return new Response("{}", { status: 404 });
      if (method === "POST") {
        return Response.json({ id: "cs_1", object: "checkout.session", url: CHECKOUT_URL });
      }
      // A created subscription is admitted for the checkout that lists it.
      const id = checkoutIdFor(PROVIDER, searchParams.get("subscription") ?? "");
      const data = [{ id, object: "checkout.session" }];
      return Response.json({ object: "list", data, has_more: false, url: path });
    },
  });
  afterEach(() => {
    writes.length = 0;
    failsCancels = false;
  });
  afterAll(() => server.stop(true));

  return {
    port: server.port,
    subscriptions,
    subscriptionObject,
    /** Every request since the last test that was no read. */
    writes,
    failCancels: () => {
      failsCancels = true;
    },
  };
}

type SubscriptionChange = Row & {
  readonly eventId?: string;
  readonly created?: number;
  /** What Stripe holds from this event on. */
  readonly positions?: Positions;
};

type StripeSuiteOptions = Pick<TestStackOptions, "jobs"> & {
  readonly billing?: BillingFoundationOptions;
  readonly stripe?: SubscriptionStripeOptions;
  readonly features?: readonly FeatureDefinition[];
  readonly context?: Row;
};

/** The billing suite with the real Stripe plugin, whose SDK talks to a local Stripe API. */
export function stripeSuite(options: StripeSuiteOptions = {}) {
  const { stripe: stripeOptions, features = [], context, ...billingOptions } = options;
  const api = startStripeApi();
  const configEncryption = createTestEnvelopeCipher();
  const masterKeyProvider = createMutableMasterKeyProvider(createTestMasterKeyProvider());
  const feature = createSubscriptionStripeFeature({
    webhookSecret: WEBHOOK_SECRET,
    apiKey: "not-a-real-api-key",
    priceToTier: { [PLAN_PRICE]: "pro", [BUSINESS_PRICE]: "business" },
    quantityPriceIds: [SEAT_PRICE, EXTRA_PRICE, ADDON_PRICE],
    clientConfig: { host: "127.0.0.1", port: api.port, protocol: "http", maxNetworkRetries: 0 },
    ...stripeOptions,
  });
  const suite = billingSuite({
    ...billingOptions,
    providers: [],
    features: [createSecretsFeature(), feature, ...features],
    masterKeyProvider,
    extraContext: ({ db, registry }) => {
      const configResolver = createConfigResolver({ cipher: configEncryption });
      return {
        configResolver,
        configEncryption,
        configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
        secrets: createSecretsContext({ db, masterKeyProvider, registry }),
        ...context,
      };
    },
  });
  const { stack } = suite;
  const signer = new Stripe("not-a-real-api-key").webhooks;
  const operator: SessionUser = { ...userOfNewTenant(["SystemAdmin"]), tenantId: SYSTEM_TENANT_ID };
  let clock = 1_770_000_000;

  return {
    stack,
    api,
    /** A SystemAdmin whose session is in the system tenant. */
    operator,
    /** Sets a key of the plugin for the whole system, as the operator's settings screen does. */
    configure: (key: string, value: string | boolean) =>
      stack.http.writeOk(
        "config:write:set",
        { key: `subscription-stripe:config:${key}`, value, scope: "system" },
        operator,
      ),

    /** An admin, by default of a new tenant, and the one subscription of that tenant. */
    as(user: SessionUser = userOfNewTenant()) {
      const account = suite.as(user);
      const subscriptionId = `sub_${user.tenantId}`;

      /** A `customer.*` event as Stripe sends it, each later than the one before. */
      const stripeEvent = (type: string, change: SubscriptionChange = {}) => {
        clock += 1;
        const { eventId, created = clock, positions, ...subscription } = change;
        const held = positions ?? api.subscriptions.get(subscriptionId) ?? { [PLAN_PRICE]: 1 };
        api.subscriptions.set(subscriptionId, { ...held });
        return {
          id: eventId ?? `evt_${crypto.randomUUID()}`,
          object: "event",
          api_version: "2026-04-22.dahlia",
          created,
          type: `customer.${type}`,
          livemode: false,
          pending_webhooks: 1,
          request: { id: null, idempotency_key: null },
          data: { object: { ...api.subscriptionObject(subscriptionId), ...subscription } },
        };
      };
      const post = async (event: ReturnType<typeof stripeEvent>, secret = WEBHOOK_SECRET) => {
        const payload = JSON.stringify(event);
        const signature = await signer.generateTestHeaderStringAsync({ payload, secret });
        return stack.app.request("/api/subscription/webhook/stripe", {
          method: "POST",
          body: payload,
          headers: { "stripe-signature": signature, "content-type": "application/json" },
        });
      };
      const deliver = async (event: ReturnType<typeof stripeEvent>, secret?: string) => {
        const response = await post(event, secret);
        expect(response.status).toBe(200);
        const answer: Row = await response.json();
        return answer;
      };
      /** Records the checkout the server opened, without which no created event is admitted. */
      const openCheckout = (priceId = PLAN_PRICE) =>
        openSubscriptionCheckout(account.systemWrite, {
          providerName: PROVIDER,
          providerSubscriptionId: subscriptionId,
          priceId,
        });

      return {
        ...account,
        subscriptionId,
        path: `/v1/subscriptions/${subscriptionId}`,
        /** Quantity per price at Stripe. */
        held: () => api.subscriptions.get(subscriptionId),
        stripeEvent,
        openCheckout,
        post,
        deliver,
        /** The tenant buys: its checkout is in the ledger and Stripe reports the subscription. */
        async subscribe(change: SubscriptionChange = {}, secret?: string) {
          await openCheckout(Object.keys(change.positions ?? {})[0]);
          return deliver(stripeEvent("subscription.created", change), secret);
        },
        update: (change: SubscriptionChange = {}) =>
          deliver(stripeEvent("subscription.updated", change)),
        cancel: (change: SubscriptionChange = {}) =>
          deliver(stripeEvent("subscription.deleted", { status: "canceled", ...change })),
        asSystemAdmin: colleagueOf(user, ["SystemAdmin"]),
      };
    },
  };
}
