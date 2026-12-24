// The one-batch creation yields the same catalog as the per-table push and leaves existing tables
// alone. Every case compares a whole catalog, so each one has a database of its own.

import { afterAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "@cosmicdrift/kumiko-testing/stack";
import { defineUnmanagedTable } from "../entity-table-meta.ts";
import { asRawClient } from "../query.ts";
import { unsafeCreateMissingTables, unsafePushTables } from "../table-push.ts";
import { globalLabelTable, labelTable } from "./db-stage.ts";

const items = labelTable("store_batch_items", {
  indexes: [
    { name: "store_batch_items_label_idx", columns: ["tenant_id", "label"], unique: true },
    { name: "store_batch_items_open_idx", columns: ["label"], whereSql: "label IS NOT NULL" },
  ],
});
const settings = globalLabelTable("store_batch_settings");
const links = defineUnmanagedTable({
  tableName: "store_batch_links",
  columns: [
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "item_id", pgType: "uuid", notNull: true },
  ],
  compositePrimaryKey: { name: "store_batch_links_pk", columns: ["tenant_id", "item_id"] },
});
const secured = { rowLevelSecurity: "on" } as const;

const openDbs: TestDb[] = [];
async function freshDb() {
  const testDb = await createTestDb();
  openDbs.push(testDb);
  return testDb.db;
}
afterAll(async () => {
  for (const testDb of openDbs) await testDb.cleanup();
});

/** Columns, indexes, row-level security and policies of the tables whose name is LIKE `name`. */
async function catalogOf(db: TestDb["db"], name = "%") {
  const read = (sql: string) => asRawClient(db).unsafe<Record<string, unknown>>(sql, [name]);
  return {
    columns: await read(`
      SELECT table_name, column_name, ordinal_position, data_type, is_nullable, column_default
      FROM information_schema.columns WHERE table_schema = 'public' AND table_name LIKE $1
      ORDER BY table_name, ordinal_position`),
    indexes: await read(`
      SELECT tablename, indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename LIKE $1 ORDER BY tablename, indexname`),
    rowLevelSecurity: await read(`
      SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname LIKE $1
      ORDER BY relname`),
    policies: await read(`
      SELECT tablename, policyname, permissive, roles::text AS roles, cmd, qual, with_check
      FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE $1
      ORDER BY tablename, policyname`),
  };
}

test("builds the same catalog as the per-table push", async () => {
  const [perTable, batch] = [await freshDb(), await freshDb()];
  await unsafePushTables(perTable, { items, settings, links }, undefined, secured);
  await unsafeCreateMissingTables(batch, [items, settings, links], secured);

  const expected = await catalogOf(perTable);
  expect(expected.policies).toHaveLength(3);
  expect(await catalogOf(batch)).toEqual(expected);
});

test("leaves an existing table untouched and does nothing on a second call", async () => {
  const db = await freshDb();
  const unsecured = { rowLevelSecurity: "off" } as const;
  await unsafePushTables(db, { items: { ...items, indexes: [] } }, undefined, unsecured);
  const existing = await catalogOf(db, items.tableName);

  await unsafeCreateMissingTables(db, [items, settings, links], secured);
  const afterFirst = await catalogOf(db);
  expect(await catalogOf(db, items.tableName)).toEqual(existing);
  expect(afterFirst.policies.map(({ tablename }) => tablename)).toEqual([links.tableName]);

  await unsafeCreateMissingTables(db, [items, settings, links], secured);
  expect(await catalogOf(db)).toEqual(afterFirst);
});
