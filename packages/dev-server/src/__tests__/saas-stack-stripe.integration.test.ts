// composeSaasStack with the Stripe billing option: a webhook signed by Stripe sets the tier.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac, randomBytes } from "node:crypto";
import { SubscriptionFoundationHandlers } from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createSubscriptionStripeFeature } from "@cosmicdrift/kumiko-bundled-features/subscription-stripe";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { TierEngineQueries } from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { resolveBillingOption } from "@cosmicdrift/kumiko-server-runtime/boot-options/billing";
import {
  createTestEnvelopeCipher,
  expectSuccess,
  resetPiiSubjectKmsForTests,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { composeSaasStack } from "../compose-stacks.ts";
import { devServers } from "./dev-server-stage.ts";

const API_KEY = "test-stripe-api-key";
const WEBHOOK_SECRET = `whsec_${randomBytes(16).toString("hex")}`;
const PRO_PRICE_ID = "price_pro_monthly";
const CHECKOUT_ID = "cs_saas_stack_1";

const { stackOf, stopLater } = devServers(afterAll);
let stack: TestStack;
let webhookPath: string;

// Stripe's v1 scheme: HMAC-SHA256 over "<timestamp>.<payload>".
function stripeSignatureHeader(payload: string): string {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", WEBHOOK_SECRET)
    .update(`${timestamp}.${payload}`)
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

const listOf = (item: object) => ({ object: "list", data: [item], has_more: false });

const subscriptionCreatedEvent = (tenantId: string): string =>
  JSON.stringify({
    id: "evt_saas_stack_1",
    object: "event",
    api_version: "2026-04-22.dahlia",
    created: 1_770_000_000,
    type: "customer.subscription.created",
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: {
      object: {
        id: "sub_saas_stack_1",
        object: "subscription",
        customer: "cus_saas_stack_1",
        status: "active",
        metadata: { tenantId },
        items: listOf({
          id: "si_saas_stack_1",
          object: "subscription_item",
          current_period_end: 1_780_000_000,
          price: { id: PRO_PRICE_ID, object: "price" },
        }),
      },
    },
  });

const postWebhook = (body: string, signature: Record<string, string> = {}) =>
  stack.app.request(webhookPath, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...signature },
  });

beforeAll(async () => {
  // customer.subscription.created looks its checkout session up at Stripe; this local API answers
  // with the checkout that the test recorded.
  const stripeApi = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: ({ url }) => {
      const { pathname } = new URL(url);
      if (pathname !== "/v1/checkout/sessions") return new Response("{}", { status: 404 });
      const checkout = { id: CHECKOUT_ID, object: "checkout.session" };
      return Response.json({ ...listOf(checkout), url: pathname });
    },
  });
  stopLater({ stop: () => stripeApi.stop(true) });

  const billing = resolveBillingOption(
    { stripe: { priceToTier: { [PRO_PRICE_ID]: "pro" } }, defaultTier: "free" },
    { STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, STRIPE_API_KEY: API_KEY },
  );
  webhookPath = billing.route.path.replace(":providerName", "stripe");

  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  const noExtras = { features: [], caps: {} };

  stack = await stackOf(
    setupTestStack({
      features: [
        createConfigFeature(),
        createSecretsFeature(),
        createTenantFeature(),
        createComplianceProfilesFeature(),
        createTenantLifecycleFeature(),
        ...composeSaasStack({
          billing: "stripe",
          tiers: { defaultTier: "free", tierMap: { free: noExtras, pro: noExtras } },
        }),
        createSubscriptionStripeFeature({
          priceToTier: { [PRO_PRICE_ID]: "pro" },
          apiKey: API_KEY,
          webhookSecret: WEBHOOK_SECRET,
          clientConfig: {
            host: "127.0.0.1",
            port: stripeApi.port,
            protocol: "http",
            maxNetworkRetries: 0,
          },
        }),
      ],
      masterKeyProvider,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, masterKeyProvider, registry }),
      }),
      extraRoutes: [billing.route],
    }),
  );
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterAll(() => resetPiiSubjectKmsForTests());

describe("composeSaasStack with the Stripe billing option", () => {
  test("a signed subscription webhook assigns the mapped tier", async () => {
    const admin = userOfNewTenant(["SystemAdmin"]);
    const { tenantId } = admin;
    expectSuccess(
      await stack.dispatcher.write(
        SubscriptionFoundationHandlers.recordCheckoutOpened,
        {
          providerName: "stripe",
          providerCheckoutId: CHECKOUT_ID,
          priceId: PRO_PRICE_ID,
          mode: "subscription",
        },
        createSystemUser(tenantId, ["SystemAdmin"]),
      ),
    );
    const payload = subscriptionCreatedEvent(tenantId);
    const response = await postWebhook(payload, {
      "stripe-signature": stripeSignatureHeader(payload),
    });
    expect(response.status).toBe(200);
    expect(await stack.http.queryOk(TierEngineQueries.list, {}, admin)).toMatchObject({
      rows: [{ tenantId, tier: "pro" }],
    });
  });

  test("an unsigned webhook is rejected", async () => {
    const { tenantId } = userOfNewTenant();
    expect((await postWebhook(subscriptionCreatedEvent(tenantId))).status).toBe(401);
  });
});
