// § 312f: the buyer gets the contract confirmed by mail, once per consent, as soon as the
// provider reports the purchase.

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { configuredPiiSubjectKms, isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { writtenAt } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { TemplateResolverHandlers } from "../../template-resolver/index.ts";
import { UserHandlers } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import { CONSENT_TEXTS } from "../consumer-protection/consent-text.ts";
import type { SubscriptionEvent } from "../types.ts";
import {
  SubscriptionEventTypes,
  SubscriptionFoundationHandlers,
  SubscriptionStatuses,
} from "../web/constants.ts";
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

const PACK = { labelKey: "shop-copy:credits.pack.label", params: { count: 500 } };
const FORMATTED_TERMS = [
  "## Cancellation",
  "",
  "**Right to cancel.** You have the right to cancel within *14 days*.",
  "",
  "- Write to [support](mailto:support@example.com)",
].join("\n");

const provider = stageProvider(PROVIDER, {
  createPlanSwitchSession: undefined,
  previewPlanSwitch: async () => ({
    amountDueNow: 667,
    tax: 106,
    currency: "usd",
    credit: 333,
    effectiveAt: "2026-11-01T10:00:00Z",
  }),
  applyPlanSwitch: async () => {},
});
const copy = defineFeature("shop-copy", (r) => {
  r.translations({
    keys: {
      "plan.pro.label": { en: "Pro plan" },
      "credits.pack.label": { en: "{count} credits" },
    },
  });
});
const suiteWith = (terms: typeof TERMS) =>
  consumerBillingSuite({
    billing: {
      catalog: planCatalog({ tierLabelKey: (tier) => `shop-copy:plan.${tier}.label` }),
      consumerProtection: {
        ...CONSUMER_PROTECTION,
        oneOffItemLabel: async (_ctx, priceId) => (priceId === TOPUP_PRICE ? PACK : undefined),
      },
    },
    providers: [provider],
    features: [copy],
    terms,
  });
const shop = suiteWith(TERMS);
const shopWithFormattedTerms = suiteWith({ ...TERMS, en: FORMATTED_TERMS });

type Buyer = Awaited<ReturnType<typeof shop.buyer>>;

/** The checkout this buyer opened last, the way the provider's events name it. */
const checkoutOf = ({ tenantId }: Buyer) => {
  const opened = provider.opened.findLast((session) => session.tenantId === tenantId);
  return { providerCheckoutId: opened?.checkoutId };
};
const report = async (buyer: Buyer, change: Partial<SubscriptionEvent>) =>
  expect((await buyer.webhook(change)).status).toBe(200);
const consentIds = async (events: ReturnType<Buyer["consents"]>) =>
  (await events).map(({ payload }) => payload["consentId"]);

const buyerWithCheckout = async (
  locale: keyof typeof TERMS,
  account?: Parameters<typeof shop.buyer>[0],
  { buyer: newBuyer } = shop,
) => {
  const buyer = await newBuyer(account);
  await buyer.startPlan("pro", { consent: consentIn(locale) });
  return buyer;
};
/** The one mail that follows when the provider reports this buyer's checkout as paid. */
const confirmationFor = async (buyer: Buyer, { stack, mails } = shop) => {
  await report(buyer, checkoutOf(buyer));
  await stack.drainJobs();
  expect(mails).toHaveLength(1);
  const [mail] = buyer.mails();
  if (!mail) throw new Error("the confirmation went to somebody else");
  return mail;
};
const forgetSubject = ({ user }: Buyer) =>
  configuredPiiSubjectKms()?.eraseKey(
    { kind: "user", userId: user.id },
    { requestId: "contract-confirmation", userId: user.id, eraseReason: "test" },
  );

describe("the confirmation of a subscription", () => {
  test("names plan, price, VAT, consents and the full terms in German", async () => {
    const buyer = await buyerWithCheckout("de");
    const { subject, html } = await confirmationFor(buyer);

    expect(subject).toBe("Vertragsbestätigung");
    for (const part of [
      "Tarif: Pro plan",
      "19,00",
      "Preise inkl. USt.",
      CONSENT_TEXTS.de.earlyPerformance,
      CONSENT_TEXTS.de.withdrawalLoss,
      TERMS.de,
      "billing@example.com",
    ]) {
      expect(html).toContain(part);
    }
    const [consentId] = await consentIds(buyer.consents());
    expect(consentId).toBeString();
    expect((await buyer.confirmations()).map(({ payload }) => payload)).toMatchObject([
      { consentId, locale: "de", termsTemplateVersion: 1 },
    ]);
    // The address reaches the mail in clear although the account stores it encrypted.
    const [stored] = await selectMany(shop.stack.db, userTable, { id: buyer.user.id });
    expect(isPiiCiphertext(stored?.["email"])).toBe(true);
  });

  test("follows the language of the consent", async () => {
    const { subject, html } = await confirmationFor(await buyerWithCheckout("en"));
    expect(subject).toBe("Contract confirmation");
    expect(html).toContain("Plan: Pro plan");
    expect(html).toContain("Prices include VAT.");
    expect(html).toContain(CONSENT_TEXTS.en.earlyPerformance);
    expect(html).toContain(TERMS.en);
  });

  test("shows Markdown in the terms as formatting, never as markers", async () => {
    const buyer = await buyerWithCheckout("en", {}, shopWithFormattedTerms);
    const { html, text } = await confirmationFor(buyer, shopWithFormattedTerms);
    expect(html).toContain("<strong>Right to cancel.</strong>");
    expect(html).toContain("<em>14 days</em>");
    expect(html).toContain("<strong>Cancellation</strong>");
    expect(html).toContain('href="mailto:support@example.com"');
    expect(html).not.toContain("**");
    expect(html).not.toContain("&lt;");
    expect(text).toContain("Right to cancel.");
    expect(text).not.toContain("**");
  });

  test("carries the operator's terms even if the tenant has a block of the same name", async () => {
    const buyer = await shop.buyer();
    await buyer.systemWrite(TemplateResolverHandlers.set, {
      slug: CONSUMER_PROTECTION.termsTextBlock,
      locale: "en",
      title: "Own terms",
      content: "Tenant-authored replacement terms",
      contentFormat: "markdown",
    });
    await buyer.startPlan("pro", { consent: CONSENT });
    const [consent] = await buyer.consents();
    const termsHash = createHash("sha256").update(TERMS.en).digest("hex");
    expect(consent?.payload["termsHash"]).toBe(termsHash);

    const { html } = await confirmationFor(buyer);
    expect(html).toContain(TERMS.en);
    expect(html).not.toContain("Tenant-authored replacement terms");
  });

  test("is not repeated by a replayed webhook or a later invoice", async () => {
    const buyer = await buyerWithCheckout("de");
    const created = buyer.event(checkoutOf(buyer));
    await report(buyer, created);
    await report(buyer, created);
    await shop.stack.drainJobs();
    await report(buyer, { ...checkoutOf(buyer), type: SubscriptionEventTypes.invoicePaid });
    await shop.stack.drainJobs();

    expect(shop.mails).toHaveLength(1);
    expect(await buyer.confirmations()).toHaveLength(1);
  });

  test("waits for an active subscription from the buyer's own checkout", async () => {
    const buyer = await buyerWithCheckout("de");
    const withoutCheckout = buyer.event();
    expect((await shop.postWebhook(PROVIDER, withoutCheckout)).status).toBe(200);
    await report(buyer, { ...checkoutOf(buyer), status: SubscriptionStatuses.incomplete });
    await shop.stack.drainJobs();

    expect(shop.mails).toEqual([]);
    expect(await buyer.confirmations()).toEqual([]);
  });

  test("is not sent to an account whose key was erased", async () => {
    const buyer = await buyerWithCheckout("de");
    await forgetSubject(buyer);
    await report(buyer, checkoutOf(buyer));
    await shop.stack.drainJobs();
    expect(shop.mails).toEqual([]);
  });
});

describe("the confirmation of an in-app plan switch", () => {
  const CONSENTED = { consent: consentIn("de") };
  const updated = (change: Partial<SubscriptionEvent> = {}) => ({
    type: SubscriptionEventTypes.updated,
    ...change,
  });
  const subscribeToStarter = async (buyer: Buyer) => {
    await buyer.startPlan("starter", CONSENTED);
    await report(buyer, { ...checkoutOf(buyer), tier: "starter" });
  };
  const sendWaitingMails = async () => {
    await shop.stack.drainJobs();
    shop.mails.length = 0;
  };
  const starterSubscriber = async () => {
    const buyer = await shop.buyer();
    await subscribeToStarter(buyer);
    await sendWaitingMails();
    return buyer;
  };

  test("follows the provider's report once; until then no second switch starts", async () => {
    const buyer = await starterSubscriber();
    expect(await buyer.switchPlan("pro", CONSENTED)).toEqual({ applied: true });
    const pending = await buyer.switchPlanRefusal("pro", CONSENTED);
    expect(JSON.stringify(pending)).toContain("planSwitchPending");

    const changed = buyer.event(updated());
    await report(buyer, changed);
    await report(buyer, changed);
    await shop.stack.drainJobs();

    expect(shop.mails).toHaveLength(1);
    expect(shop.mails[0]?.html).toContain("Tarif: Pro plan");
    expect(shop.mails[0]?.html).toContain(CONSENT_TEXTS.de.earlyPerformance);
    const given = await consentIds(buyer.consents());
    expect(given).toHaveLength(2);
    expect(await consentIds(buyer.confirmations())).toEqual(given);
    const alreadyThere = await buyer.switchPlanRefusal("pro", CONSENTED);
    expect(JSON.stringify(alreadyThere)).not.toContain("planSwitchPending");
  });

  test("still follows when an update of the old plan arrives first", async () => {
    const buyer = await starterSubscriber();
    await buyer.switchPlan("pro", CONSENTED);
    await report(buyer, updated({ tier: "starter" }));
    await report(buyer, updated());
    await shop.stack.drainJobs();

    expect(shop.mails).toHaveLength(1);
    expect(await buyer.confirmations()).toHaveLength(2);
    const given = await consentIds(buyer.consents());
    expect(await consentIds(buyer.confirmations())).toEqual(given);
  });

  test("does not use a consent older than a day", async () => {
    const buyer = await shop.buyer();
    const now = Temporal.Now.instant();
    await writtenAt(now.subtract({ hours: 26 }), () => subscribeToStarter(buyer));
    await writtenAt(now.subtract({ hours: 25 }), () => buyer.switchPlan("pro", CONSENTED));
    await sendWaitingMails();
    await report(buyer, updated());
    await shop.stack.drainJobs();

    expect(shop.mails).toEqual([]);
    const [forStarter, ...later] = await consentIds(buyer.consents());
    expect(later).toHaveLength(1);
    expect(await consentIds(buyer.confirmations())).toEqual([forStarter]);
  });
});

describe("issuing a confirmation", () => {
  const issue = ({ tenantId }: Buyer, consentId: unknown, source = tenantId) =>
    shop.stack.dispatcher.write(
      SubscriptionFoundationHandlers.issueContractConfirmation,
      { consentId, sourceAggregateId: subscriptionAggregateId(source) },
      createSystemUser(tenantId),
    );

  test("twice at the same time sends one mail", async () => {
    const buyer = await buyerWithCheckout("de");
    const [consentId] = await consentIds(buyer.consents());
    const results = await Promise.all([issue(buyer, consentId), issue(buyer, consentId)]);
    await shop.stack.drainJobs();

    const outcomes = results.map((r) =>
      r.isSuccess ? propertyOf(r.data, "issued") || propertyOf(r.data, "reason") : "failed",
    );
    const [other, ...more] = outcomes.filter((outcome) => outcome !== true);
    expect(more).toStrictEqual([]);
    expect(["failed", "already_issued"]).toContain(String(other));
    expect(shop.mails).toHaveLength(1);
    expect(await buyer.confirmations()).toHaveLength(1);
  });

  test("for an unknown consent does nothing", async () => {
    const result = await issue(await shop.buyer(), "does-not-exist");
    const data = { issued: false, reason: "consent_not_found" };
    expect(result).toMatchObject({ isSuccess: true, data });
    await shop.stack.drainJobs();
    expect(shop.mails).toEqual([]);
  });

  test("for another tenant's contract is refused", async () => {
    const other = await shop.buyer();
    expect(await issue(await shop.buyer(), "any", other.tenantId)).toMatchObject({
      isSuccess: false,
      error: refusedWith("invalid_source_aggregate"),
    });
  });
});

describe("times in the confirmation", () => {
  const buyerInTenantZone = async (zone: string) => {
    const buyer = await buyerWithCheckout("en");
    await buyer.write("config:write:set", { key: "tenant:config:timezone", value: zone });
    return buyer;
  };

  test("are in the buyer's own zone before the tenant's", async () => {
    const buyer = await buyerInTenantZone("Europe/Berlin");
    const changes = { timezone: "Asia/Tokyo" };
    await buyer.systemWrite(UserHandlers.update, { id: buyer.user.id, version: 1, changes });
    const { html } = await confirmationFor(buyer);
    expect(html).toContain("GMT+9");
    expect(html).not.toContain("UTC");
  });

  test("else in the tenant's", async () => {
    const { html } = await confirmationFor(await buyerInTenantZone("Asia/Tokyo"));
    expect(html).toContain("GMT+9");
  });

  test("else in the default zone", async () => {
    const { html } = await confirmationFor(await buyerWithCheckout("en"));
    expect(html).toMatch(/GMT\+[12]/);
  });
});

test("a one-off payment is confirmed once, with the item it was for", async () => {
  const buyer = await shop.buyer();
  await buyer.checkout({ priceId: TOPUP_PRICE, mode: "payment", consent: CONSENT });
  expect((await buyer.consents())[0]?.payload).toMatchObject({
    itemLabelKey: PACK.labelKey,
    itemLabelParams: PACK.params,
  });

  const paid = buyer.paymentEvent(checkoutOf(buyer));
  expect((await shop.postWebhook(PROVIDER, paid)).status).toBe(200);
  await shop.stack.drainJobs();

  expect(shop.mails).toHaveLength(1);
  expect(shop.mails[0]?.html).toContain("Item: 500 credits");
  expect(shop.mails[0]?.html).toContain(TERMS.en);
  const aggregateId = paymentAggregateId(buyer.tenantId);
  expect((await buyer.confirmations()).map((event) => event.aggregateId)).toEqual([aggregateId]);
});
