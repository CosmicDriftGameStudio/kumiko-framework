// The stub provider that billing-foundation/testing offers to apps, with none of its hooks
// replaced: plans, the billing switch per tenant and a seeded subscription the ledger admits.

import { expect, test } from "bun:test";
import { createStubSubscriptionProvider } from "../testing.ts";
import { SubscriptionStatuses } from "../web/constants.ts";
import { BASE_URL, billingSuite, planCatalog } from "./billing-stage.ts";

const stub = createStubSubscriptionProvider({
  providerName: "stub-test",
  plans: [
    { tier: "starter", priceId: "price_starter", unitAmount: 900 },
    { tier: "pro", priceId: "price_pro", unitAmount: 1900 },
  ],
});
const { as } = billingSuite({
  billing: { catalog: planCatalog({ providerName: "stub-test" }) },
  providers: [],
  features: [stub.feature],
});

test("the plans are for sale at the stub's prices", async () => {
  const { enabled, plans } = await as().plans();
  expect(enabled).toBe(true);
  expect(plans).toMatchObject([
    { tier: "starter", action: "checkout", price: { unitAmount: 900 } },
    { tier: "pro", action: "checkout", price: { unitAmount: 1900 } },
  ]);
});

test("setBillingEnabled(false) disables billing for that tenant only", async () => {
  const [disabled, other] = [as(), as()];
  stub.setBillingEnabled(disabled.tenantId, false);
  expect((await disabled.plans()).enabled).toBe(false);
  expect((await other.plans()).enabled).toBe(true);
});

test("seedSubscription creates an active subscription the ledger admits", async () => {
  const buyer = as();
  await stub.seedSubscription(buyer.systemWrite, buyer.tenantId, { tier: "pro" });
  const { active } = SubscriptionStatuses;
  expect(await buyer.storedSubscriptions()).toMatchObject([{ status: active, tier: "pro" }]);
  expect((await buyer.plans()).currentTier.tier).toBe("pro");
});

test("seedSubscription rejects a tier without a stub plan", async () => {
  const { systemWrite, tenantId } = as();
  const seeding = stub.seedSubscription(systemWrite, tenantId, { tier: "enterprise" });
  await expect(seeding).rejects.toThrow("no plan for tier enterprise");
});

test("start-plan-checkout records the checkout call with the plan's price", async () => {
  stub.resetCalls();
  const buyer = as();
  await buyer.startPlan("pro");
  const { tenantId } = buyer;
  const successUrl = `${BASE_URL}/billing/success`;
  expect(stub.calls.checkout).toEqual([
    expect.objectContaining({ priceId: "price_pro", tenantId, successUrl }),
  ]);
});
