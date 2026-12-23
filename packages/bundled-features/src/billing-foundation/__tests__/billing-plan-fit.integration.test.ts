// catalog.fit: a tier whose limit is below the tenant's current stock is listed with a reason and
// refused by start-plan-checkout and switch-plan. Cap-counter rows stand in for any capped table.

import { beforeAll, expect, test } from "bun:test";
import { createEntityExecutor, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  deleteRowsViaEventStore,
  seedRowViaEventStore,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { capCounterEntity } from "../../cap-counter/entity.ts";
import type { StockCapSpec } from "../../cap-counter/index.ts";
import { noteEntryEntity } from "../../notes-history/entity.ts";
import { defineBillingPlanFit } from "../plan-fit.ts";
import type { BillingPlanFit, BillingPlansResult } from "../types.ts";
import { SubscriptionEventTypes } from "../web/constants.ts";
import { billingSuite, planCatalog } from "./billing-stage.ts";

const { table } = createEntityExecutor(capCounterEntity);
const rowsOf = (capName: string): StockCapSpec<{ readonly rows: number }> => ({
  table,
  limit: (caps) => caps.rows,
  where: { capName },
  code: "rows-exceeded",
  i18nKey: "test.rows-exceeded",
  field: "capName",
});
const realFit = defineBillingPlanFit({
  capsForTier: (tier) => ({ rows: tier === "pro" ? 1 : 10 }),
  // Without a label the reason names the field itself.
  stockCaps: [{ ...rowsOf("x"), label: "test.fit.rows" }, rowsOf("y")],
});
let fit: BillingPlanFit = realFit;

const copy = defineFeature("test-copy", (r) => {
  r.translations({ keys: { "test.fit.rows": { en: "rows" } } });
});
const germanCopy = defineFeature("test-german-copy", (r) => {
  const de = "Du nutzt {used} {label}, dieser Tarif erlaubt {limit}.";
  r.translations({
    keys: {
      "test.fit.rows": { de: "Zeilen" },
      "billing-foundation.plans.blockedByStockCap": { de },
    },
  });
});

const catalog = planCatalog({ plans: ["starter", "pro", "team"], fit: (tier) => fit(tier) });
const { stack, as } = billingSuite({ billing: { catalog }, features: [copy, germanCopy] });
beforeAll(async () => {
  await unsafeCreateEntityTable(stack.db, capCounterEntity, "cap-counter");
});

const FIVE_ROWS = "You use 5 rows, this plan allows 1.";
const blockedReasons = ({ plans }: BillingPlansResult) =>
  Object.fromEntries(plans.map((plan) => [plan.tier, plan.blockedReasons]));

async function holding(stock: Record<string, number>, user = userOfNewTenant()) {
  const buyer = as(user);
  const { tenantId } = buyer;
  for (const [capName, rows] of Object.entries(stock)) {
    for (let row = 0; row < rows; row++) {
      const periodStart = "2026-07-01T00:00:00Z";
      await seedRowViaEventStore(stack.db, table, { tenantId, capName, value: 0, periodStart });
    }
  }
  return buyer;
}

test.each([
  ["five rows block the tier that allows one", { x: 5 }, "en", [FIVE_ROWS]],
  [
    "a German user reads another feature's German text",
    { x: 5 },
    "de",
    ["Du nutzt 5 Zeilen, dieser Tarif erlaubt 1."],
  ],
  [
    "every exceeded stock gets its own reason",
    { x: 5, y: 3 },
    "en",
    [FIVE_ROWS, "You use 3 capName, this plan allows 1."],
  ],
  ["exactly the limit still fits", { x: 1 }, "en", undefined],
])("%s", async (_name, stock, locale, pro) => {
  const buyer = await holding(stock, { ...userOfNewTenant(), locale });
  const reasons = blockedReasons(await buyer.plans());
  expect(reasons).toEqual({ starter: undefined, pro, team: undefined });
});

test("another tenant's rows do not count", async () => {
  await holding({ x: 5 });
  const reasons = blockedReasons(await as().plans());
  expect(reasons).toEqual({ starter: undefined, pro: undefined, team: undefined });
});

test("start and switch refuse the blocked tier alike and take the one that fits", async () => {
  // A subscriber gets a conflict from start-plan-checkout, so the two need a tenant each.
  const [buyer, subscriber] = [await holding({ x: 5 }), await holding({ x: 5 })];
  await subscriber.send({ tier: "starter" });

  const startRefusal = await buyer.startPlanRefusal("pro");
  const switchRefusal = await subscriber.switchPlanRefusal("pro");
  const refused = {
    httpStatus: 422,
    code: startRefusal.code,
    i18nKey: "billing-foundation.errors.planDoesNotFit",
  };
  for (const refusal of [startRefusal, switchRefusal]) {
    expect(refusal).toMatchObject(refused);
    expect(refusal.i18nParams).toEqual({ used: 5, limit: 1, label: "rows" });
  }
  expect(buyer.sessions("createCheckoutSession")).toEqual([]);
  expect(subscriber.sessions("createPlanSwitchSession")).toEqual([]);

  await buyer.startPlan("starter");
  expect(buyer.sessions("createCheckoutSession")).toEqual([
    expect.objectContaining({ priceId: "price_starter" }),
  ]);
  await subscriber.switchPlan("team");
  const [session, ...more] = subscriber.sessions("createPlanSwitchSession");
  expect(more).toEqual([]);
  expect(session?.["targetPriceId"]).toBe("price_team");
  expect(session?.["allowedPriceIds"]).toEqual(["price_starter", "price_team"]);
});

test("an applied change stays, its overage is listed until the stock shrinks", async () => {
  const buyer = await holding({ x: 5 });
  await buyer.send({ tier: "starter" });
  expect((await buyer.plans()).currentTier.overLimitReasons).toBeUndefined();

  await buyer.send({ type: SubscriptionEventTypes.updated, tier: "pro" });
  const { currentTier } = await buyer.plans();
  expect(currentTier).toMatchObject({ tier: "pro", overLimitReasons: [FIVE_ROWS] });

  const { tenantId } = buyer;
  const stored = { table, entity: capCounterEntity, entityName: "cap-counter" };
  await deleteRowsViaEventStore(stack.db, stored, { tenantId }, { tenantId });
  const after = (await buyer.plans()).currentTier;
  expect(after.tier).toBe("pro");
  expect(after.overLimitReasons).toBeUndefined();
});

test.each<[string, BillingPlanFit]>([
  [
    "throws",
    () => {
      throw new Error("capsForTier failed");
    },
  ],
  [
    // The table is never created in this stack.
    "cannot count in Postgres",
    () => [{ table: createEntityExecutor(noteEntryEntity).table, field: "id", limit: 0 }],
  ],
])("a fit check that %s does not lose the provider's change", async (_name, broken) => {
  const buyer = as();
  await buyer.send({ tier: "starter" });
  fit = broken;
  try {
    await buyer.send({ type: SubscriptionEventTypes.updated, tier: "pro" });
  } finally {
    fit = realFit;
  }
  expect((await buyer.plans()).currentTier.tier).toBe("pro");
});
