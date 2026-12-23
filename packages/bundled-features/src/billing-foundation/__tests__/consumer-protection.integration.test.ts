// What a consumer has to agree to before anything is charged: a plan checkout, a one-off
// payment, and a charge an app raises on a running subscription.

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { probeWriteHandler, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import { consentPayloadSchema, requireChargeConsent } from "../consumer-protection/consent-gate.ts";
import { CONSENT_TEXTS, consentTextVersion } from "../consumer-protection/consent-text.ts";
import { CHECKOUT_OPENED_EVENT_QN } from "../events.ts";
import {
  CONSENT,
  CONSUMER_PROTECTION,
  consentIn,
  consumerBillingSuite,
  PROVIDER,
  planCatalog,
  refusedWith,
  stageProvider,
  TERMS,
  TOPUP_PRICE,
} from "./billing-stage.ts";

const BAD_LABEL_PRICE = "price_badlabel";
const UNLISTED_PRICE = "price_unlisted";
const SEAT = { tier: "seat", priceId: "price_seat", unitAmount: 500 };
const PACK = { labelKey: "shop:pack.credits", params: { count: 500, name: "Pack" } };
const LABELS = new Map([
  [TOPUP_PRICE, PACK],
  [BAD_LABEL_PRICE, { ...PACK, params: { count: 1, name: "x".repeat(101) } }],
]);
const TOPUP = { priceId: TOPUP_PRICE, mode: "payment" };
const PAID_TOPUP = { ...TOPUP, consent: CONSENT };

const provider = stageProvider(
  PROVIDER,
  { oneOffPriceIds: [TOPUP_PRICE, UNLISTED_PRICE, BAD_LABEL_PRICE] },
  {
    plans: [
      { tier: "starter", priceId: "price_starter", unitAmount: 900 },
      { tier: "pro", priceId: "price_pro", unitAmount: 1900 },
      SEAT,
    ],
    oneOffPrices: [
      { priceId: TOPUP_PRICE, unitAmount: 500 },
      { priceId: BAD_LABEL_PRICE, unitAmount: 500 },
    ],
  },
);
const withoutPrices = stageProvider("no-prices", { retrievePrices: undefined });

const chargeHandler = (name: string, priceId: string, afterConsent = async () => {}) =>
  probeWriteHandler(
    name,
    z.object({ consent: consentPayloadSchema.optional() }).strict(),
    async (ctx, { consent }) => {
      const orderItem = { labelKey: "charge-app:seat.label" };
      const charge = { tier: null, priceId, providerName: PROVIDER, orderItem };
      const recorded = await requireChargeConsent(ctx, consent, charge);
      await afterConsent();
      return recorded;
    },
  );
const chargeApp = defineFeature("charge-app", (r) => {
  r.requires({ features: ["billing-foundation"] });
  r.writeHandler(chargeHandler("add-seat", SEAT.priceId));
  r.writeHandler(chargeHandler("add-unknown-price", "price_unknown"));
  const providerFails = async () => {
    throw new Error("provider call failed");
  };
  r.writeHandler(chargeHandler("add-seat-provider-fails", SEAT.priceId, providerFails));
  r.translations({ keys: { "seat.label": { en: "Additional app" } } });
});
const ADD_SEAT = "charge-app:write:add-seat";

const suiteWith = (termsTextBlock: string) =>
  consumerBillingSuite({
    billing: {
      catalog: planCatalog(),
      consumerProtection: {
        ...CONSUMER_PROTECTION,
        termsTextBlock,
        oneOffItemLabel: async (_ctx, priceId) => LABELS.get(priceId),
      },
    },
    providers: [provider, withoutPrices],
    features: [chargeApp],
  });
const shop = suiteWith(CONSUMER_PROTECTION.termsTextBlock);
const shopWithoutTerms = suiteWith("never-published");

type Buyer = Awaited<ReturnType<typeof shop.buyer>>;

const checkoutsOf = (buyer: Buyer) => buyer.sessions("createCheckoutSession");
const expectNothingAgreed = async (buyer: Buyer) => {
  expect(checkoutsOf(buyer)).toEqual([]);
  expect(await buyer.consents()).toEqual([]);
};
/** The consent the ledger ties to the one checkout this buyer opened. */
const consentIdInLedger = async (aggregateId: string) => {
  const where = { aggregateId, type: CHECKOUT_OPENED_EVENT_QN };
  const opened = await storedEvents(shop.stack.db, where);
  expect(opened).toHaveLength(1);
  const consentId = opened[0]?.payload["consentId"];
  expect(consentId).toBeString();
  return consentId;
};

describe("without a valid consent nothing is sold", () => {
  test.each([
    ["no consent", undefined, "consent_required"],
    [
      "an unchecked box",
      consentIn("de", { withdrawalLossAcknowledged: false }),
      "consent_required",
    ],
    [
      "an outdated wording",
      consentIn("de", { consentTextVersion: "0000000000000000" }),
      "consent_text_outdated",
    ],
  ])("%s", async (_case, consent, reason) => {
    const buyer = await shop.buyer();
    const refused = refusedWith(reason);
    expect(await buyer.startPlanRefusal("pro", { consent })).toMatchObject(refused);
    expect(await buyer.checkoutRefusal({ ...TOPUP, consent })).toMatchObject(refused);
    expect(await buyer.refusal(ADD_SEAT, { consent })).toMatchObject(refused);
    await expectNothingAgreed(buyer);
  });

  test("terms that were never published", async () => {
    const buyer = await shopWithoutTerms.buyer();
    const refused = refusedWith("terms_unavailable");
    const consent = consentIn("de");
    expect(await buyer.startPlanRefusal("pro", { consent })).toMatchObject(refused);
    expect(await buyer.refusal(ADD_SEAT, { consent: CONSENT })).toMatchObject(refused);
    await shopWithoutTerms.stack.drainJobs();

    await expectNothingAgreed(buyer);
    expect(shopWithoutTerms.mails).toEqual([]);
  });
});

describe("a checkout with consent", () => {
  test("for a plan stores price, wording and terms under the checkout's ledger id", async () => {
    const buyer = await shop.buyer();
    await buyer.startPlan("pro", { consent: consentIn("de", { locale: "de-AT" }) });

    const submitMessage = expect.stringContaining("Abonnement");
    expect(checkoutsOf(buyer)).toHaveLength(1);
    expect(checkoutsOf(buyer)).toMatchObject([{ locale: "de", submitMessage }]);
    const aggregateId = subscriptionAggregateId(buyer.tenantId);
    const [consent, ...others] = await buyer.consents();
    expect(others).toEqual([]);
    expect(consent?.aggregateId).toBe(aggregateId);
    expect(consent?.payload).toEqual({
      consentId: await consentIdInLedger(aggregateId),
      mode: "subscription",
      tier: "pro",
      priceId: "price_pro",
      providerName: PROVIDER,
      unitAmount: 1900,
      currency: "usd",
      interval: "month",
      intervalCount: 1,
      consentTextVersion: consentTextVersion("de"),
      termsHash: createHash("sha256").update(TERMS.de).digest("hex"),
      termsTemplateVersion: 1,
      locale: "de",
      actorUserId: buyer.user.id,
    });
  });

  test("for a one-off payment is stored with the payment and names the item", async () => {
    const buyer = await shop.buyer();
    await buyer.checkout(PAID_TOPUP);

    expect(checkoutsOf(buyer)).toHaveLength(1);
    expect(checkoutsOf(buyer)[0]?.["submitMessage"]).toContain("one-off");
    const aggregateId = paymentAggregateId(buyer.tenantId);
    const consents = await buyer.consents();
    expect(consents).toHaveLength(1);
    expect(consents).toMatchObject([
      {
        aggregateId,
        payload: {
          consentId: await consentIdInLedger(aggregateId),
          mode: "payment",
          tier: null,
          priceId: TOPUP_PRICE,
          unitAmount: 500,
          interval: null,
          locale: "en",
          itemLabelKey: PACK.labelKey,
          itemLabelParams: PACK.params,
        },
      },
    ]);
  });

  test("is not stored when the provider fails", async () => {
    const buyer = await shop.buyer();
    provider.refusing.set(buyer.tenantId, new Error("provider down"));
    const failure = await buyer.startPlanRefusal("pro", { consent: consentIn("de") });
    expect(failure.httpStatus).toBe(500);
    await expectNothingAgreed(buyer);
  });
});

describe("what fails before the provider is asked", () => {
  test("is named before a missing consent is", async () => {
    const disabled = await shop.buyer();
    provider.setBillingEnabled(disabled.tenantId, false);
    expect(await disabled.checkoutRefusal()).toMatchObject(refusedWith("feature_disabled", 403));
    expect(checkoutsOf(disabled)).toEqual([]);

    const subscriber = await shop.buyer();
    await subscriber.send();
    const conflict = await subscriber.checkoutRefusal();
    expect(conflict.httpStatus).toBe(409);
    expect(JSON.stringify(conflict)).not.toContain("consent_required");

    const unknown = await (await shop.buyer()).checkoutRefusal({ priceId: "price_nope" });
    expect(unknown).toMatchObject(refusedWith("unknown_price"));
  });

  test("a price the provider does not list", async () => {
    const buyer = await shop.buyer();
    const refused = refusedWith("price_unavailable");
    const unlisted = { ...PAID_TOPUP, priceId: UNLISTED_PRICE };
    expect(await buyer.checkoutRefusal(unlisted)).toMatchObject(refused);
    const charge = await buyer.refusal("charge-app:write:add-unknown-price", { consent: CONSENT });
    expect(charge).toMatchObject(refused);
    await expectNothingAgreed(buyer);
  });

  test.each([
    ["an item label too long to store", { priceId: BAD_LABEL_PRICE }, 500],
    ["a provider that reports no prices", { providerName: "no-prices" }, 500],
    ["an item label sent by the client", { orderItem: { labelKey: "x" } }, 400],
  ])("%s", async (_case, change, status) => {
    const buyer = await shop.buyer();
    const failure = await buyer.checkoutRefusal({ ...PAID_TOPUP, ...change });
    expect(failure.httpStatus).toBe(status);
    await expectNothingAgreed(buyer);
  });
});

describe("a charge on a running subscription", () => {
  test("with consent is stored and confirmed by one mail", async () => {
    const buyer = await shop.buyer();
    const { consentId } = await buyer.write(ADD_SEAT, { consent: CONSENT });
    await shop.stack.drainJobs();

    expect(consentId).toBeString();
    const consents = await buyer.consents();
    expect(consents).toHaveLength(1);
    expect(consents[0]?.payload).toMatchObject({
      consentId,
      mode: "subscription",
      priceId: SEAT.priceId,
      unitAmount: 500,
      currency: "usd",
      interval: "month",
      itemLabelKey: "charge-app:seat.label",
      isChargeOnRunningContract: true,
      actorUserId: buyer.user.id,
    });
    expect(await buyer.confirmations()).toHaveLength(1);
    expect(shop.mails).toHaveLength(1);
    expect(buyer.mails()[0]?.html).toContain(CONSENT_TEXTS.en.earlyPerformance);
  });

  test("takes its consent back when the provider call after it fails", async () => {
    const buyer = await shop.buyer();
    const payload = { consent: CONSENT };
    const failure = await buyer.refusal("charge-app:write:add-seat-provider-fails", payload);
    await shop.stack.drainJobs();

    expect(failure.httpStatus).toBe(500);
    expect(await buyer.consents()).toEqual([]);
    expect(await buyer.confirmations()).toEqual([]);
    expect(shop.mails).toEqual([]);
  });

  test("cannot have its consent recorded over HTTP", async () => {
    const buyer = await shop.buyer();
    const payload = { consent: CONSENT, tier: null, priceId: SEAT.priceId, providerName: PROVIDER };
    const failure = await buyer.refusal("billing-foundation:write:record-charge-consent", payload);
    expect(failure.httpStatus).toBe(404);
    expect(await buyer.consents()).toEqual([]);
  });
});

test("the plans carry the consent texts' versions and the legal links", async () => {
  const { legalLinks } = CONSUMER_PROTECTION;
  expect((await (await shop.buyer()).plans()).consumerProtection).toMatchObject({
    consentTexts: {
      de: { consentTextVersion: consentTextVersion("de") },
      en: { consentTextVersion: consentTextVersion("en") },
    },
    legalLinks: { de: legalLinks, en: legalLinks },
  });
});
