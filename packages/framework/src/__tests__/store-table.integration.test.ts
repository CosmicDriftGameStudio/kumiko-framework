// `r.storeTable` over a real boot: the table is created from the declaration and stays outside
// the event store.

import { expect, test } from "bun:test";
import { setupTestStackForSuite, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { defineUnmanagedTable } from "../db/entity-table-meta.ts";
import { insertOne, selectMany } from "../db/query.ts";
import { defineFeature } from "../engine/index.ts";

const webhookCache = defineUnmanagedTable({
  tableName: "rt_int_stripe_webhook_cache",
  columns: [
    { name: "event_id", pgType: "text", notNull: true, primaryKey: true },
    { name: "payload", pgType: "text", notNull: true },
    { name: "received_at", pgType: "timestamptz", notNull: true, defaultSql: "now()" },
  ],
});
const reason = "external Stripe webhook payload cache — write-only by webhook handler";
const feature = defineFeature("webhook-cache", (r) => {
  r.storeTable(webhookCache, { reason });
});
const stack = setupTestStackForSuite(() => ({ features: [feature] }));

test("a row comes back as written, and no event is stored for it", async () => {
  const eventsBefore = await storedEvents(stack.db, {});
  const row = {
    eventId: "evt_test_123",
    payload: JSON.stringify({ type: "invoice.paid", amount: 4200 }),
  };
  const insertedAt = Temporal.Now.instant();
  await insertOne(stack.db, webhookCache, row);

  const rows = await selectMany<{ receivedAt: Temporal.Instant }>(stack.db, webhookCache);
  expect(rows).toEqual([expect.objectContaining(row)]);
  const receivedAt = rows[0]?.receivedAt;
  expect(receivedAt).toBeInstanceOf(Temporal.Instant);
  // The database sets it, and its clock may differ from ours.
  expect(Math.abs(receivedAt?.since(insertedAt).total("seconds") ?? Infinity)).toBeLessThan(60);
  expect(await storedEvents(stack.db, {})).toEqual(eventsBefore);
});

test("the registry names its owner and reason", () => {
  const entry = stack.registry.getAllStoreTables().get("rt_int_stripe_webhook_cache");
  expect(entry).toMatchObject({ featureName: "webhook-cache", reason });
  expect(entry?.meta).toBe(webhookCache);
});

test("creating it again keeps the table and its rows", async () => {
  await insertOne(stack.db, webhookCache, { eventId: "evt_kept", payload: "{}" });
  await unsafePushTables(stack.db, { webhookCache });
  expect(await selectMany(stack.db, webhookCache, { eventId: "evt_kept" })).toHaveLength(1);
});
