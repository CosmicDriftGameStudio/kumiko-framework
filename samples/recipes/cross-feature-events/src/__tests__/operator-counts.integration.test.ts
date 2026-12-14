// Cross-tenant MSP (crossTenant grant): the orders of two tenants are recorded as rows of the
// operator tenant. A session of a source tenant sees none of them, and every foreign event is
// measured and audited like a crossTenantReads use.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-framework/engine";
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

describe("r.multiStreamProjection with crossTenant", () => {
  test("orders of two tenants land in the operator tenant, a source tenant sees 0 rows, the read is audited once", async () => {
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

    const rows = await countsSeenBy(operator);
    const ordersPerTenant = (tenantId: string) =>
      rows.filter((row) => row.sourceTenantId === tenantId).length;
    expect(rows).toHaveLength(3);
    expect(ordersPerTenant(tenantA)).toBe(2);
    expect(ordersPerTenant(tenantB)).toBe(1);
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
});
