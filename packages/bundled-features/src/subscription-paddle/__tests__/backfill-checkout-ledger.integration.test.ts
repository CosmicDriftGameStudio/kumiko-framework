// The backfill-checkout-ledger job takes over Paddle checkouts opened by the release before the
// checkout ledger: it ledgers the ones still carrying the old tenantBinding, keeps sweeping for an
// hour after the first completed sweep, then stops calling Paddle.

import { expect, test } from "bun:test";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  createManualClock,
  runJob,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  paymentAggregateId,
  subscriptionAggregateId,
} from "../../billing-foundation/aggregate-id.ts";
import { CHECKOUT_OPENED_EVENT_QN } from "../../billing-foundation/events.ts";
import { ONE_OFF_PRICE, paddleSuite, purchase } from "./paddle-stage.ts";

const clock = createManualClock(getTemporal().Now.instant());
const { stack, as, listed, calls, transactions, deliver } = paddleSuite({
  context: { clock },
  jobs: { consumerLane: "worker" },
});

const sweep = () => runJob(stack, "subscription-paddle:job:backfill-checkout-ledger", {});

async function ledgerOf(tenantId: string) {
  const events = await storedEvents(stack.db, { tenantId, type: CHECKOUT_OPENED_EVENT_QN });
  return events.map(({ aggregateId, payload }) => ({ aggregateId, payload }));
}

test("a legacy checkout paid before the first sweep gets a retryable 503, then is processed", async () => {
  const buyer = as();
  const custom_data = { tenantId: buyer.tenantId, tenantBinding: "binding" };
  const paid = purchase("txn_legacy_topup", custom_data);
  listed.push(paid);
  const redelivered = { eventId: "evt_legacy" };
  expect((await deliver("transaction.completed", paid, redelivered)).status).toBe(503);
  expect(await buyer.payments()).toEqual([]);

  await sweep();
  const response = await deliver("transaction.completed", paid, redelivered);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ processed: true });
  expect(await buyer.payments()).toHaveLength(1);
});

test("a checkout nobody ledgered and that has no tenantBinding is a 200 ignore", async () => {
  const { tenantId, payments } = as();
  const forged = purchase("txn_forged", { tenantId });
  expect((await deliver("transaction.completed", forged)).status).toBe(200);
  expect(await payments()).toEqual([]);
});

test("ledgers each legacy checkout once with the mode of its price, skips unbound ones", async () => {
  const [{ tenantId: subscriber }, { tenantId: buyer }, { tenantId: modern }] = [
    userOfNewTenant(),
    userOfNewTenant(),
    userOfNewTenant(),
  ];
  const items = [{ price: { id: "pri_pro" } }];
  const consentId = "consent-of-the-subscriber";
  const legacy = { tenantId: subscriber, tenantBinding: "binding-1", consentId };
  listed.push(
    { id: "txn_legacy_sub", custom_data: legacy, items },
    purchase("txn_legacy_topup", { tenantId: buyer, tenantBinding: "binding-2" }),
    { id: "txn_modern", custom_data: { tenantId: modern }, items },
  );
  await sweep();
  await sweep();

  const query = new URL(transactions("GET")[0]?.url ?? "").searchParams;
  expect(query.get("status")).toBe("draft,ready,billed,paid,completed");
  expect(query.get("origin")).toBe("api");
  const sevenDaysAgo = clock.now().subtract({ hours: 7 * 24 }).epochMilliseconds;
  const since = Date.parse(query.get("created_at[GTE]") ?? "");
  expect(Math.abs(sevenDaysAgo - since)).toBeLessThan(1000);

  const providerName = "paddle";
  expect(await ledgerOf(subscriber)).toEqual([
    {
      aggregateId: subscriptionAggregateId(subscriber),
      payload: {
        providerName,
        providerCheckoutId: "txn_legacy_sub",
        priceId: "pri_pro",
        mode: "subscription",
        consentId,
      },
    },
  ]);
  expect(await ledgerOf(buyer)).toEqual([
    {
      aggregateId: paymentAggregateId(buyer),
      payload: {
        providerName,
        providerCheckoutId: "txn_legacy_topup",
        priceId: ONE_OFF_PRICE,
        mode: "payment",
      },
    },
  ]);
  expect(await ledgerOf(modern)).toEqual([]);
});

test("keeps sweeping inside the hour after the first sweep, then never calls Paddle again", async () => {
  await sweep();
  clock.advance({ minutes: 59 });
  await sweep();
  expect(transactions("GET")).toHaveLength(2);

  calls.length = 0;
  clock.advance({ minutes: 2 });
  await sweep();
  expect(calls).toEqual([]);
});
