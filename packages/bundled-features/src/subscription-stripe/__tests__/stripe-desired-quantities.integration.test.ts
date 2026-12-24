// The app only names its target quantities (`desiredQuantities`). billing-foundation sets them when
// a subscription becomes active and corrects them daily; what Stripe ends up holding is asserted.

import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { emptyStackBeforeEachTest, runJob, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import type { SubscriptionLineItem } from "../../billing-foundation/types.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { ADDON_PRICE, PLAN_PRICE, SEAT_PRICE, stripeSuite } from "./stripe-stage.ts";

const desired = new Map<string, readonly SubscriptionLineItem[]>();
const failing = new Set<string>();
const asked: string[] = [];
const warnings: string[] = [];
afterEach(() => {
  desired.clear();
  failing.clear();
  asked.length = 0;
  warnings.length = 0;
});

const log: Logger = {
  warn: (message) => {
    if (message.startsWith("[billing-foundation:")) warnings.push(message);
  },
  info: () => {},
  error: () => {},
  debug: () => {},
  child: () => log,
};
const { stack, api, configure, as } = stripeSuite({
  jobs: { consumerLane: "worker" },
  context: { log },
  billing: {
    desiredQuantities: async ({ user: { tenantId } }) => {
      asked.push(tenantId);
      if (failing.has(tenantId)) throw new Error("app quantity lookup failed");
      return desired.get(tenantId) ?? [];
    },
  },
});
emptyStackBeforeEachTest(stack);
beforeEach(() => configure("billing-live", true));

const seats = (quantity: number) => [{ priceId: SEAT_PRICE, quantity }];

/** A stored tenant with three seats at Stripe, for which the app wants `target`. */
async function subscriber(target: readonly SubscriptionLineItem[], status = "active") {
  const tenant = as();
  const { tenantId } = tenant;
  const row = { id: tenantId, key: `t-${tenantId}`, name: "Quantities Tenant" };
  await tenant.systemWrite(TenantHandlers.create, row);
  desired.set(tenantId, target);
  await tenant.subscribe({ status, positions: { [PLAN_PRICE]: 1, [SEAT_PRICE]: 3 } });
  await stack.drainJobs();
  return tenant;
}

/** The daily job; its reconciliation may still be running or retrying. */
async function startDailySync(): Promise<void> {
  await runJob(stack, "billing-foundation:job:sync-subscriptions");
  await stack.jobRunner?.dispatch("billing-foundation:job:reconcile-subscription-quantities", {});
}
async function runDailySync(): Promise<void> {
  await startDailySync();
  await stack.drainJobs();
}

test("a subscription that becomes active gets the app's quantities in one update", async () => {
  const tenant = await subscriber([...seats(5), { priceId: ADDON_PRICE, quantity: 2 }]);
  expect(tenant.held()).toEqual({ [PLAN_PRICE]: 1, [SEAT_PRICE]: 5, [ADDON_PRICE]: 2 });
  expect(api.writes).toMatchObject([{ path: tenant.path }]);
  expect(warnings).toEqual([]);
});

test("created as incomplete it gets them only once an update makes it active", async () => {
  const tenant = await subscriber(seats(5), "incomplete");
  expect(api.writes).toEqual([]);

  await tenant.update();
  await stack.drainJobs();
  expect(tenant.held()).toMatchObject({ [SEAT_PRICE]: 5 });
  expect(api.writes).toHaveLength(1);
});

test("an update that only changes quantities is left alone until the daily sync", async () => {
  const tenant = await subscriber(seats(3));
  asked.length = 0;

  await tenant.update({ positions: { [PLAN_PRICE]: 1, [SEAT_PRICE]: 4 } });
  await stack.drainJobs();
  expect(asked).toEqual([]);
  expect(api.writes).toEqual([]);
});

test("the daily sync corrects drift at Stripe and warns about it", async () => {
  const tenant = await subscriber(seats(5));
  api.subscriptions.set(tenant.subscriptionId, { [PLAN_PRICE]: 1, [SEAT_PRICE]: 9 });
  api.writes.length = 0;

  await runDailySync();
  expect(tenant.held()).toMatchObject({ [SEAT_PRICE]: 5 });
  expect(api.writes).toHaveLength(1);
  const drift = `tenant=${tenant.tenantId} price=${SEAT_PRICE} desired=5 actual=9`;
  expect(warnings).toEqual([`[billing-foundation:reconcile-quantities] drift ${drift}`]);
});

test("equal quantities are never written, neither at activation nor daily", async () => {
  const { tenantId } = await subscriber(seats(3));
  await runDailySync();
  expect(asked).toEqual([tenantId, tenantId]);
  expect(api.writes).toEqual([]);
  expect(warnings).toEqual([]);
});

test.each([
  ["a fraction", seats(2.5), "invalid_quantity"],
  ["a negative number", seats(-1), "invalid_quantity"],
  ["the same price twice", [...seats(5), ...seats(5)], "duplicate_quantity_price"],
])("%s is logged once and not retried", async (_case, target, code) => {
  const { tenantId } = await subscriber(seats(3));
  desired.set(tenantId, target);
  asked.length = 0;

  await runDailySync();
  expect(asked).toEqual([tenantId]);
  expect(api.writes).toEqual([]);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain(tenantId);
  expect(warnings[0]).toContain(code);
});

test("a tenant whose lookup fails is retried and does not hold up the others", async () => {
  const broken = await subscriber(seats(3));
  const other = await subscriber(seats(3));
  desired.set(other.tenantId, seats(5));
  failing.add(broken.tenantId);
  asked.length = 0;

  await startDailySync();
  await waitFor(() => {
    expect(other.held()).toMatchObject({ [SEAT_PRICE]: 5 });
    expect(asked.filter((tenantId) => tenantId === broken.tenantId).length).toBeGreaterThan(1);
  });
  expect(api.writes.map(({ path }) => path)).toEqual([other.path]);

  failing.clear();
  await stack.drainJobs();
});
