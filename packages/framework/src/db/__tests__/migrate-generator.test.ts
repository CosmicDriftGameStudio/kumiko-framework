import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ColumnMeta, EntityTableMeta, IndexMeta } from "../entity-table-meta.ts";
import {
  assertUniqueTableNames,
  assertValidMigrationName,
  diffSnapshots,
  generateMigration,
  loadSnapshotJson,
  renderMigrationSql,
  snapshotFromMetas,
} from "../migrate-generator.ts";
import { migrationSql, tableMeta, tenantColumn, withTempDir } from "./unit-stage.ts";

const text = (name: string, notNull = false): ColumnMeta => ({ name, pgType: "text", notNull });
const envelope: ColumnMeta = { name: "envelope", pgType: "jsonb", notNull: true };
const managedTable = (tableName: string, ...columns: ColumnMeta[]) =>
  tableMeta(tableName, columns, { source: "managed" });
const indexedTable = (
  tableName: string,
  indexes: readonly IndexMeta[],
  source: EntityTableMeta["source"] = "unmanaged",
) => tableMeta(tableName, [], { indexes, source });

const diffOf = (prev: readonly EntityTableMeta[], next: readonly EntityTableMeta[]) =>
  diffSnapshots(snapshotFromMetas(prev), snapshotFromMetas(next));

const generate = (prev: readonly EntityTableMeta[] | null, next: readonly EntityTableMeta[]) =>
  generateMigration({
    metas: next,
    prevSnapshot: prev && snapshotFromMetas(prev),
    name: "step",
    sequenceNumber: 2,
  });

describe("snapshotFromMetas", () => {
  test("sorts tables by name", () => {
    const snapshot = snapshotFromMetas([tableMeta("zebras"), tableMeta("apples")]);
    expect(snapshot.tables.map((t) => t.tableName)).toEqual(["apples", "zebras"]);
    expect(snapshot.version).toBe(1);
  });

  // The snapshot is compared byte by byte and its order reaches the migration SQL. localeCompare
  // puts "apple" first and would make both depend on the runner's locale.
  test("sorts by codepoint, not locale", () => {
    const snapshot = snapshotFromMetas([tableMeta("apple"), tableMeta("Zebra")]);
    expect(snapshot.tables.map((t) => t.tableName)).toEqual(["Zebra", "apple"]);
  });
});

describe("diffSnapshots", () => {
  test("without a previous snapshot every table is new", () => {
    const diff = diffSnapshots(null, snapshotFromMetas([tableMeta("tasks")]));
    expect(diff.newTables.map((t) => t.tableName)).toEqual(["tasks"]);
    expect(diff.droppedTables).toEqual([]);
  });

  test("detects a dropped table and a new column", () => {
    const diff = diffOf(
      [tableMeta("tasks"), tableMeta("legacy")],
      [tableMeta("tasks", [text("title", true)])],
    );
    expect(diff.droppedTables).toEqual(["legacy"]);
    expect(diff.changedTables[0]?.newColumns.map((c) => c.name)).toEqual(["title"]);
  });
});

describe("a new table", () => {
  test("renderMigrationSql emits CREATE TABLE under the migration name", () => {
    const diff = diffSnapshots(null, snapshotFromMetas([tableMeta("tasks")]));
    const sql = renderMigrationSql(diff, { name: "init", sequenceNumber: 1 });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "tasks"');
    expect(sql).toContain("Migration 0001_init");
  });

  test("generateMigration bundles snapshot, SQL and file name", () => {
    const metas = [tableMeta("tasks")];
    const out = generateMigration({ metas, prevSnapshot: null, name: "init", sequenceNumber: 1 });
    expect(out.snapshot.tables).toHaveLength(1);
    expect(out.sqlContent).toContain("0001_init");
    expect(out.filename).toBe("0001_init.sql");
  });
});

describe("changed columns of a managed table", () => {
  test("a NOT NULL column without default recreates the table", () => {
    const sql = migrationSql(managedTable("read_a"), managedTable("read_a", envelope));
    expect(sql).toContain('DROP TABLE IF EXISTS "read_a";');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "read_a"');
    expect(sql).not.toContain("ADD COLUMN");
    expect(sql).toContain(
      "-- WARN: destructive change (new NOT NULL column(s) without default: envelope) " +
        "forces DROP+CREATE + full event replay.",
    );
    expect(sql).toContain("Consider an Expand/Contract split across two releases");
  });

  test("a renamed column recreates the table with the new shape", () => {
    const sql = migrationSql(
      managedTable("read_a", text("old_name", true)),
      managedTable("read_a", text("new_name", true)),
    );
    expect(sql).toContain('DROP TABLE IF EXISTS "read_a";');
    expect(sql).toContain('"new_name"');
    expect(sql).not.toContain("DROP COLUMN");
  });

  test("a nullable column is added in place", () => {
    const sql = migrationSql(managedTable("read_a"), managedTable("read_a", text("note")));
    expect(sql).toContain('ALTER TABLE "read_a" ADD COLUMN "note"');
    expect(sql).not.toContain("DROP TABLE");
    expect(sql).not.toContain("WARN: destructive change");
  });

  test("the warning names every reason for the recreate", () => {
    const sql = migrationSql(
      managedTable("read_b", text("old_col")),
      managedTable("read_b", envelope),
    );
    expect(sql).toContain("dropped column(s): old_col");
    expect(sql).toContain("new NOT NULL column(s) without default: envelope");
  });
});

describe("changed columns of an unmanaged table, which holds real data", () => {
  test("a NOT NULL column without default is added in place", () => {
    const sql = migrationSql(tableMeta("app_data"), tableMeta("app_data", [envelope]));
    expect(sql).toContain('ALTER TABLE "app_data" ADD COLUMN "envelope"');
    expect(sql).not.toContain("DROP TABLE");
    expect(sql).not.toContain("WARN: destructive change");
  });

  // Without USING Postgres casts implicitly and reads the TimeZone of the session.
  test.each([
    ["timestamptz", "date", `("period_from" AT TIME ZONE 'UTC')::date`],
    ["date", "timestamptz", `("period_from"::timestamp AT TIME ZONE 'UTC')`],
  ] as const)("%s to %s converts through UTC", (from, to, using) => {
    const invoices = (pgType: ColumnMeta["pgType"]) =>
      tableMeta("store_invoices", [{ name: "period_from", pgType, notNull: true }]);
    const sql = migrationSql(invoices(from), invoices(to));
    expect(sql).toContain(
      `ALTER TABLE "store_invoices" ALTER COLUMN "period_from" TYPE ${to} USING ${using};`,
    );
    expect(sql).not.toContain("WARN: column-type-change");
  });

  test("a commented not-empty guard precedes the commented drop", () => {
    const sql = migrationSql(tableMeta("store_a", [text("o'legacy")]), tableMeta("store_a"));
    const lines = sql.split("\n");
    const guardIndex = lines.findIndex((line) => line.startsWith("-- DO $$"));
    const dropIndex = lines.findIndex((line) => line.startsWith("-- DESTRUCTIVE: ALTER TABLE"));
    expect(guardIndex).toBeGreaterThan(-1);
    expect(dropIndex).toBe(guardIndex + 1);
    expect(lines[guardIndex]).toContain(
      `IF EXISTS (SELECT 1 FROM "store_a" WHERE "o'legacy" IS NOT NULL)`,
    );
    expect(lines[guardIndex]).toContain(`RAISE EXCEPTION 'store_a.o''legacy is not empty'`);
    expect(lines[guardIndex]).not.toContain("DESTRUCTIVE");
  });
});

describe("a changed primary key", () => {
  const id: ColumnMeta = { name: "id", pgType: "uuid", notNull: true };
  const columns = [id, tenantColumn];
  const composite = (name: string, ...keyColumns: string[]) =>
    tableMeta("orders", [], { columns, compositePrimaryKey: { name, columns: keyColumns } });
  const singleKey = tableMeta("orders", [tenantColumn]);
  const compositeKey = composite("orders_pkey", "tenant_id", "id");

  test("single to composite drops and adds the constraint", () => {
    const sql = migrationSql(singleKey, compositeKey);
    expect(sql).toContain('ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_pkey";');
    expect(sql).toContain(
      'ALTER TABLE "orders" ADD CONSTRAINT "orders_pkey" PRIMARY KEY ("tenant_id", "id");',
    );
    expect(sql).toContain("-- WARN: primary-key change (id → tenant_id, id)");
  });

  test("a key over a column added in the same diff comes after its ADD COLUMN", () => {
    const withRegion = tableMeta("orders", [], {
      columns: [...columns, text("region", true)],
      compositePrimaryKey: { name: "orders_pkey", columns: ["tenant_id", "region", "id"] },
    });
    const sql = migrationSql(singleKey, withRegion);
    const addColumnAt = sql.indexOf('ADD COLUMN "region"');
    const addKeyAt = sql.indexOf('ADD CONSTRAINT "orders_pkey" PRIMARY KEY');
    expect(addColumnAt).toBeGreaterThan(-1);
    expect(addKeyAt).toBeGreaterThan(addColumnAt);
  });

  test("the column order inside a composite key counts", () => {
    const reordered = composite("orders_pkey", "id", "tenant_id");
    expect(diffOf([compositeKey], [reordered]).changedTables).toHaveLength(1);
  });

  test("a renamed composite constraint is a change", () => {
    const sql = migrationSql(compositeKey, composite("orders_tenant_pk", "tenant_id", "id"));
    expect(sql).toContain('DROP CONSTRAINT IF EXISTS "orders_pkey"');
    expect(sql).toContain('ADD CONSTRAINT "orders_tenant_pk"');
  });

  test("an unchanged key produces no diff", () => {
    expect(diffOf([tableMeta("orders")], [tableMeta("orders")]).changedTables).toEqual([]);
  });

  test("a managed table is recreated and replayed", () => {
    const sql = migrationSql(
      { ...singleKey, source: "managed" },
      { ...compositeKey, source: "managed" },
    );
    expect(sql).toContain('DROP TABLE IF EXISTS "orders";');
    expect(sql).toContain("primary-key change: id → tenant_id, id");
    expect(sql).not.toContain("DROP CONSTRAINT");
  });
});

describe("changed indexes", () => {
  const statusIndex: IndexMeta = { name: "read_a_status_idx", columns: ["status"] };
  const emailIndex: IndexMeta = {
    name: "read_a_email_bidx",
    columns: ["email_bidx"],
    unique: true,
    whereSql: '"email_bidx" IS NOT NULL',
  };
  const widenedWhere = '"email_bidx" IS NOT NULL AND "is_deleted" = false';
  const beforePredicate = indexedTable("read_a", [emailIndex]);
  const afterPredicate = indexedTable("read_a", [{ ...emailIndex, whereSql: widenedWhere }]);

  test("a changed predicate alone makes the table a changed one", () => {
    const { changedTables } = diffOf([beforePredicate], [afterPredicate]);
    expect(changedTables).toHaveLength(1);
    expect(changedTables[0]?.changedIndexes).toEqual([
      {
        name: "read_a_email_bidx",
        whereSqlChanged: { from: '"email_bidx" IS NOT NULL', to: widenedWhere },
      },
    ]);
  });

  test("a changed predicate drops and recreates the index", () => {
    const sql = migrationSql(beforePredicate, afterPredicate);
    expect(sql).toContain('DROP INDEX IF EXISTS "read_a_email_bidx";');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "read_a_email_bidx" ON "read_a" ("email_bidx") ' +
        `WHERE ${widenedWhere};`,
    );
    expect(sql).toContain("changed (where");
  });

  test.each<[string, Partial<IndexMeta>, string]>([
    [
      "column list",
      { columns: ["status", "tenant_id"] },
      'CREATE INDEX IF NOT EXISTS "read_a_status_idx" ON "read_a" ("status", "tenant_id");',
    ],
    ["uniqueness", { unique: true }, 'CREATE UNIQUE INDEX IF NOT EXISTS "read_a_status_idx"'],
  ])("a changed %s drops and recreates the index", (_name, change, createIndex) => {
    const sql = migrationSql(
      indexedTable("read_a", [statusIndex]),
      indexedTable("read_a", [{ ...statusIndex, ...change }]),
    );
    expect(sql).toContain('DROP INDEX IF EXISTS "read_a_status_idx";');
    expect(sql).toContain(createIndex);
  });

  test("needsManualWhere comments out DROP and CREATE, so no live index goes unreplaced", () => {
    const sql = migrationSql(
      indexedTable("read_a", [{ ...statusIndex, whereSql: "status = 'active'" }]),
      indexedTable("read_a", [{ ...statusIndex, needsManualWhere: true }]),
    );
    expect(sql).toContain('-- (review) DROP INDEX IF EXISTS "read_a_status_idx";');
    expect(sql).not.toMatch(/^DROP INDEX IF EXISTS "read_a_status_idx";$/m);
    expect(sql).toContain('-- CREATE INDEX IF NOT EXISTS "read_a_status_idx"');
    expect(sql).not.toMatch(/^CREATE INDEX IF NOT EXISTS "read_a_status_idx"/m);
  });

  test("a new index with needsManualWhere is commented out as well", () => {
    const sql = migrationSql(
      tableMeta("read_a"),
      indexedTable("read_a", [{ ...statusIndex, needsManualWhere: true }]),
    );
    expect(sql).toContain('-- CREATE INDEX IF NOT EXISTS "read_a_status_idx"');
    expect(sql).not.toMatch(/^CREATE INDEX IF NOT EXISTS "read_a_status_idx"/m);
  });

  test.each([
    ["the same index", "status IS NOT NULL", "status IS NOT NULL"],
    [
      "a predicate that differs in whitespace",
      '"a" IS NOT NULL AND "b" = false',
      '"a" IS NOT NULL\n  AND "b" = false ',
    ],
  ])("%s is no change", (_name, before, after) => {
    const diff = diffOf(
      [indexedTable("read_a", [{ ...statusIndex, whereSql: before }])],
      [indexedTable("read_a", [{ ...statusIndex, whereSql: after }])],
    );
    expect(diff.changedTables).toEqual([]);
  });

  test("a managed table whose index becomes unique is recreated, an unmanaged one is not", () => {
    const uniqueIndex = { ...statusIndex, unique: true };
    const managed = migrationSql(
      indexedTable("read_a", [statusIndex], "managed"),
      indexedTable("read_a", [uniqueIndex], "managed"),
    );
    expect(managed).toContain('DROP TABLE IF EXISTS "read_a";');
    expect(managed).toContain("changed UNIQUE index(es): read_a_status_idx");
    const unmanaged = migrationSql(
      indexedTable("read_a", [statusIndex]),
      indexedTable("read_a", [uniqueIndex]),
    );
    expect(unmanaged).not.toContain("DROP TABLE");
  });

  test("a managed unique index whose WHERE goes away recreates the table", () => {
    const sql = migrationSql(
      indexedTable("read_a", [emailIndex], "managed"),
      indexedTable("read_a", [{ ...emailIndex, whereSql: undefined }], "managed"),
    );
    expect(sql).toContain('DROP TABLE IF EXISTS "read_a";');
  });
});

describe("the CREATE INDEX CONCURRENTLY hint", () => {
  const index: IndexMeta = {
    name: "messages_tenant_user_created_idx",
    columns: ["tenant_id", "user_id", "created_at"],
  };
  const createIndex = 'CREATE INDEX IF NOT EXISTS "messages_tenant_user_created_idx"';
  const before = tableMeta("messages");
  const after = indexedTable("messages", [index]);

  test("comes with a new index on an existing table, not on a new table", () => {
    const { sqlContent } = generate([before], [after]);
    expect(sqlContent).toContain(createIndex);
    expect(sqlContent).toContain("CREATE INDEX CONCURRENTLY");
    expect(generate(null, [after]).sqlContent).not.toContain("CREATE INDEX CONCURRENTLY");
  });

  test("is left out for an index on a column the same migration adds", () => {
    const withColumn = tableMeta("messages", [text("created_at")], { indexes: [index] });
    const { sqlContent } = generate([before], [withColumn]);
    expect(sqlContent).toContain('ADD COLUMN "created_at"');
    expect(sqlContent).toContain(createIndex);
    expect(sqlContent).not.toContain("CONCURRENTLY");
  });

  test("asks for a new name when an index is replaced, the old name would be dropped", () => {
    const replaced = indexedTable("messages", [{ ...index, columns: ["user_id"] }]);
    const { sqlContent } = generate([after], [replaced]);
    expect(sqlContent).toContain('DROP INDEX IF EXISTS "messages_tenant_user_created_idx";');
    expect(sqlContent).toContain("give\n-- the index a new name");
  });
});

describe("input checks", () => {
  test("a migration name is alphanumeric with inner hyphens and at most 64 long", () => {
    expect(() => assertValidMigrationName("add-user-table")).not.toThrow();
    expect(() => assertValidMigrationName("-foo")).toThrow(/Invalid migration name/);
    expect(() => assertValidMigrationName(`a${"x".repeat(64)}`)).toThrow(/Invalid migration name/);
  });

  test("two metas of one table make generateMigration throw and name it", () => {
    const columnsOnly = (column: string) =>
      indexedTable("messages", [{ name: `messages_${column}_idx`, columns: [column] }]);
    expect(() =>
      generate([tableMeta("messages")], [columnsOnly("tenant_id"), columnsOnly("user_id")]),
    ).toThrow(/messages/);
  });

  test("assertUniqueTableNames reports every duplicated table at once", () => {
    const tables = (...names: string[]) => names.map((name) => tableMeta(name));
    expect(() => assertUniqueTableNames(tables("a", "a", "b", "b", "b", "c"))).toThrow(
      /"a" 2 times[\s\S]*"b" 3 times/,
    );
    expect(() => assertUniqueTableNames(tables("a", "b"))).not.toThrow();
  });
});

describe("loadSnapshotJson", () => {
  const { version } = snapshotFromMetas([]);
  const load = (content: unknown) =>
    withTempDir((dir) => {
      const path = join(dir, "snapshot.json");
      writeFileSync(path, JSON.stringify(content));
      return loadSnapshotJson(path);
    });
  const withEventSchema = (entry: object) => ({
    version,
    tables: [],
    eventSchemas: { "thing-happened": entry },
  });

  test("returns null for a missing file", () => {
    expect(withTempDir((dir) => loadSnapshotJson(join(dir, "missing.json")))).toBeNull();
  });

  test("accepts a snapshot without generatedAt", () => {
    expect(load({ version, tables: [] })).toEqual({ version, tables: [] });
  });

  test.each<[string, object, string]>([
    ["tables that are no list", { version, tables: {} }, "is malformed: expected a tables list"],
    ["a generatedAt that is no string", { version, generatedAt: 5, tables: [] }, "is malformed"],
    ["an event schema without version", withEventSchema({ fingerprint: "abc" }), "is malformed"],
    [
      "an event schema with a string version",
      withEventSchema({ version: "1", fingerprint: "abc" }),
      "is malformed",
    ],
    ["an event schema without fingerprint", withEventSchema({ version: 1 }), "is malformed"],
    [
      "another version, before the shape check",
      { version: version + 1, tables: [] },
      `expected ${version}`,
    ],
  ])("rejects %s", (_name, content, message) => {
    expect(() => load(content)).toThrow(message);
  });
});

describe("entity column rename guard", () => {
  const entityTable = (entityEventVersion: number | undefined, ...columns: ColumnMeta[]) =>
    tableMeta("read_a", columns, { source: "managed", entityEventVersion });
  const oldName = text("old_name");
  const newName = text("new_name");
  const reported = [
    { tableName: "read_a", droppedColumns: ["old_name"], newColumns: ["new_name"] },
  ];

  type Version = number | undefined;

  test.each<[string, Version, Version, typeof reported]>([
    ["without a raised eventVersion is reported", 1, 1, reported],
    ["with a raised eventVersion passes", 1, 2, []],
    // Snapshots written before entityEventVersion existed count as version 1.
    ["against an older snapshot is reported", undefined, 1, reported],
    ["against an older snapshot passes once raised", undefined, 2, []],
    ["on a projection table is not checked", undefined, undefined, []],
  ])("drop and add %s", (_name, before, after, renames) => {
    const result = generate([entityTable(before, oldName)], [entityTable(after, newName)]);
    expect(result.unversionedEntityRenames).toEqual(renames);
  });

  test("a pure drop is allowed", () => {
    const result = generate([entityTable(1, oldName)], [entityTable(1)]);
    expect(result.unversionedEntityRenames).toEqual([]);
  });

  test("dropping the soft-delete columns is reported", () => {
    const softDelete: ColumnMeta = { name: "is_deleted", pgType: "boolean", notNull: true };
    const without = entityTable(1);
    const removed = generate([entityTable(1, softDelete)], [without]);
    expect(removed.removedSoftDeletes).toEqual(["read_a"]);
    expect(generate([without], [without]).removedSoftDeletes).toEqual([]);
  });

  test("a raised eventVersion alone is no schema change", () => {
    const result = generate([entityTable(1, oldName)], [entityTable(2, oldName)]);
    expect(result.diff.changedTables).toEqual([]);
    expect(result.unversionedEntityRenames).toEqual([]);
  });
});
