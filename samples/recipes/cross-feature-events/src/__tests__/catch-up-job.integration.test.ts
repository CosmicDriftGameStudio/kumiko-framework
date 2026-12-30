// The invoice-order job is triggered by the order-placed event with catchUp: it runs once per
// stored event, including orders that were placed before the dispatcher ever looked at the store.

import { expect, test } from "bun:test";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  setupTestStackForSuite,
  userOfNewTenant,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { pubsubOrderFeature } from "../feature";
import { invoicedOrderIds, orderReactionsFeature } from "../reactions";

const customer = userOfNewTenant(["Customer"]);
const stack = setupTestStackForSuite(() => ({
  features: [pubsubOrderFeature, orderReactionsFeature],
  jobs: { consumerLane: "worker", queueNamePrefix: `cross-feature-events-${generateId()}` },
}));

async function placeOrder(name: string): Promise<string> {
  const order = { customer: name, product: "Widget" };
  const type = "pubsub-orders:write:order:place";
  return (await stack.http.writeOk<{ id: string }>(type, order, customer)).id;
}

const untilInvoiced = (orderIds: readonly string[]) =>
  waitFor(async () => {
    await stack.eventDispatcher?.runOnce();
    await stack.drainJobs();
    expect(invoicedOrderIds.toSorted()).toEqual(orderIds.toSorted());
  });

test("a catchUp job invoices every placed order exactly once, older ones included", async () => {
  const earlier = [await placeOrder("Erin"), await placeOrder("Frank")];
  await untilInvoiced(earlier);
  await untilInvoiced([...earlier, await placeOrder("Grace")]);
});
