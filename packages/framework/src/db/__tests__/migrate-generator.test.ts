import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EntityTableMeta, IndexMeta } from "../entity-table-meta.ts";
import {
  assertUniqueTableNames,
  assertValidMigrationName,
  diffSnapshots,
  generateMigration,
  loadSnapshotJson,
  renderMigrationSql,
  snapshotFromMetas,
} from "../migrate-generator.ts";

function meta(
  tableName: string,
  extraColumn?: EntityTableMeta["columns"][number],
  source: EntityTableMeta["source"] = "unmanaged",
): EntityTableMeta {
  return {
    tableName,
    source,
    indexes: [],
    columns: [
      { name: "id", pgType: "uuid", notNull: true, primaryKey: true },
      ...(extraColumn ? [extraColumn] : []),
    ],
  };
}

function metaWithIndexes(
  tableName: string,
  indexes: readonly IndexMeta[],
  source: EntityTableMeta["source"] = "unmanaged",
): EntityTableMeta {
  return {
    tableName,
    source,
    indexes,
    columns: [{ name: "id", pgType: "uuid", notNull: true, primaryKey: true }],
  };
}

describe("snapshotFromMetas", () => {
  test("sorts tables by name for stable snapshots", () => {
    const snap = snapshotFromMetas([meta("zebras"), meta("apples")]);
    expect(snap.tables.map((t) => t.tableName)).toEqual(["apples", "zebras"]);
    expect(snap.version).toBe(1);
  });

  test("sorts by codepoint, not locale — deterministic across ICU locales", () => {
    // localeCompare orders case-insensitively ("apple" < "Zebra"); codepoint
    // puts uppercase (U+005A) before lowercase (U+0061) → "Zebra" < "apple".
    // The snapshot JSON is byte-compared and the order carries into the
    // generated migration SQL, so a revert to localeCompare would reorder the
    // committed bytes depending on the runner's ICU locale. Fails the moment
    // anyone swaps compareByCodepoint back to localeCompare.
    const snap = snapshotFromMetas([meta("apple"), meta("Zebra")]);
    expect(snap.tables.map((t) => t.tableName)).toEqual(["Zebra", "apple"]);
  });
});

describe("diffSnapshots", () => {
  test("null prev → all tables are new", () => {
    const next = snapshotFromMetas([meta("tasks")]);
    const diff = diffSnapshots(null, next);
    expect(diff.newTables.map((t) => t.tableName)).toEqual(["tasks"]);
    expect(diff.droppedTables).toEqual([]);
  });

  test("detects dropped table and new column", () => {
    const prev = snapshotFromMetas([meta("tasks"), meta("legacy")]);
    const next = snapshotFromMetas([
      meta("tasks", { name: "title", pgType: "text", notNull: true }),
    ]);
    const diff = diffSnapshots(prev, next);
    expect(diff.droppedTables).toEqual(["legacy"]);
    expect(diff.changedTables[0]?.newColumns.map((c) => c.name)).toEqual(["title"]);
  });
});

describe("renderMigrationSql / generateMigration", () => {
  test("emits CREATE TABLE for new tables", () => {
    const diff = diffSnapshots(null, snapshotFromMetas([meta("tasks")]));
    const sql = renderMigrationSql(diff, { name: "init", sequenceNumber: 1 });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "tasks"');
    expect(sql).toContain("Migration 0001_init");
  });

  test("generateMigration bundles snapshot + sql", () => {
    const out = generateMigration({
      metas: [meta("tasks")],
      prevSnapshot: null,
      name: "init",
      sequenceNumber: 1,
    });
    expect(out.snapshot.tables).toHaveLength(1);
    expect(out.sqlContent).toContain("0001_init");
    expect(out.filename).toBe("0001_init.sql");
  });
});

describe("renderMigrationSql — managed recreate vs unmanaged in-place", () => {
  test("managed: NOT NULL column without default → DROP+CREATE, no in-place ADD", () => {
    const prev = snapshotFromMetas([meta("read_secrets", undefined, "managed")]);
    const next = snapshotFromMetas([
      meta("read_secrets", { name: "envelope", pgType: "jsonb", notNull: true }, "managed"),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "secrets",
      sequenceNumber: 2,
    });
    expect(sql).toContain('DROP TABLE IF EXISTS "read_secrets";');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "read_secrets"');
    expect(sql).not.toContain("ADD COLUMN");
    expect(sql).toContain(
      "-- WARN: destructive change (new NOT NULL column(s) without default: envelope) forces DROP+CREATE + full event replay.",
    );
    expect(sql).toContain("Consider an Expand/Contract split across two releases");
  });

  test("managed: column rename (drop + add NOT NULL) → DROP+CREATE with new shape", () => {
    const prev = snapshotFromMetas([
      meta("read_a", { name: "old_name", pgType: "text", notNull: true }, "managed"),
    ]);
    const next = snapshotFromMetas([
      meta("read_a", { name: "new_name", pgType: "text", notNull: true }, "managed"),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "rename",
      sequenceNumber: 3,
    });
    expect(sql).toContain('DROP TABLE IF EXISTS "read_a";');
    expect(sql).toContain('"new_name"');
    expect(sql).not.toContain("DROP COLUMN");
  });

  test("managed: additive nullable column → in-place ADD COLUMN, no recreate", () => {
    const prev = snapshotFromMetas([meta("read_a", undefined, "managed")]);
    const next = snapshotFromMetas([
      meta("read_a", { name: "note", pgType: "text", notNull: false }, "managed"),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), { name: "note", sequenceNumber: 4 });
    expect(sql).toContain('ALTER TABLE "read_a" ADD COLUMN "note"');
    expect(sql).not.toContain("DROP TABLE");
    expect(sql).not.toContain("WARN: destructive change");
  });

  test("unmanaged: NOT NULL column without default → in-place ADD (real data, never recreated)", () => {
    const prev = snapshotFromMetas([meta("app_data")]);
    const next = snapshotFromMetas([
      meta("app_data", { name: "envelope", pgType: "jsonb", notNull: true }),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "appdata",
      sequenceNumber: 5,
    });
    expect(sql).toContain('ALTER TABLE "app_data" ADD COLUMN "envelope"');
    expect(sql).not.toContain("DROP TABLE");
    expect(sql).not.toContain("WARN: destructive change");
  });

  test("unmanaged: timestamptz → date type change emits an explicit UTC-anchored USING clause", () => {
    // A bare `ALTER COLUMN ... TYPE date` (no USING) falls back to PG's
    // implicit ::date cast, which reads the session TimeZone — the exact
    // non-determinism this issue fixes. Managed tables never hit this path
    // (they DROP+CREATE + replay from events instead); unmanaged/store_*
    // tables carry real data through an in-place ALTER, so the generator
    // must anchor at UTC explicitly rather than emit the generic naive cast.
    const prev = snapshotFromMetas([
      meta("store_invoices", { name: "period_from", pgType: "timestamptz", notNull: true }),
    ]);
    const next = snapshotFromMetas([
      meta("store_invoices", { name: "period_from", pgType: "date", notNull: true }),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "invoice-date",
      sequenceNumber: 7,
    });
    expect(sql).toContain(
      'ALTER TABLE "store_invoices" ALTER COLUMN "period_from" TYPE date USING ("period_from" AT TIME ZONE \'UTC\')::date;',
    );
    expect(sql).not.toContain("WARN: column-type-change");
  });

  test("unmanaged: date → timestamptz type change emits the symmetric UTC-anchored USING clause", () => {
    const prev = snapshotFromMetas([
      meta("store_invoices", { name: "period_from", pgType: "date", notNull: true }),
    ]);
    const next = snapshotFromMetas([
      meta("store_invoices", { name: "period_from", pgType: "timestamptz", notNull: true }),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "invoice-date-widen",
      sequenceNumber: 8,
    });
    expect(sql).toContain(
      'ALTER TABLE "store_invoices" ALTER COLUMN "period_from" TYPE timestamptz USING ("period_from"::timestamp AT TIME ZONE \'UTC\');',
    );
    expect(sql).not.toContain("WARN: column-type-change");
  });

  test("managed: multiple recreate reasons at once → all named in the warning", () => {
    const prev = snapshotFromMetas([
      meta("read_b", { name: "old_col", pgType: "text", notNull: false }, "managed"),
    ]);
    const next = snapshotFromMetas([
      meta("read_b", { name: "envelope", pgType: "jsonb", notNull: true }, "managed"),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "multi",
      sequenceNumber: 6,
    });
    expect(sql).toContain("dropped column(s): old_col");
    expect(sql).toContain("new NOT NULL column(s) without default: envelope");
  });
});

describe("renderMigrationSql — changed index predicates", () => {
  test("diffSnapshots surfaces a whereSql-only change as a changed table (not silently dropped)", () => {
    // Regression for the scenario where an index keeps its name
    // and columns, only its partial-index predicate widens (adding the
    // soft-delete guard). Before the fix diffOneTable returned
    // null here — the table never reached changedTables at all.
    const prev = snapshotFromMetas([
      metaWithIndexes("read_users", [
        {
          name: "read_users_email_bidx",
          columns: ["email_bidx"],
          unique: true,
          whereSql: '"email_bidx" IS NOT NULL',
        },
      ]),
    ]);
    const next = snapshotFromMetas([
      metaWithIndexes("read_users", [
        {
          name: "read_users_email_bidx",
          columns: ["email_bidx"],
          unique: true,
          whereSql: '"email_bidx" IS NOT NULL AND "is_deleted" = false',
        },
      ]),
    ]);
    const diff = diffSnapshots(prev, next);
    expect(diff.changedTables).toHaveLength(1);
    expect(diff.changedTables[0]?.changedIndexes).toEqual([
      {
        name: "read_users_email_bidx",
        whereSqlChanged: {
          from: '"email_bidx" IS NOT NULL',
          to: '"email_bidx" IS NOT NULL AND "is_deleted" = false',
        },
      },
    ]);
  });

  test("emits DROP INDEX + CREATE INDEX with the new predicate", () => {
    const prev = snapshotFromMetas([
      metaWithIndexes("read_users", [
        {
          name: "read_users_email_bidx",
          columns: ["email_bidx"],
          unique: true,
          whereSql: '"email_bidx" IS NOT NULL',
        },
      ]),
    ]);
    const next = snapshotFromMetas([
      metaWithIndexes("read_users", [
        {
          name: "read_users_email_bidx",
          columns: ["email_bidx"],
          unique: true,
          whereSql: '"email_bidx" IS NOT NULL AND "is_deleted" = false',
        },
      ]),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "predicate",
      sequenceNumber: 9,
    });
    expect(sql).toContain('DROP INDEX IF EXISTS "read_users_email_bidx";');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "read_users_email_bidx" ON "read_users" ("email_bidx") WHERE "email_bidx" IS NOT NULL AND "is_deleted" = false;',
    );
    expect(sql).toContain("changed (where");
  });

  test("emits DROP INDEX + CREATE INDEX when only the column list changes", () => {
    const prev = snapshotFromMetas([
      metaWithIndexes("read_orders", [{ name: "read_orders_status_idx", columns: ["status"] }]),
    ]);
    const next = snapshotFromMetas([
      metaWithIndexes("read_orders", [
        { name: "read_orders_status_idx", columns: ["status", "tenant_id"] },
      ]),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), { name: "cols", sequenceNumber: 10 });
    expect(sql).toContain('DROP INDEX IF EXISTS "read_orders_status_idx";');
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "read_orders_status_idx" ON "read_orders" ("status", "tenant_id");',
    );
  });

  test("emits DROP INDEX + CREATE UNIQUE INDEX when uniqueness changes on an existing index", () => {
    const prev = snapshotFromMetas([
      metaWithIndexes("read_orders", [{ name: "read_orders_ref_idx", columns: ["ref"] }]),
    ]);
    const next = snapshotFromMetas([
      metaWithIndexes("read_orders", [
        { name: "read_orders_ref_idx", columns: ["ref"], unique: true },
      ]),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "unique",
      sequenceNumber: 11,
    });
    expect(sql).toContain('DROP INDEX IF EXISTS "read_orders_ref_idx";');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "read_orders_ref_idx"');
  });

  test("needsManualWhere: keeps both DROP and CREATE commented out — never drops a live index with no executable replacement", () => {
    const prev = snapshotFromMetas([
      metaWithIndexes("read_widgets", [
        { name: "read_widgets_active_idx", columns: ["status"], whereSql: "status = 'active'" },
      ]),
    ]);
    const next = snapshotFromMetas([
      metaWithIndexes("read_widgets", [
        { name: "read_widgets_active_idx", columns: ["status"], needsManualWhere: true },
      ]),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "manual",
      sequenceNumber: 12,
    });
    expect(sql).toContain('-- (review) DROP INDEX IF EXISTS "read_widgets_active_idx";');
    expect(sql).not.toMatch(/^DROP INDEX IF EXISTS "read_widgets_active_idx";$/m);
    expect(sql).toContain('-- CREATE INDEX IF NOT EXISTS "read_widgets_active_idx"');
    expect(sql).not.toMatch(/^CREATE INDEX IF NOT EXISTS "read_widgets_active_idx"/m);
  });

  test("unchanged index (same name/columns/unique/whereSql) produces no diff at all", () => {
    const idx: IndexMeta = {
      name: "read_a_status_idx",
      columns: ["status"],
      whereSql: "status IS NOT NULL",
    };
    const prev = snapshotFromMetas([metaWithIndexes("read_a", [idx])]);
    const next = snapshotFromMetas([metaWithIndexes("read_a", [{ ...idx }])]);
    expect(diffSnapshots(prev, next).changedTables).toEqual([]);
  });

  test("whitespace-only re-rendering of an index whereSql is not a diff", () => {
    const base: IndexMeta = {
      name: "read_a_status_idx",
      columns: ["status"],
      whereSql: '"a" IS NOT NULL AND "b" = false',
    };
    const prev = snapshotFromMetas([metaWithIndexes("read_a", [base])]);
    const next = snapshotFromMetas([
      metaWithIndexes("read_a", [{ ...base, whereSql: '"a" IS NOT NULL\n  AND "b" = false ' }]),
    ]);
    expect(diffSnapshots(prev, next).changedTables).toEqual([]);
  });

  test("new index with needsManualWhere is rendered commented-out, not silently as a bare CREATE INDEX (render-ddl consolidation)", () => {
    // migrate-generator.ts used to carry its own renderIndex() copy that
    // didn't check needsManualWhere — a new partial index with an
    // unrenderable WHERE was emitted as a plain, uncommented CREATE INDEX
    // with the predicate silently dropped. Now it shares render-ddl.ts's
    // renderIndex, which comments the statement out for manual review.
    const prev = snapshotFromMetas([meta("read_c", undefined, "unmanaged")]);
    const next = snapshotFromMetas([
      metaWithIndexes(
        "read_c",
        [{ name: "read_c_status_idx", columns: ["status"], needsManualWhere: true }],
        "unmanaged",
      ),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), {
      name: "newpartial",
      sequenceNumber: 13,
    });
    expect(sql).toContain('-- CREATE INDEX IF NOT EXISTS "read_c_status_idx"');
    expect(sql).not.toMatch(/^CREATE INDEX IF NOT EXISTS "read_c_status_idx"/m);
  });
});

describe("renderMigrationSql — managed recreate for changed unique indexes", () => {
  const nonUnique: IndexMeta = { name: "read_u_email_idx", columns: ["email"] };

  test("managed: existing index made unique → DROP+CREATE, no in-place CREATE UNIQUE INDEX", () => {
    const prev = snapshotFromMetas([metaWithIndexes("read_u", [nonUnique], "managed")]);
    const next = snapshotFromMetas([
      metaWithIndexes("read_u", [{ ...nonUnique, unique: true }], "managed"),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), { name: "uniq", sequenceNumber: 14 });
    expect(sql).toContain('DROP TABLE IF EXISTS "read_u";');
    expect(sql).toContain("changed UNIQUE index(es): read_u_email_idx");
  });

  test("managed: unique index with a widened WHERE → DROP+CREATE", () => {
    const base: IndexMeta = {
      name: "read_u_email_uniq",
      columns: ["email"],
      unique: true,
      whereSql: '"is_deleted" = false',
    };
    const prev = snapshotFromMetas([metaWithIndexes("read_u", [base], "managed")]);
    const next = snapshotFromMetas([
      metaWithIndexes("read_u", [{ ...base, whereSql: undefined }], "managed"),
    ]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), { name: "wide", sequenceNumber: 15 });
    expect(sql).toContain('DROP TABLE IF EXISTS "read_u";');
  });

  test("unmanaged: same change stays in place", () => {
    const prev = snapshotFromMetas([metaWithIndexes("read_u", [nonUnique])]);
    const next = snapshotFromMetas([metaWithIndexes("read_u", [{ ...nonUnique, unique: true }])]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), { name: "uniq", sequenceNumber: 16 });
    expect(sql).not.toContain("DROP TABLE");
  });
});

describe("assertValidMigrationName", () => {
  test("accepts alphanumeric hyphenated names", () => {
    expect(() => assertValidMigrationName("add-user-table")).not.toThrow();
  });

  test("rejects leading hyphen and oversized names", () => {
    expect(() => assertValidMigrationName("-foo")).toThrow(/Invalid migration name/);
    expect(() => assertValidMigrationName(`a${"x".repeat(64)}`)).toThrow(/Invalid migration name/);
  });
});

describe("generateMigration — duplicate tableName in metas", () => {
  const newIndex: IndexMeta = {
    name: "x_tenant_user_created_idx",
    columns: ["tenant_id", "user_id", "created_at"],
  };
  const legacyIndex: IndexMeta = { name: "x_user_id_idx", columns: ["user_id"] };
  const prevSnapshot = snapshotFromMetas([metaWithIndexes("in_app_messages", [])]);

  test("throws and names the table when two metas share a tableName", () => {
    expect(() =>
      generateMigration({
        metas: [
          metaWithIndexes("in_app_messages", [newIndex]),
          metaWithIndexes("in_app_messages", [legacyIndex]),
        ],
        prevSnapshot,
        name: "dup",
        sequenceNumber: 2,
      }),
    ).toThrow(/in_app_messages/);
  });

  test("a single meta emits CREATE INDEX for the new index", () => {
    const out = generateMigration({
      metas: [metaWithIndexes("in_app_messages", [newIndex])],
      prevSnapshot,
      name: "idx",
      sequenceNumber: 2,
    });
    expect(out.sqlContent).toContain('CREATE INDEX IF NOT EXISTS "x_tenant_user_created_idx"');
  });

  test("a new index on an existing table points to CREATE INDEX CONCURRENTLY, a new table does not", () => {
    const generate = (prev: typeof prevSnapshot | null) =>
      generateMigration({
        metas: [metaWithIndexes("in_app_messages", [newIndex])],
        prevSnapshot: prev,
        name: "idx",
        sequenceNumber: 2,
      }).sqlContent;
    expect(generate(prevSnapshot)).toContain("CREATE INDEX CONCURRENTLY");
    expect(generate(null)).not.toContain("CREATE INDEX CONCURRENTLY");
  });

  test("no CONCURRENTLY hint for an index on a column the same migration adds", () => {
    const before = metaWithIndexes("in_app_messages", []);
    const after = metaWithIndexes("in_app_messages", [newIndex]);
    const sql = generateMigration({
      metas: [
        {
          ...after,
          columns: [...after.columns, { name: "created_at", pgType: "text", notNull: false }],
        },
      ],
      prevSnapshot: snapshotFromMetas([before]),
      name: "idx",
      sequenceNumber: 2,
    }).sqlContent;
    expect(sql).toContain('ADD COLUMN "created_at"');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS "x_tenant_user_created_idx"');
    expect(sql).not.toContain("CONCURRENTLY");
  });

  test("a replaced index points to a new name, since building it under the old one is undone", () => {
    const sql = generateMigration({
      metas: [metaWithIndexes("in_app_messages", [{ ...newIndex, columns: ["user_id"] }])],
      prevSnapshot: snapshotFromMetas([metaWithIndexes("in_app_messages", [newIndex])]),
      name: "idx",
      sequenceNumber: 2,
    }).sqlContent;
    expect(sql).toContain('DROP INDEX IF EXISTS "x_tenant_user_created_idx";');
    expect(sql).toContain("give\n-- the index a new name");
  });

  test("assertUniqueTableNames reports every duplicated table at once", () => {
    expect(() =>
      assertUniqueTableNames([meta("a"), meta("a"), meta("b"), meta("b"), meta("b"), meta("c")]),
    ).toThrow(/"a" 2 times[\s\S]*"b" 3 times/);
    expect(() => assertUniqueTableNames([meta("a"), meta("b")])).not.toThrow();
  });
});

describe("loadSnapshotJson", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumiko-snapshot-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const writeSnapshot = (name: string, content: unknown): string => {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(content));
    return path;
  };
  const currentVersion = snapshotFromMetas([]).version;

  test("returns null for a missing file", () => {
    expect(loadSnapshotJson(join(dir, "missing.json"))).toBeNull();
  });

  test("accepts a snapshot without generatedAt", () => {
    const path = writeSnapshot("no-generated-at.json", { version: currentVersion, tables: [] });
    expect(loadSnapshotJson(path)).toEqual({ version: currentVersion, tables: [] });
  });

  test("rejects a snapshot whose tables are not a list", () => {
    const path = writeSnapshot("tables-object.json", { version: currentVersion, tables: {} });
    expect(() => loadSnapshotJson(path)).toThrow("is malformed: expected a tables list");
  });

  test("rejects a snapshot whose generatedAt is not a string", () => {
    const path = writeSnapshot("generated-at-number.json", {
      version: currentVersion,
      generatedAt: 5,
      tables: [],
    });
    expect(() => loadSnapshotJson(path)).toThrow("is malformed");
  });

  test.each([
    ["a missing version", { fingerprint: "abc" }],
    ["a string version", { version: "1", fingerprint: "abc" }],
    ["a missing fingerprint", { version: 1 }],
  ])("rejects a snapshot whose event schema entry has %s", (_label, entry) => {
    const path = writeSnapshot("bad-event-schema.json", {
      version: currentVersion,
      tables: [],
      eventSchemas: { "thing-happened": entry },
    });
    expect(() => loadSnapshotJson(path)).toThrow("is malformed");
  });

  test("reports a version mismatch before the shape check", () => {
    const path = writeSnapshot("old-version.json", { version: currentVersion + 1, tables: [] });
    expect(() => loadSnapshotJson(path)).toThrow(`expected ${currentVersion}`);
  });
});

describe("renderMigrationSql — dropped column on an in-place table", () => {
  test("a commented not-empty guard precedes the commented drop", () => {
    const prev = snapshotFromMetas([
      meta("store_a", { name: "o'legacy", pgType: "text", notNull: false }),
    ]);
    const next = snapshotFromMetas([meta("store_a")]);
    const sql = renderMigrationSql(diffSnapshots(prev, next), { name: "drop", sequenceNumber: 2 });
    const lines = sql.split("\n");
    const guardIndex = lines.findIndex((l) => l.startsWith("-- DO $$"));
    const dropIndex = lines.findIndex((l) => l.startsWith("-- DESTRUCTIVE: ALTER TABLE"));
    expect(guardIndex).toBeGreaterThan(-1);
    expect(dropIndex).toBe(guardIndex + 1);
    expect(lines[guardIndex]).toContain(
      `IF EXISTS (SELECT 1 FROM "store_a" WHERE "o'legacy" IS NOT NULL)`,
    );
    expect(lines[guardIndex]).toContain(`RAISE EXCEPTION 'store_a.o''legacy is not empty'`);
    expect(lines[guardIndex]).not.toContain("DESTRUCTIVE");
  });
});

describe("entity column rename guard", () => {
  function entityMeta(columnName: string, entityEventVersion?: number): EntityTableMeta {
    const base = meta("read_a", { name: columnName, pgType: "text", notNull: false }, "managed");
    return entityEventVersion === undefined ? base : { ...base, entityEventVersion };
  }

  function generate(prev: readonly EntityTableMeta[], next: readonly EntityTableMeta[]) {
    return generateMigration({
      metas: next,
      prevSnapshot: snapshotFromMetas(prev),
      name: "guard",
      sequenceNumber: 2,
    });
  }

  test("drop + add on an entity table without a raised eventVersion is reported", () => {
    const result = generate([entityMeta("old_name", 1)], [entityMeta("new_name", 1)]);
    expect(result.unversionedEntityRenames).toEqual([
      { tableName: "read_a", droppedColumns: ["old_name"], newColumns: ["new_name"] },
    ]);
  });

  test("a raised eventVersion allows the rename", () => {
    const result = generate([entityMeta("old_name", 1)], [entityMeta("new_name", 2)]);
    expect(result.unversionedEntityRenames).toEqual([]);
  });

  test("a snapshot written before entityEventVersion counts as version 1", () => {
    const unversioned = generate([entityMeta("old_name")], [entityMeta("new_name", 1)]);
    expect(unversioned.unversionedEntityRenames).toHaveLength(1);
    const raised = generate([entityMeta("old_name")], [entityMeta("new_name", 2)]);
    expect(raised.unversionedEntityRenames).toEqual([]);
  });

  test("a pure drop is allowed", () => {
    const prev: EntityTableMeta = {
      ...meta("read_a", { name: "old_name", pgType: "text", notNull: false }, "managed"),
      entityEventVersion: 1,
    };
    const next: EntityTableMeta = {
      ...meta("read_a", undefined, "managed"),
      entityEventVersion: 1,
    };
    expect(generate([prev], [next]).unversionedEntityRenames).toEqual([]);
  });

  test("dropping the soft-delete columns of an entity table is reported", () => {
    const withSoftDelete: EntityTableMeta = {
      ...meta("read_a", { name: "is_deleted", pgType: "boolean", notNull: true }, "managed"),
      entityEventVersion: 1,
    };
    const without: EntityTableMeta = {
      ...meta("read_a", undefined, "managed"),
      entityEventVersion: 1,
    };
    expect(generate([withSoftDelete], [without]).removedSoftDeletes).toEqual(["read_a"]);
    expect(generate([without], [without]).removedSoftDeletes).toEqual([]);
  });

  test("projection tables without entityEventVersion are not checked", () => {
    const result = generate([entityMeta("old_name")], [entityMeta("new_name")]);
    expect(result.unversionedEntityRenames).toEqual([]);
  });

  test("a raised eventVersion alone is no schema change", () => {
    const result = generate([entityMeta("same", 1)], [entityMeta("same", 2)]);
    expect(result.diff.changedTables).toEqual([]);
    expect(result.unversionedEntityRenames).toEqual([]);
  });
});
