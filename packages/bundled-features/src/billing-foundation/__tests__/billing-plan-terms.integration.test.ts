// The terms a catalog plan is sold on: tax computed by the provider and the first charge at the
// end of the running app trial, only through a provider that supports both.

import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { BillingPlanCatalog } from "../types.ts";
import { BASE_URL, billingSuite, planCatalog, stageProvider } from "./billing-stage.ts";

const NOW = Temporal.Instant.from("2027-01-10T00:00:00Z");
const daysFromNow = (days: number) => NOW.epochMilliseconds + days * 24 * 60 * 60 * 1000;

const trialEnds = new Map<string, number>();
const askedForTrial: string[] = [];
const withTrial = {
  automaticTax: true,
  trialEndsAtEpochMs: async (_db, tenantId) => {
    askedForTrial.push(tenantId);
    return trialEnds.get(tenantId) ?? null;
  },
} satisfies Partial<BillingPlanCatalog>;
const TAX = { supportsAutomaticTax: true } as const;
const TAX_AND_TRIAL = { ...TAX, supportsTrialEnd: true } as const;

const suite = (
  terms: Partial<BillingPlanCatalog>,
  ...providers: ReturnType<typeof stageProvider>[]
) => billingSuite({ billing: { catalog: planCatalog(terms), now: () => NOW }, providers });

const full = suite(withTrial, stageProvider("stripe", TAX_AND_TRIAL), stageProvider("paypal"));
const taxOnly = suite(withTrial, stageProvider("stripe", TAX));
const plain = suite({ automaticTax: true }, stageProvider("stripe"));
const legacy = suite({}, stageProvider("stripe", TAX_AND_TRIAL));

const planSession = (tenantId: string) => ({
  priceId: "price_pro",
  tenantId,
  successUrl: `${BASE_URL}/billing/success`,
  cancelUrl: `${BASE_URL}/billing/cancel`,
  mode: "subscription",
});

test("a running trial is handed over with the tax flag, asked once for the buyer", async () => {
  const buyer = full.as();
  const trialEndsAtEpochMs = daysFromNow(27);
  trialEnds.set(buyer.tenantId, trialEndsAtEpochMs);
  await buyer.startPlan();
  expect(buyer.sessions("createCheckoutSession")).toEqual([
    { ...planSession(buyer.tenantId), automaticTax: true, trialEndsAtEpochMs },
  ]);
  expect(askedForTrial.filter((tenantId) => tenantId === buyer.tenantId)).toHaveLength(1);
});

test("an ended trial or none at all is a normal purchase with tax", async () => {
  const [ended, none] = [full.as(), full.as()];
  trialEnds.set(ended.tenantId, daysFromNow(-1));
  for (const buyer of [ended, none]) {
    await buyer.startPlan();
    const sessions = buyer.sessions("createCheckoutSession");
    expect(sessions).toEqual([{ ...planSession(buyer.tenantId), automaticTax: true }]);
    expect(askedForTrial).toContain(buyer.tenantId);
  }
});

describe("create-checkout-session for a catalog plan", () => {
  test.each([[{}], [{ automaticTax: false }]])(
    "it sells on the same terms, whatever the caller sends: %j",
    async (change) => {
      const buyer = full.as();
      const trialEndsAtEpochMs = daysFromNow(27);
      trialEnds.set(buyer.tenantId, trialEndsAtEpochMs);
      await buyer.checkout(change);
      expect(buyer.sessions("createCheckoutSession")).toEqual([
        {
          priceId: "price_pro",
          tenantId: buyer.tenantId,
          successUrl: `${BASE_URL}/success`,
          cancelUrl: `${BASE_URL}/cancel`,
          automaticTax: true,
          trialEndsAtEpochMs,
        },
      ]);
    },
  );

  test("a provider the catalog does not sell with is refused", async () => {
    const buyer = full.as();
    trialEnds.set(buyer.tenantId, daysFromNow(27));
    expect((await buyer.checkoutRefusal({ providerName: "paypal" })).httpStatus).toBe(422);
    expect(buyer.sessions("createCheckoutSession")).toEqual([]);
  });
});

test("a catalog without tax and trial hands over neither", async () => {
  const buyer = legacy.as();
  await buyer.startPlan();
  expect(buyer.sessions("createCheckoutSession")).toEqual([planSession(buyer.tenantId)]);
});

describe("a provider that lacks support", () => {
  test("without automatic tax it cannot sell", async () => {
    const buyer = plain.as();
    const details = { reason: "automatic_tax_not_supported" };
    expect(await buyer.startPlanRefusal()).toMatchObject({ httpStatus: 422, details });
    expect(buyer.sessions("createCheckoutSession")).toEqual([]);
  });

  test("without trial ends it cannot sell during a trial, but does without one", async () => {
    const [onTrial, buyer] = [taxOnly.as(), taxOnly.as()];
    trialEnds.set(onTrial.tenantId, daysFromNow(20));
    const details = { reason: "trial_end_not_supported" };
    expect(await onTrial.startPlanRefusal()).toMatchObject({ httpStatus: 422, details });
    expect(onTrial.sessions("createCheckoutSession")).toEqual([]);

    await buyer.startPlan();
    expect(buyer.sessions("createCheckoutSession")).toEqual([
      { ...planSession(buyer.tenantId), automaticTax: true },
    ]);
  });
});
