// The opt-in third checkbox: the buyer also confirms having read the legal documents.

import { describe, expect, test } from "bun:test";
import {
  consentTextVersion,
  documentsAcknowledgementTextFor,
} from "../consumer-protection/consent-text.ts";
import type { ConsumerProtectionOptions } from "../types.ts";
import {
  CONSUMER_PROTECTION,
  consentIn,
  consumerBillingSuite,
  PROVIDER,
  planCatalog,
  refusedWith,
  stageProvider,
} from "./billing-stage.ts";

const { legalLinks } = CONSUMER_PROTECTION;
const WITHOUT_REFUND = { ...CONSUMER_PROTECTION, documentsAcknowledgement: true };
const WITH_REFUND = { ...WITHOUT_REFUND, legalLinks: { ...legalLinks, refund: "/legal/refund" } };
const OWN_REFUND = {
  ...WITHOUT_REFUND,
  providerTexts: { [PROVIDER]: { refundLink: "/legal/provider-refund" } },
};
const OTHERS_REFUND = {
  ...WITHOUT_REFUND,
  providerTexts: { "another-provider": { refundLink: "/legal/other-refund" } },
};

const switched: string[] = [];
const provider = stageProvider(PROVIDER, {
  createPlanSwitchSession: undefined,
  previewPlanSwitch: async () => ({
    amountDueNow: 667,
    tax: 106,
    currency: "usd",
    credit: 333,
    effectiveAt: "2030-06-01T00:00:00Z",
  }),
  applyPlanSwitch: async (_ctx, { tenantId }) => {
    switched.push(tenantId);
  },
});
const suiteWith = (consumerProtection: ConsumerProtectionOptions) =>
  consumerBillingSuite({
    billing: { catalog: planCatalog(), consumerProtection },
    providers: [provider],
  });
const shop = suiteWith(WITH_REFUND);
const shopWithoutOption = suiteWith({ ...WITH_REFUND, documentsAcknowledgement: undefined });
const shopWithOwnRefund = suiteWith(OWN_REFUND);
const shopWithOthersRefund = suiteWith(OTHERS_REFUND);

type Buyer = Awaited<ReturnType<typeof shop.buyer>>;
const checkoutsOf = (buyer: Buyer) => buyer.sessions("createCheckoutSession");
const switchesOf = ({ tenantId }: Buyer) =>
  switched.filter((switchedFor) => switchedFor === tenantId);

const versionFor = (options: ConsumerProtectionOptions, providerName?: string) =>
  consentTextVersion("de", documentsAcknowledgementTextFor(options, "de", providerName));
const VERSION = versionFor(WITH_REFUND);
const consentWith = (documentsAcknowledged?: boolean, version = VERSION) =>
  consentIn("de", { consentTextVersion: version, documentsAcknowledged });
const OUTDATED = refusedWith("consent_text_outdated");

describe("with the option on", () => {
  test.each([
    [
      "a plan checkout",
      () => shop.buyer(),
      (buyer: Buyer, consent: object) => buyer.startPlan("pro", { consent }),
      (buyer: Buyer, consent: object) => buyer.startPlanRefusal("pro", { consent }),
      checkoutsOf,
    ],
    [
      "a checkout by price",
      () => shop.buyer(),
      (buyer: Buyer, consent: object) => buyer.checkout({ consent }),
      (buyer: Buyer, consent: object) => buyer.checkoutRefusal({ consent }),
      checkoutsOf,
    ],
    [
      "a plan switch",
      async () => {
        const subscriber = await shop.buyer();
        await subscriber.send({ tier: "starter", currentPeriodEnd: "2030-06-01T00:00:00Z" });
        return subscriber;
      },
      async (buyer: Buyer, consent: object) =>
        expect(await buyer.switchPlan("pro", { consent })).toEqual({ applied: true }),
      (buyer: Buyer, consent: object) => buyer.switchPlanRefusal("pro", { consent }),
      switchesOf,
    ],
  ])("%s needs the box ticked and stores that it was", async (_case, start, buy, refuse, done) => {
    const buyer = await start();
    for (const consent of [consentWith(), consentWith(false)]) {
      expect(await refuse(buyer, consent)).toMatchObject(refusedWith("consent_required"));
    }
    expect(done(buyer)).toEqual([]);
    expect(await buyer.consents()).toEqual([]);

    await buy(buyer, consentWith(true));
    expect(done(buyer)).toHaveLength(1);
    const consents = await buyer.consents();
    expect(consents).toHaveLength(1);
    expect(consents[0]?.payload).toMatchObject({
      documentsAcknowledged: true,
      consentTextVersion: VERSION,
    });
  });

  test("the wording without the box is outdated", async () => {
    const buyer = await shop.buyer();
    const consent = consentWith(true, consentTextVersion("de"));
    expect(await buyer.startPlanRefusal("pro", { consent })).toMatchObject(OUTDATED);
    expect(checkoutsOf(buyer)).toEqual([]);
  });

  test("the plans carry text, version and refund link", async () => {
    const { consumerProtection } = await (await shop.buyer()).plans();
    expect(consumerProtection?.consentTexts).toMatchObject({
      de: {
        documentsAcknowledgement: expect.stringContaining("Erstattungsrichtlinie"),
        consentTextVersion: VERSION,
      },
      en: { documentsAcknowledgement: expect.stringContaining("Refund Policy") },
    });
    expect(consumerProtection?.legalLinks.de.refund).toBe("/legal/refund");
  });
});

test("with the option off neither text nor version change and no box is needed", async () => {
  const buyer = await shopWithoutOption.buyer();
  const de = (await buyer.plans()).consumerProtection?.consentTexts.de;
  expect(de?.consentTextVersion).toBe(consentTextVersion("de"));
  expect(de?.documentsAcknowledgement).toBeUndefined();

  await buyer.startPlan("pro", { consent: consentIn("de") });
  expect(checkoutsOf(buyer)).toHaveLength(1);
});

describe("a refund link of one provider", () => {
  test("changes that provider's text and version, not the general ones", async () => {
    const buyer = await shopWithOwnRefund.buyer();
    const { providers, consumerProtection } = await buyer.plans();
    const view = providers?.find(({ name }) => name === PROVIDER)?.consumerProtection;
    const version = versionFor(OWN_REFUND, PROVIDER);
    expect(view?.legalLinks.de.refund).toBe("/legal/provider-refund");
    expect(view?.consentTexts.de.documentsAcknowledgement).toContain("Erstattungsrichtlinie");
    expect(view?.consentTexts.de.consentTextVersion).toBe(version);
    expect(consumerProtection?.legalLinks.de.refund).toBeUndefined();

    const general = consentWith(true, versionFor(WITHOUT_REFUND));
    const providerName = PROVIDER;
    const refusal = await buyer.startPlanRefusal("pro", { providerName, consent: general });
    expect(refusal).toMatchObject(OUTDATED);

    await buyer.startPlan("pro", { providerName, consent: consentWith(true, version) });
    expect((await buyer.consents()).map(({ payload }) => payload)).toMatchObject([
      { providerName, documentsAcknowledged: true, consentTextVersion: version },
    ]);
  });

  test("does not show up for another provider", async () => {
    const { providers, consumerProtection } = await (await shopWithOthersRefund.buyer()).plans();
    expect(providers).toBeUndefined();
    expect(consumerProtection?.consentTexts.de.consentTextVersion).toBe(versionFor(WITHOUT_REFUND));
    expect(consumerProtection?.legalLinks.de.refund).toBeUndefined();
    expect(consumerProtection?.legalLinks.en.refund).toBeUndefined();
  });
});
