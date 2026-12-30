// Cross-Feature Reactions Sample — Integration Test
//
// Proves:
//   1. ctx.events.append persists the domain event into the events-table inside the same TX as
//      the business write, on the aggregate's own stream (aggregateType = "pubsub-order").
//   2. The event-dispatcher picks it up and invokes the r.multiStreamProjection handler
//      at-least-once, with event.tenantId + payload intact.
//   3. The handler is a regular async function — no timers, no magic callbacks. runOnce() drains
//      deterministically.
//   4. A projection with a crossTenant grant records the orders of two tenants as rows of the
//      operator tenant. A session of a source tenant sees none of them, and every foreign event
//      is measured and audited like a crossTenantReads use.

import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import type { EscapeHatchUseEvent, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  eventConsumerStateTable,
  SHARED_INSTANCE_SENTINEL,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { pubsubOrderFeature } from "../feature";
import {
  capturedEvents,
  OPERATOR_TENANT_ID,
  ORDER_PLACED,
  orderReactionsFeature,
} from "../reactions";

const PLACE_ORDER = "pubsub-orders:write:order:place";
const PROGRESS = "order-reactions:query:operator:progress";
const OPERATOR_PROJECTION = "order-reactions:projection:operator-order-counts";

const customerA = userOfNewTenant(["Customer", "Admin"]);
const customerB = userOfNewTenant(["Customer", "Admin"]);
const operator = createTestUser({ roles: ["Admin"], tenantId: OPERATOR_TENANT_ID });
const auditEvents: EscapeHatchUseEvent[] = [];

// #region test-setup
const stack = setupTestStackForSuite(() => ({
  features: [pubsubOrderFeature, orderReactionsFeature],
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      auditEvents.push(event);
    },
  },
}));
emptyStackBeforeEachTest(stack);
beforeEach(() => {
  capturedEvents.length = 0;
});

async function placeOrders(user: SessionUser, ...customers: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const customer of customers) {
    const order = { customer, product: "Widget" };
    ids.push((await stack.http.writeOk<{ id: string }>(PLACE_ORDER, order, user)).id);
  }
  return ids;
}

// The dispatcher is built but not started in tests: runOnce drains without a timer.
const deliverEvents = () => stack.eventDispatcher?.runOnce();
const orderPlacedEvents = () => selectMany(stack.db, eventsTable, { type: ORDER_PLACED });
// #endregion test-setup

describe("cross-feature reactions via ctx.events.append + r.multiStreamProjection", () => {
  // #region test-reaction
  test("write commits → event on aggregate stream → MSP handler receives it", async () => {
    const [orderId = ""] = await placeOrders(customerA, "Alice");
    const { tenantId } = customerA;
    const payload = { id: orderId, customer: "Alice", product: "Widget" };

    // The event sits on the order's OWN stream: the automatic "created" event is version 1, the
    // domain event version 2.
    const events = await orderPlacedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      aggregateType: "pubsub-order",
      aggregateId: orderId,
      version: 2,
      payload,
      tenantId,
    });

    await deliverEvents();
    expect(capturedEvents).toEqual([{ type: ORDER_PLACED, payload, tenantId }]);
  });
  // #endregion test-reaction

  test("a refused write leaves no event and the MSP is not invoked", async () => {
    await stack.http.writeErr(PLACE_ORDER, { customer: "" }, customerA);
    expect(await orderPlacedEvents()).toEqual([]);
    await deliverEvents();
    expect(capturedEvents).toEqual([]);
  });

  test("multiple appendEvents → events delivered in id-order, at-least-once", async () => {
    await placeOrders(customerA, "Bob", "Carol", "Dave");
    await deliverEvents();
    expect(capturedEvents.map(({ payload }) => payload.customer)).toEqual(["Bob", "Carol", "Dave"]);
  });
});

describe("r.multiStreamProjection with crossTenant", () => {
  async function progress() {
    type Progress = { readonly processedUpTo: string; readonly caughtUp: boolean };
    const answer = await stack.http.queryOk<{ progress: Progress | null }>(PROGRESS, {}, operator);
    return answer.progress;
  }

  async function tenantsOfOrdersSeenBy(user: SessionUser): Promise<string[]> {
    const { rows } = await stack.http.queryOk<{ rows: { sourceTenantId: string }[] }>(
      "order-reactions:query:operator:counts",
      {},
      user,
    );
    return rows.map(({ sourceTenantId }) => sourceTenantId).sort();
  }

  test("orders of two tenants land in the operator tenant, a source tenant sees 0 rows, the read is audited once", async () => {
    await placeOrders(customerA, "Alice", "Anna");
    await placeOrders(customerB, "Bob", "Cleo");
    await deliverEvents();

    const sources = [customerA, customerA, customerB, customerB].map(({ tenantId }) => tenantId);
    expect(await tenantsOfOrdersSeenBy(operator)).toEqual(sources.sort());
    expect(await tenantsOfOrdersSeenBy(customerA)).toEqual([]);
    expect(await tenantsOfOrdersSeenBy(customerB)).toEqual([]);

    // One audit event for every foreign event of this file: the reporting window dedups the rest.
    const reads = auditEvents.filter(
      ({ kind, handler }) => kind === "cross-tenant-read" && handler === OPERATOR_PROJECTION,
    );
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({
      reason: "operator dashboard shows how many orders each tenant placed",
      tenantId: OPERATOR_TENANT_ID,
    });
  });

  test("the progress names the last processed event and whether newer ones wait", async () => {
    expect(await progress()).toBeNull();
    await placeOrders(customerA, "Alice");
    await deliverEvents();
    const reached = await progress();
    expect(reached?.caughtUp).toBe(true);
    const processedUpTo = Temporal.Instant.from(reached?.processedUpTo ?? "");
    expect(Temporal.Instant.compare(processedUpTo, Temporal.Now.instant())).toBeLessThanOrEqual(0);

    // An event type the projection does not subscribe to still moves its cursor, so other features
    // and tenants writing all day do not keep caughtUp false.
    const unrelatedEvent = () =>
      append(stack.db, {
        aggregateId: crypto.randomUUID(),
        aggregateType: "unrelated-thing",
        tenantId: customerA.tenantId,
        expectedVersion: 0,
        type: "unrelated:thing-happened",
        payload: {},
        metadata: { userId: "operator-counts-test" },
      });
    for (const write of [() => placeOrders(customerB, "Cleo"), unrelatedEvent]) {
      await write();
      expect((await progress())?.caughtUp).toBe(false);
      await deliverEvents();
      expect((await progress())?.caughtUp).toBe(true);
    }
  });

  test("a tenant that is not the target cannot read the projection's progress", async () => {
    await placeOrders(customerA, "Alice");
    await deliverEvents();
    expect((await stack.http.queryErr(PROGRESS, {}, customerA)).code).toBe("access_denied");
  });

  test("ids inside an open gap are not reported as processed, and the projection is not caught up", async () => {
    await placeOrders(customerA, "Alice", "Anna", "Bob");
    await deliverEvents();

    // Each order writes two events in one transaction, so the third event is the first of the
    // second order.
    const [, lastBeforeGap, gapStart] = await selectMany<{
      id: bigint;
      createdAt: Temporal.Instant;
    }>(stack.db, eventsTable, {}, { orderBy: { col: "id", direction: "asc" } });
    if (!lastBeforeGap || !gapStart) throw new Error("expected at least three events");
    expect(Temporal.Instant.compare(lastBeforeGap.createdAt, gapStart.createdAt)).toBeLessThan(0);

    // An id below the cursor that never became visible: the processed prefix ends right before it.
    const gapId = gapStart.id.toString();
    await updateMany(
      stack.db,
      eventConsumerStateTable,
      { pendingGaps: [{ from: gapId, to: gapId, xmax: "0" }] },
      { name: OPERATOR_PROJECTION, instanceId: SHARED_INSTANCE_SENTINEL },
    );

    expect(await progress()).toEqual({
      caughtUp: false,
      processedUpTo: lastBeforeGap.createdAt.toString(),
    });
  });
});
