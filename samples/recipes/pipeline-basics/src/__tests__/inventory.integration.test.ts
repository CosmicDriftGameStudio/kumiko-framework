// Pipeline Basics — Integration Test
//
// Drives every Tier-1 step end-to-end against a real Postgres
// stack via setupTestStack. The handlers under test live in
// ../feature.ts; this file proves they wire correctly to the
// HTTP dispatcher + event-store + projections.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetEventStore,
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { inventoryFeature } from "../feature";
import { lowStockAlertsTable, productTable } from "../schema";

let stack: TestStack;
const admin = createTestUser({ roles: ["Admin"] });

beforeAll(async () => {
  // setupTestStack auto-pushes every table registered via r.projection() —
  // the inline `product-stock-counter` projection in the feature points
  // at productTable, so the aggregate table gets created automatically.
  // Only the custom non-aggregate projection (low_stock_alerts) needs an
  // explicit unsafePushTables — it has no projection registration.
  stack = await setupTestStack({ features: [inventoryFeature], systemHooks: [] });
  await unsafePushTables(stack.db, {
    read_inventory_low_stock_alerts: lowStockAlertsTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetEventStore(stack, ["read_inventory_products", "read_inventory_low_stock_alerts"]);
  await stack.redis.flushNamespace();
  await stack.eventDispatcher?.ensureRegistered();
});

async function createProduct(sku: string, name: string, initialStock: number): Promise<string> {
  const { id } = await stack.http.writeOk<{ id: string }>(
    "inventory:write:product:create",
    { sku, name, initialStock },
    admin,
  );
  return id;
}

function adjustStock(id: string, delta: number, reason: string) {
  return stack.http.writeOk<{ id: string; newStock: number }>(
    "inventory:write:product:adjust-stock",
    { id, delta, reason },
    admin,
  );
}

// A zero-delta adjustment is what writes the alert row for a below-threshold product.
async function createAlertedProduct(sku: string, name: string, stock: number): Promise<string> {
  const id = await createProduct(sku, name, stock);
  await adjustStock(id, 0, "seed");
  return id;
}

function alertsFor(productId: string) {
  return selectMany(stack.db, lowStockAlertsTable, { productId });
}

describe("Pipeline Basics — Inventory", () => {
  test("product:create — aggregate.create lands a row + returns id", async () => {
    const id = await createProduct("SKU-001", "Widget", 50);

    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const [row] = await selectMany(stack.db, productTable, { id });
    expect(row).toMatchObject({ sku: "SKU-001", name: "Widget", currentStock: 50 });
  });

  test("product:rename — first call updates, second call with same name is a no-op", async () => {
    const id = await createProduct("SKU-002", "Gizmo", 5);
    const rename = () =>
      stack.http.writeOk<{ id: string; renamed: boolean }>(
        "inventory:write:product:rename",
        { id, name: "Gizmo Pro" },
        admin,
      );

    expect((await rename()).renamed).toBe(true);
    expect((await rename()).renamed).toBe(false);
  });

  test("product:adjust-stock — below threshold inserts low-stock-alert", async () => {
    const id = await createProduct("SKU-003", "Bolt", 15);

    const adjusted = await adjustStock(id, -10, "shipped");
    expect(adjusted.newStock).toBe(5);

    const [alert] = await alertsFor(id);
    expect(alert).toBeDefined();
    expect(alert).toMatchObject({ productId: id, sku: "SKU-003", currentStock: 5, threshold: 10 });
  });

  test("product:adjust-stock — back above threshold deletes the alert", async () => {
    const id = await createAlertedProduct("SKU-004", "Nut", 5);
    expect((await alertsFor(id))[0]).toBeDefined();

    // Restock above threshold — branch.onFalse should delete the alert.
    await adjustStock(id, 20, "restock");
    expect(await alertsFor(id)).toHaveLength(0);
  });

  test("product:bulk-adjust — forEach updates each product sequentially", async () => {
    const ids = await Promise.all(
      [1, 2, 3].map((n) => createProduct(`SKU-BULK-${n}`, `Bulk-${n}`, 100)),
    );

    const result = await stack.http.writeOk<{ processed: number }>(
      "inventory:write:product:bulk-adjust",
      {
        adjustments: [
          { id: ids[0]!, delta: -5 },
          { id: ids[1]!, delta: -10 },
          { id: ids[2]!, delta: -50 },
        ],
      },
      admin,
    );
    expect(result.processed).toBe(3);

    // bulk-adjust deliberately omits the low-stock-alert branching, so no alert rows here.
    expect(await selectMany(stack.db, lowStockAlertsTable)).toHaveLength(0);
  });

  test("product:archive — appendEvent + projection cleanup in one TX", async () => {
    const id = await createAlertedProduct("SKU-ARCH", "Doomed", 5);
    expect((await alertsFor(id))[0]).toBeDefined();

    await stack.http.writeOk(
      "inventory:write:product:archive",
      { id, reason: "discontinued" },
      admin,
    );

    expect(await alertsFor(id)).toHaveLength(0);
  });

  test("report:archive-low-stock-products — read.findMany + forEach combined", async () => {
    const ids = await Promise.all(
      ["A", "B", "C"].map((sku) => createAlertedProduct(`SKU-LO-${sku}`, `Low-${sku}`, 3)),
    );
    expect(ids).toHaveLength(3);
    expect(await selectMany(stack.db, lowStockAlertsTable)).toHaveLength(3);

    const result = await stack.http.writeOk<{ archivedCount: number }>(
      "inventory:write:report:archive-low-stock-products",
      { reason: "ops-purge" },
      admin,
    );
    expect(result.archivedCount).toBe(3);
    expect(await selectMany(stack.db, lowStockAlertsTable)).toHaveLength(0);
  });

  test("low-stock-alerts:list — query handler returns alert rows", async () => {
    const id = await createAlertedProduct("SKU-LIST", "Alerted", 2);

    const result = await stack.http.queryOk<{ rows: Array<{ productId: string }> }>(
      "inventory:query:low-stock-alerts:list",
      {},
      admin,
    );
    expect(result.rows.map((row) => row.productId)).toContain(id);
  });
});
