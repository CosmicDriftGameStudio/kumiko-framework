import { beforeEach } from "bun:test";
import { type SessionUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  createTestEnvelopeCipher,
  createTestMasterKeyProvider,
  emptyStackBeforeEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { BASE_URL, billingSuite } from "../../billing-foundation/__tests__/billing-stage.ts";
import type { BillingFoundationOptions } from "../../billing-foundation/types.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createSecretsContext, createSecretsFeature } from "../../secrets/index.ts";
import { PADDLE_CHECKOUT_PATH, PADDLE_PROVIDER_NAME } from "../constants.ts";
import { createSubscriptionPaddleFeature } from "../feature.ts";
import {
  createSendMock,
  envelope,
  type RecordedCall,
  TEST_API_KEY,
  TEST_WEBHOOK_SECRET,
  webhookHeaders,
} from "./paddle-test-kit.ts";

type Row = Record<string, unknown>;

export const ONE_OFF_PRICE = "pri_topup";

const monthlyPrice = (id: string) => ({
  id,
  unit_price: { amount: "990", currency_code: "EUR" },
  billing_cycle: { interval: "month", frequency: 1 },
  status: "active",
  custom_data: null,
  product: { custom_data: null },
});

/** The billing suite with the real Paddle plugin. Paddle's API is replaced at the plugin's `send`,
 *  because its egress refuses private hosts. Every test starts with an empty stack. */
export function paddleSuite(
  options: Pick<TestStackOptions, "jobs"> & {
    readonly billing?: BillingFoundationOptions;
    readonly context?: Row;
  } = {},
) {
  const { context, ...billingOptions } = options;
  const listed: Row[] = [];
  const isTransactions = ({ url }: RecordedCall) => new URL(url).pathname.endsWith("/transactions");
  const { send, calls } = createSendMock((call) => {
    const { pathname, searchParams } = new URL(call.url);
    if (pathname.endsWith("/prices")) {
      return { body: { data: (searchParams.get("id") ?? "").split(",").map(monthlyPrice) } };
    }
    if (!isTransactions(call)) return { body: {} };
    if (call.method === "GET") {
      return { body: { data: listed, meta: { pagination: { has_more: false } } } };
    }
    const id = `txn_${transactions("POST").length}`;
    const checkout = { url: `${BASE_URL}${PADDLE_CHECKOUT_PATH}?_ptxn=${id}` };
    return { body: { data: { id, checkout } } };
  });
  const transactions = (method: "GET" | "POST") =>
    calls.filter((call) => call.method === method && isTransactions(call));

  const configEncryption = createTestEnvelopeCipher();
  const configResolver = createConfigResolver({ cipher: configEncryption });
  const masterKeyProvider = createTestMasterKeyProvider();
  const suite = billingSuite({
    ...billingOptions,
    providers: [],
    features: [
      createSecretsFeature(),
      // No clientToken fallback on purpose: the checkout page must read it from config.
      createSubscriptionPaddleFeature({
        apiKey: TEST_API_KEY,
        webhookSecret: TEST_WEBHOOK_SECRET,
        priceToTier: { pri_starter: "starter", pri_pro: "pro" },
        oneOffPriceIds: [ONE_OFF_PRICE],
        send,
      }),
    ],
    masterKeyProvider,
    extraContext: ({ db, registry }) => ({
      configResolver,
      configEncryption,
      configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
      secrets: createSecretsContext({ db, masterKeyProvider, registry }),
      ...context,
    }),
  });
  const { stack } = suite;
  emptyStackBeforeEachTest(stack);
  beforeEach(() => {
    listed.length = 0;
    calls.length = 0;
  });
  const operator: SessionUser = { ...userOfNewTenant(["SystemAdmin"]), tenantId: SYSTEM_TENANT_ID };

  return {
    ...suite,
    /** What Paddle answers when the plugin lists its transactions. */
    listed,
    /** Every request to Paddle in this test. */
    calls,
    /** The requests that list (GET) or open (POST) a transaction. */
    transactions,
    /** Sets a key of the plugin for the whole system, as the operator's settings screen does. */
    configure: (key: string, value: string | boolean) =>
      stack.http.writeOk(
        "config:write:set",
        { key: `subscription-paddle:config:${key}`, value, scope: "system" },
        operator,
      ),
    /** Delivers a Paddle event with a valid signature, unless another `secret` signs it. */
    async deliver(
      type: string,
      data: unknown,
      { eventId = `evt_${crypto.randomUUID()}`, secret = TEST_WEBHOOK_SECRET } = {},
    ) {
      const body = envelope(type, data, eventId);
      const timestamp = String(Math.floor(getTemporal().Now.instant().epochMilliseconds / 1000));
      return stack.app.request(`/api/subscription/webhook/${PADDLE_PROVIDER_NAME}`, {
        method: "POST",
        body,
        headers: {
          ...webhookHeaders({ timestamp, body, secret }),
          "content-type": "application/json",
        },
      });
    },
  };
}

/** A completed one-off purchase as Paddle reports it. */
export const purchase = (id: string, custom_data: Row, item: Row = {}) => ({
  id,
  subscription_id: null,
  customer_id: `ctm_${id}`,
  custom_data,
  items: [{ price: { id: ONE_OFF_PRICE }, ...item }],
});
