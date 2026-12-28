// Two providers behind one catalog: which of them billing-plans lists, the choice at checkout, a
// switch that follows the subscription's own provider (hosted page or in the app) and the VAT
// note of each provider in the confirmation mail.

import { describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { storedEvents, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { storedAccount } from "../../__tests__/account-stage.ts";
import {
  CHECKOUT_CONSENT_RECORDED_EVENT_QN,
  CHECKOUT_OPENED_EVENT_QN,
  SUBSCRIPTION_UPDATED_EVENT_QN,
} from "../events.ts";
import type { BillingPlansResult } from "../types.ts";
import { SubscriptionEventTypes, SubscriptionFoundationQueries } from "../web/constants.ts";
import {
  CONSENT,
  CONSUMER_PROTECTION,
  consumerBillingSuite,
  planCatalog,
  stageProvider,
} from "./billing-stage.ts";

const HOSTED = "mock-hosted";
const IN_APP = "mock-in-app";
const { planSwitchPreview } = SubscriptionFoundationQueries;
const update = { providerName: IN_APP, type: SubscriptionEventTypes.updated, tier: "pro" };
const DEFAULT_VAT_NOTE = "Prices include VAT.";
const IN_APP_VAT_NOTE = "VAT is invoiced by the in-app provider.";
const IN_APP_CHECKOUT_NOTE = {
  de: "Der In-App-Anbieter ist Verkäufer.",
  en: "The in-app provider is the merchant of record.",
};
const PREVIEW = {
  amountDueNow: 667,
  tax: 106,
  currency: "eur",
  credit: 333,
  effectiveAt: "2026-11-01T10:00:00Z",
};
// The fixed code passes for any value; the window only lets the pre-fix code (separate locks)
// finish its webhook, so the test fails without the fix.
const WEBHOOK_OBSERVATION_WINDOW_MS = 300;

const hostedShop = {
  displayName: "Hosted Pay",
  currency: "eur",
  plans: [
    { tier: "starter", priceId: "hosted_starter", unitAmount: 900 },
    { tier: "pro", priceId: "hosted_pro", unitAmount: 1900 },
  ],
};
const inAppShop = {
  displayName: "In-App Pay",
  currency: "eur",
  plans: [
    { tier: "starter", priceId: "inapp_starter", unitAmount: 990 },
    { tier: "pro", priceId: "inapp_pro", unitAmount: 2990 },
  ],
};
const applies: { targetPriceId: string; tenantId: string }[] = [];
const heldApplies = new Map<string, Promise<void>>();
const inAppSwitch = {
  createPlanSwitchSession: undefined,
  previewPlanSwitch: async () => PREVIEW,
  applyPlanSwitch: async (
    _ctx: unknown,
    { targetPriceId, tenantId }: { targetPriceId: string; tenantId: string },
  ) => {
    applies.push({ targetPriceId, tenantId });
    await heldApplies.get(tenantId);
  },
};
const hosted = stageProvider(HOSTED, {}, hostedShop);
const inApp = stageProvider(IN_APP, inAppSwitch, inAppShop);

const copy = defineFeature("test-copy", (r) => {
  r.translations({
    keys: { "plan.starter.label": { en: "Starter" }, "plan.pro.label": { en: "Pro plan" } },
  });
});
const { stack, as, mails } = consumerBillingSuite({
  billing: {
    catalog: planCatalog({
      providerName: undefined,
      tierLabelKey: (tier) => `test-copy:plan.${tier}.label`,
    }),
    consumerProtection: {
      ...CONSUMER_PROTECTION,
      providerTexts: {
        [IN_APP]: {
          vatNote: { de: "USt. stellt der In-App-Anbieter aus.", en: IN_APP_VAT_NOTE },
          checkoutNote: IN_APP_CHECKOUT_NOTE,
        },
      },
    },
  },
  providers: [hosted, inApp],
  features: [copy],
});

type Buyer = ReturnType<typeof as>;
const buyerWithout = (provider: typeof hosted) => {
  const buyer = as();
  provider.setBillingEnabled(buyer.tenantId, false);
  return buyer;
};
const subscriberOf = async (providerName: string) => {
  const buyer = as();
  await buyer.send({ providerName, tier: "starter" });
  return buyer;
};
const amounts = ({ plans }: Pick<BillingPlansResult, "plans">) =>
  plans.map(({ price }) => price?.unitAmount);
const appliesOf = ({ tenantId }: Buyer) => applies.filter((call) => call.tenantId === tenantId);
const checkoutIdAt = (provider: typeof hosted, { tenantId }: Buyer) =>
  provider.opened.find((session) => session.tenantId === tenantId)?.checkoutId;

/** The payloads of one event type in the tenant's stream. */
const payloadsOf = async ({ tenantId }: Buyer, type: string) =>
  (await storedEvents(stack.db, { tenantId, type })).map(({ payload }) => payload);
/** The id of the one consent this tenant gave, for the in-app provider's pro plan. */
const consentIdOf = async (buyer: Buyer) => {
  const recorded = await payloadsOf(buyer, CHECKOUT_CONSENT_RECORDED_EVENT_QN);
  expect(recorded).toMatchObject([{ tier: "pro", providerName: IN_APP }]);
  const consentId = recorded[0]?.["consentId"];
  expect(consentId).toBeString();
  return consentId;
};

describe("billing-plans", () => {
  test("lists both with name, note and own prices; plans are the first one's", async () => {
    const { providers = [], plans } = await as().plans();
    expect(providers.map(({ name, displayName, note }) => ({ name, displayName, note }))).toEqual([
      { name: HOSTED, displayName: "Hosted Pay", note: undefined },
      { name: IN_APP, displayName: "In-App Pay", note: IN_APP_CHECKOUT_NOTE },
    ]);
    const [hostedAmounts, inAppAmounts] = providers.map(amounts);
    expect(hostedAmounts).toStrictEqual([900, 1900]);
    expect(inAppAmounts).toStrictEqual([990, 2990]);
    expect(plans).toEqual(providers[0]?.plans ?? []);
  });

  test("a single provider is listed only when it has a note to show", async () => {
    const hostedOnly = await buyerWithout(inApp).plans();
    expect(hostedOnly.providers).toBeUndefined();
    expect(amounts(hostedOnly)).toStrictEqual([900, 1900]);

    const inAppOnly = await buyerWithout(hosted).plans();
    expect(inAppOnly.providers?.map(({ name }) => name)).toEqual([IN_APP]);
    expect(amounts(inAppOnly)).toStrictEqual([990, 2990]);
  });

  test("a subscriber sees only the plans of the provider that holds the subscription", async () => {
    const result = await (await subscriberOf(IN_APP)).plans();
    expect(result.providers).toBeUndefined();
    expect(amounts(result)).toStrictEqual([990, 2990]);
    expect(result.inAppPlanSwitch).toBe(true);
    expect(result.plans.find(({ tier }) => tier === "pro")?.action).toBe("switch");
  });
});

describe("start-plan-checkout", () => {
  test("opens the named provider's price and records it on consent and ledger", async () => {
    const buyer = as();
    const reply = await buyer.startPlan("pro", { providerName: IN_APP, consent: CONSENT });
    expect(reply).toMatchObject({ url: "https://mock.example/checkout/inapp_pro" });
    expect(buyer.sessions("createCheckoutSession")).toEqual([
      expect.objectContaining({ priceId: "inapp_pro" }),
    ]);

    const providerCheckoutId = checkoutIdAt(inApp, buyer);
    expect(providerCheckoutId).toStartWith("cs_");
    const consentId = await consentIdOf(buyer);
    const opened = { providerName: IN_APP, providerCheckoutId, priceId: "inapp_pro", consentId };
    expect(await payloadsOf(buyer, CHECKOUT_OPENED_EVENT_QN)).toMatchObject([
      { ...opened, mode: "subscription" },
    ]);
  });

  test("refuses a missing choice and a provider that is not offered, opening nothing", async () => {
    const undecided = as();
    const missing = await undecided.startPlanRefusal("pro", { consent: CONSENT });
    expect(missing.i18nKey).toBe("billing-foundation.errors.providerRequired");
    expect(undecided.sessions("createCheckoutSession")).toEqual([]);

    const buyer = buyerWithout(inApp);
    const choice = { providerName: IN_APP, consent: CONSENT };
    const refusal = await buyer.startPlanRefusal("pro", choice);
    expect(refusal.i18nKey).toBe("billing-foundation.errors.providerNotOffered");
    expect(buyer.sessions("createCheckoutSession")).toEqual([]);
  });

  test("needs no choice when one provider is offered", async () => {
    const buyer = buyerWithout(inApp);
    await buyer.startPlan("pro", { consent: CONSENT });
    expect(buyer.sessions("createCheckoutSession")).toEqual([
      expect.objectContaining({ priceId: "hosted_pro" }),
    ]);
  });
});

describe("switching plans", () => {
  test("a hosted switch answers a url without a consent and has no preview", async () => {
    const buyer = await subscriberOf(HOSTED);
    const url = "https://mock.example/switch/hosted_pro";
    expect(await buyer.switchPlan("pro")).toEqual({ url });
    expect(appliesOf(buyer)).toEqual([]);

    const refusal = await stack.http.queryErr(planSwitchPreview, { tier: "pro" }, buyer.user);
    expect(refusal.i18nKey).toBe("billing-foundation.errors.planSwitchNotSupported");
  });

  test("the preview of an in-app switch answers the proration and the target price", async () => {
    const { user } = await subscriberOf(IN_APP);
    const price = { unitAmount: 2990, currency: "eur", interval: "month", intervalCount: 1 };
    expect(await stack.http.queryOk<unknown>(planSwitchPreview, { tier: "pro" }, user)).toEqual({
      preview: PREVIEW,
      target: { tier: "pro", ...price },
    });
  });

  test("an in-app switch needs a consent, and the provider's update carries it", async () => {
    const buyer = await subscriberOf(IN_APP);
    await buyer.switchPlanRefusal("pro");
    expect(appliesOf(buyer)).toEqual([]);

    expect(await buyer.switchPlan("pro", { consent: CONSENT })).toEqual({ applied: true });
    const { tenantId } = buyer;
    expect(appliesOf(buyer)).toEqual([{ targetPriceId: "inapp_pro", tenantId }]);
    const consentId = await consentIdOf(buyer);

    expect((await buyer.webhook(update)).status).toBe(200);
    const updates = await payloadsOf(buyer, SUBSCRIPTION_UPDATED_EVENT_QN);
    expect(updates).toMatchObject([{ tier: "pro", consentId }]);
  });

  test("a consent counts for one switch, a later one at the provider carries none", async () => {
    const buyer = await subscriberOf(IN_APP);
    await buyer.switchPlan("pro", { consent: CONSENT });
    const consentId = await consentIdOf(buyer);
    for (const tier of ["pro", "starter", "pro"]) {
      expect((await buyer.webhook({ ...update, tier })).status).toBe(200);
    }
    const updates = await payloadsOf(buyer, SUBSCRIPTION_UPDATED_EVENT_QN);
    expect(updates.map((payload) => [payload["tier"], payload["consentId"]])).toEqual([
      ["pro", consentId],
      ["starter", undefined],
      ["pro", undefined],
    ]);
  });

  test("a webhook during the switch waits for it and still carries the consent", async () => {
    const buyer = await subscriberOf(IN_APP);
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    heldApplies.set(buyer.tenantId, released);
    try {
      const switching = buyer.switchPlan("pro", { consent: CONSENT });
      await waitFor(() => appliesOf(buyer).length === 1);

      let webhookSettled = false;
      const webhook = buyer.webhook(update).finally(() => {
        webhookSettled = true;
      });
      await Bun.sleep(WEBHOOK_OBSERVATION_WINDOW_MS);
      expect(webhookSettled).toBe(false);

      release();
      expect(await switching).toEqual({ applied: true });
      expect((await webhook).status).toBe(200);
    } finally {
      release();
    }
    const consentId = await consentIdOf(buyer);
    const updates = await payloadsOf(buyer, SUBSCRIPTION_UPDATED_EVENT_QN);
    expect(updates).toMatchObject([{ tier: "pro", consentId }]);
  });
});

test.each([
  ["the in-app provider's own", inApp, IN_APP_VAT_NOTE, DEFAULT_VAT_NOTE],
  ["the default", hosted, DEFAULT_VAT_NOTE, IN_APP_VAT_NOTE],
])("the confirmation mail carries %s VAT note", async (_name, provider, note, otherNote) => {
  const { providerName } = provider;
  const buyer = as(await storedAccount(stack, { roles: ["TenantAdmin"] }));
  await buyer.startPlan("pro", { providerName, consent: CONSENT });
  const paid = { providerName, providerCheckoutId: checkoutIdAt(provider, buyer) };
  expect((await buyer.webhook(paid)).status).toBe(200);
  await stack.drainJobs();

  expect(mails).toHaveLength(1);
  expect(mails[0]?.html).toContain(note);
  expect(mails[0]?.html).not.toContain(otherNote);
});
