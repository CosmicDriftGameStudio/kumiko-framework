// Cross-tenant MSP (crossTenant grant): the orders of two tenants are recorded as rows of the
// operator tenant. A session of a source tenant sees none of them, and every foreign event is
// measured and audited like a crossTenantReads use.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  eventConsumerStateTable,
  SHARED_INSTANCE_SENTINEL,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetEventStore, setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { OPERATOR_TENANT_ID, pubsubOrderFeature } from "../feature";

const OPERATOR_PROJECTION = "pubsub-orders:projection:operator-order-counts";
const auditEvents: EscapeHatchUseEvent[] = [];

const tenantA = testTenantId(1);
const tenantB = testTenantId(2);
const customerA = createTestUser({ roles: ["Customer", "Admin"], tenantId: tenantA });
const customerB = createTestUser({ roles: ["Customer", "Admin"], tenantId: tenantB });
const operator = createTestUser({ roles: ["Admin"], tenantId: OPERATOR_TENANT_ID });

type CountRow = { readonly sourceTenantId: string };

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [pubsubOrderFeature],
    extraContext: {
      _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
        auditEvents.push(event);
      },
    },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  auditEvents.length = 0;
  stack.events.reset();
  await resetEventStore(stack, ["read_sample_pubsub_orders", "read_sample_pubsub_operator_counts"]);
});

async function countsSeenBy(user: typeof operator): Promise<readonly CountRow[]> {
  const data = await stack.http.queryOk<{ rows: readonly CountRow[] }>(
    "pubsub-orders:query:operator:counts",
    {},
    user,
  );
  return data.rows;
}

type ProgressResult = {
  readonly progress: { readonly processedUpTo: string; readonly caughtUp: boolean } | null;
};

describe("r.multiStreamProjection with crossTenant", () => {
  test("orders of two tenants land in the operator tenant, a source tenant sees 0 rows, the read is audited once", async () => {
    const progressOf = () =>
      stack.http.queryOk<ProgressResult>("pubsub-orders:query:operator:progress", {}, operator);
    expect((await progressOf()).progress).toBeNull();

    for (const [user, customer] of [
      [customerA, "Alice"],
      [customerA, "Anna"],
      [customerB, "Bob"],
    ] as const) {
      await stack.http.writeOk(
        "pubsub-orders:write:order:place",
        { customer, product: "Widget" },
        user,
      );
    }
    await stack.eventDispatcher?.runOnce();

    // The timestamp of the last processed event, read without systemDb or unsafeRaw.
    const { progress } = await progressOf();
    expect(
      Temporal.Instant.compare(
        Temporal.Instant.from(progress?.processedUpTo ?? ""),
        Temporal.Now.instant(),
      ),
    ).toBeLessThanOrEqual(0);

    expect(progress?.caughtUp).toBe(true);
    await stack.http.writeOk(
      "pubsub-orders:write:order:place",
      { customer: "Cleo", product: "Widget" },
      customerB,
    );
    expect((await progressOf()).progress?.caughtUp).toBe(false);
    await stack.eventDispatcher?.runOnce();
    expect((await progressOf()).progress?.caughtUp).toBe(true);

    // An event type the projection does not subscribe to still moves its cursor, so other features and
    // tenants writing all day do not keep caughtUp false.
    await append(stack.db, {
      aggregateId: crypto.randomUUID(),
      aggregateType: "unrelated-thing",
      tenantId: tenantA,
      expectedVersion: 0,
      type: "unrelated:thing-happened",
      payload: {},
      metadata: { userId: "operator-counts-test" },
    });
    expect((await progressOf()).progress?.caughtUp).toBe(false);
    await stack.eventDispatcher?.runOnce();
    expect((await progressOf()).progress?.caughtUp).toBe(true);

    const rows = await countsSeenBy(operator);
    const ordersPerTenant = (tenantId: string) =>
      rows.filter((row) => row.sourceTenantId === tenantId).length;
    expect(rows).toHaveLength(4);
    expect(ordersPerTenant(tenantA)).toBe(2);
    expect(ordersPerTenant(tenantB)).toBe(2);
    expect(await countsSeenBy(customerA)).toEqual([]);
    expect(await countsSeenBy(customerB)).toEqual([]);

    // Three foreign events, one audit event: the reporting window dedups the rest.
    const reads = auditEvents.filter(
      (event) => event.kind === "cross-tenant-read" && event.handler === OPERATOR_PROJECTION,
    );
    expect(reads).toHaveLength(1);
    expect(reads[0]?.reason).toBe("operator dashboard shows how many orders each tenant placed");
    expect(reads[0]?.tenantId).toBe(OPERATOR_TENANT_ID);
  });

  test("a tenant that is not the target cannot read the projection's progress", async () => {
    await stack.http.writeOk(
      "pubsub-orders:write:order:place",
      { customer: "Alice", product: "Widget" },
      customerA,
    );
    await stack.eventDispatcher?.runOnce();

    const rejected = await stack.http.queryErr(
      "pubsub-orders:query:operator:progress",
      {},
      customerA,
    );
    expect(rejected.code).toBe("access_denied");
  });

  test("ids inside an open gap are not reported as processed, and the projection is not caught up", async () => {
    for (const customer of ["Alice", "Anna", "Bob"]) {
      await stack.http.writeOk(
        "pubsub-orders:write:order:place",
        { customer, product: "Widget" },
        customerA,
      );
    }
    await stack.eventDispatcher?.runOnce();

    const events = await selectMany<{ id: bigint; createdAt: Temporal.Instant }>(
      stack.db,
      eventsTable,
      {},
      { orderBy: { col: "id", direction: "asc" } },
    );
    // Each order writes two events in one transaction, so the third event is the first of the second order.
    const [, lastBeforeGap, gapStart] = events;
    if (!lastBeforeGap || !gapStart) throw new Error("expected at least three events");
    expect(Temporal.Instant.compare(lastBeforeGap.createdAt, gapStart.createdAt)).toBeLessThan(0);

    // An id below the cursor that never became visible: the processed prefix ends right before it.
    await updateMany(
      stack.db,
      eventConsumerStateTable,
      { pendingGaps: [{ from: gapStart.id.toString(), to: gapStart.id.toString(), xmax: "0" }] },
      { name: OPERATOR_PROJECTION, instanceId: SHARED_INSTANCE_SENTINEL },
    );

    const { progress } = await stack.http.queryOk<ProgressResult>(
      "pubsub-orders:query:operator:progress",
      {},
      operator,
    );
    expect(progress?.caughtUp).toBe(false);
    expect(
      Temporal.Instant.from(progress?.processedUpTo ?? "").equals(lastBeforeGap.createdAt),
    ).toBe(true);
  });
});
