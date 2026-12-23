import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEntity, createImagesField, createTextField } from "../../engine/index.ts";
import { deriveEntityTableMeta, type EntityTableMeta } from "../entity-table-meta.ts";
import { diffSnapshots, renderMigrationSql, snapshotFromMetas } from "../migrate-generator.ts";
import { readRebuildMarker, rebuildTablesFromDiff, writeRebuildMarker } from "../rebuild-marker.ts";

function meta(
  tableName: string,
  extraColumn?: EntityTableMeta["columns"][number],
  indexes: EntityTableMeta["indexes"] = [],
  source: EntityTableMeta["source"] = "managed",
): EntityTableMeta {
  return {
    tableName,
    source,
    indexes,
    columns: [
      { name: "id", pgType: "uuid", notNull: true, primaryKey: true },
      ...(extraColumn ? [extraColumn] : []),
    ],
  };
}

function withDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "rebuild-marker-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Column = EntityTableMeta["columns"][number];

const title = (notNull: boolean): Column => ({ name: "title", pgType: "text", notNull });
const titleDefault = (defaultSql: string): Column => ({ ...title(true), defaultSql });
const jsonbDefault = (defaultSql: string): Column => ({
  name: "candidates",
  pgType: "jsonb",
  notNull: true,
  defaultSql,
});

describe("rebuildTablesFromDiff", () => {
  test.each<[string, EntityTableMeta[], EntityTableMeta[], string[]]>([
    [
      // read_a only gains a nullable column (in-place ALTER), read_b is new, read_c is dropped.
      "managed: new table rebuilt, additive-only change NOT rebuilt, dropped excluded",
      [meta("read_a"), meta("read_c")],
      [meta("read_a", title(false)), meta("read_b")],
      ["read_b"],
    ],
    [
      // The blind index needs a plaintext HMAC, SQL can't backfill it.
      "managed new _bidx column → rebuild",
      [meta("read_a")],
      [meta("read_a", { name: "invited_by_bidx", pgType: "text", notNull: false })],
      ["read_a"],
    ],
    ["no schema change → empty", [meta("read_a")], [meta("read_a")], []],
    [
      "managed non-unique index-only change → no rebuild (ALTER alone reaches the desired state)",
      [meta("read_a")],
      [meta("read_a", undefined, [{ name: "read_a_id_idx", columns: ["id"] }])],
      [],
    ],
    [
      "managed new NULLABLE column → NO rebuild (a rebuild would wipe the column)",
      [meta("read_a")],
      [meta("read_a", title(false))],
      [],
    ],
    [
      "managed new NOT-NULL column without a default → rebuild (cannot be done in-place)",
      [meta("read_a")],
      [meta("read_a", title(true))],
      ["read_a"],
    ],
    [
      "managed dropped column → rebuild (table is DROP+CREATE'd, refill)",
      [meta("read_a", { name: "old", pgType: "text", notNull: false })],
      [meta("read_a")],
      ["read_a"],
    ],
    [
      "managed SET NOT NULL → rebuild (recreate)",
      [meta("read_a", title(false))],
      [meta("read_a", title(true))],
      ["read_a"],
    ],
    [
      "managed jsonb default {} → [] rebuilds, so old rows get the new empty value",
      [meta("read_a", jsonbDefault("'{}'::jsonb"))],
      [meta("read_a", jsonbDefault("'[]'::jsonb"))],
      ["read_a"],
    ],
    [
      "a default change on a non-jsonb managed column stays in-place",
      [meta("read_a", titleDefault("'a'"))],
      [meta("read_a", titleDefault("'b'"))],
      [],
    ],
    [
      "managed new UNIQUE index → rebuild (recreate, could fail on duplicates)",
      [meta("read_a")],
      [meta("read_a", undefined, [{ name: "read_a_id_uq", columns: ["id"], unique: true }])],
      ["read_a"],
    ],
    [
      "unmanaged tables are never rebuilt (real data, not a projection)",
      [meta("u_a", undefined, [], "unmanaged")],
      [meta("u_a", title(true), [], "unmanaged"), meta("u_new", undefined, [], "unmanaged")],
      [],
    ],
  ])("%s", (_name, prev, next, rebuilt) => {
    const diff = diffSnapshots(snapshotFromMetas(prev), snapshotFromMetas(next));
    expect(rebuildTablesFromDiff(diff)).toEqual(rebuilt);
  });
});

describe("write/read marker", () => {
  test("roundtrip: write tables → read them back via migration-id", () => {
    withDir((dir) => {
      writeRebuildMarker(dir, "0002_add_locale.sql", ["read_users", "read_text_blocks"]);
      expect(existsSync(join(dir, "0002_add_locale.rebuild.json"))).toBe(true);
      expect(readRebuildMarker(dir, "0002_add_locale")).toEqual(["read_users", "read_text_blocks"]);
    });
  });

  test("empty table list → no marker file written, read returns []", () => {
    withDir((dir) => {
      writeRebuildMarker(dir, "0003_noop.sql", []);
      expect(existsSync(join(dir, "0003_noop.rebuild.json"))).toBe(false);
      expect(readRebuildMarker(dir, "0003_noop")).toEqual([]);
    });
  });

  test("missing marker → []", () => {
    withDir((dir) => {
      expect(readRebuildMarker(dir, "9999_absent")).toEqual([]);
    });
  });

  test.each([
    ["corrupt marker file", "0004_broken", "{ not json"],
    [
      "version-mismatch marker (v2 read as v1)",
      "0005_future",
      JSON.stringify({ version: 2, tables: ["read_x"] }),
    ],
    ["missing version field", "0006_noversion", JSON.stringify({ tables: ["x"] })],
  ])("%s throws", (_name, migrationId, content) => {
    withDir((dir) => {
      writeFileSync(join(dir, `${migrationId}.rebuild.json`), content);
      expect(() => readRebuildMarker(dir, migrationId)).toThrow(/unusable/);
    });
  });
});

describe("plural file field added to an existing managed entity", () => {
  const textField = createTextField({ personal: false, reason: "test_fixture" });
  const before = createEntity({ name: "albums", table: "albums", fields: { title: textField } });
  const after = createEntity({
    name: "albums",
    table: "albums",
    fields: { title: textField, photos: createImagesField() },
  });

  test("is an in-place ADD COLUMN with a '[]' default and no rebuild marker", () => {
    const diff = diffSnapshots(
      snapshotFromMetas([deriveEntityTableMeta(before)]),
      snapshotFromMetas([deriveEntityTableMeta(after)]),
    );

    expect(rebuildTablesFromDiff(diff)).toEqual([]);
    const sql = renderMigrationSql(diff, { name: "add_photos", sequenceNumber: 1 });
    expect(sql).toContain(
      `ALTER TABLE "albums" ADD COLUMN "photos" jsonb DEFAULT '[]'::jsonb NOT NULL;`,
    );
    expect(sql).not.toContain("DROP TABLE");
  });
});
