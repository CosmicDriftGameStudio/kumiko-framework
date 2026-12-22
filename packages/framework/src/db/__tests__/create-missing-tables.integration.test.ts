// The one-batch creation yields the same catalog as the per-table push and leaves existing tables alone.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "@cosmicdrift/kumiko-testing/stack";
import { defineUnmanagedTable } from "../entity-table-meta.ts";
import { asRawClient } from "../query.ts";
import { unsafeCreateMissingTables, unsafePushTables } from "../table-push.ts";

const tenantTable = defineUnmanagedTable({
  tableName: "store_batch_items",
  columns: [
    {
      name: "id",
      pgType: "uuid",
      notNull: true,
      primaryKey: true,
      defaultSql: "gen_random_uuid()",
    },
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "label", pgType: "text", notNull: false },
  ],
  indexes: [
    { name: "store_batch_items_label_idx", columns: ["tenant_id", "label"], unique: true },
    { name: "store_batch_items_open_idx", columns: ["label"], whereSql: "label IS NOT NULL" },
  ],
  systemRowsReadable: true,
});

const globalTable = defineUnmanagedTable({
  tableName: "store_batch_settings",
  tenancy: "global",
  columns: [{ name: "key", pgType: "text", notNull: true, primaryKey: true }],
});

const compositeKeyTable = defineUnmanagedTable({
  tableName: "store_batch_links",
  columns: [
    { name: "tenant_id", pgType: "uuid", notNull: true },
    { name: "item_id", pgType: "uuid", notNull: true },
  ],
  compositePrimaryKey: { name: "store_batch_links_pk", columns: ["tenant_id", "item_id"] },
});

const metas = [tenantTable, globalTable, compositeKeyTable];

type CatalogRow = Record<string, unknown>;

async function readCatalog(testDb: TestDb) {
  const raw = asRawClient(testDb.db);
  return {
    columns: await raw.unsafe<CatalogRow>(`
      SELECT table_name, column_name, ordinal_position, data_type, is_nullable, column_default
      FROM information_schema.columns WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position`),
    indexes: await raw.unsafe<CatalogRow>(`
      SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public'
      ORDER BY tablename, indexname`),
    rowLevelSecurity: await raw.unsafe<CatalogRow>(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname`),
    policies: await raw.unsafe<CatalogRow>(`
      SELECT tablename, policyname, permissive, roles::text AS roles, cmd, qual, with_check
      FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname`),
  };
}

const openDbs: TestDb[] = [];

async function freshDb(): Promise<TestDb> {
  const testDb = await createTestDb();
  openDbs.push(testDb);
  return testDb;
}

let perTableDb: TestDb;
let batchDb: TestDb;

beforeAll(async () => {
  perTableDb = await freshDb();
  batchDb = await freshDb();
  await unsafePushTables(
    perTableDb.db,
    { items: tenantTable, settings: globalTable, links: compositeKeyTable },
    undefined,
    { rowLevelSecurity: "on" },
  );
  await unsafeCreateMissingTables(batchDb.db, metas, { rowLevelSecurity: "on" });
});

afterAll(async () => {
  for (const testDb of openDbs) await testDb.cleanup();
});

describe("unsafeCreateMissingTables", () => {
  test("builds the same catalog as the per-table push", async () => {
    const expected = await readCatalog(perTableDb);
    expect(expected.policies).toHaveLength(3);
    expect(await readCatalog(batchDb)).toEqual(expected);
  });

  test("leaves an existing table untouched and does nothing on a second call", async () => {
    const testDb = await freshDb();
    await unsafePushTables(testDb.db, { items: { ...tenantTable, indexes: [] } }, undefined, {
      rowLevelSecurity: "off",
    });
    const before = await readCatalog(testDb);

    await unsafeCreateMissingTables(testDb.db, metas, { rowLevelSecurity: "on" });
    const afterFirst = await readCatalog(testDb);
    const ofExistingTable = (catalog: typeof before) => ({
      indexes: catalog.indexes.filter((row) => row["tablename"] === tenantTable.tableName),
      rowLevelSecurity: catalog.rowLevelSecurity.filter(
        (row) => row["relname"] === tenantTable.tableName,
      ),
      policies: catalog.policies.filter((row) => row["tablename"] === tenantTable.tableName),
    });
    expect(ofExistingTable(afterFirst)).toEqual(ofExistingTable(before));
    expect(afterFirst.policies.map((row) => row["tablename"])).toEqual([
      compositeKeyTable.tableName,
    ]);

    await unsafeCreateMissingTables(testDb.db, metas, { rowLevelSecurity: "on" });
    expect(await readCatalog(testDb)).toEqual(afterFirst);
  });
});
