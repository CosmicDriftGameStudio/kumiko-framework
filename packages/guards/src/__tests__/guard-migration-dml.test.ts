import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Project } from "ts-morph";
import { createGuard, findMigrationDml } from "../guard-migration-dml";
import { fixtureRoot } from "./parent-workspace-fixture";

const MIGRATION = "kumiko/migrations/0042_fix.sql";

describe("findMigrationDml", () => {
  test("flags INSERT, UPDATE, DELETE and TRUNCATE on read_* and kumiko_* tables", () => {
    const sql = [
      "INSERT INTO read_orders (id) VALUES (1);",
      'UPDATE "public"."read_items" SET a = 1;',
      "delete from only kumiko_pending_rebuilds;",
      "TRUNCATE TABLE audit_log, read_orders;",
      "WITH gone AS (DELETE FROM read_orders RETURNING id) SELECT count(*) FROM gone;",
      "MERGE INTO read_orders AS t USING src ON t.id = src.id WHEN MATCHED THEN DELETE;",
    ].join("\n");
    expect(findMigrationDml(sql, MIGRATION).map((f) => f.line)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test("flags COPY ... FROM into a projection table, also with a column list over several lines", () => {
    const sql = [
      "COPY read_orders FROM stdin;",
      'COPY "public"."read_items" (id, a)',
      "  FROM '/tmp/items.csv' WITH (FORMAT csv);",
    ].join("\n");
    expect(findMigrationDml(sql, MIGRATION).map((f) => f.line)).toEqual([1, 2]);
    expect(findMigrationDml("COPY read_orders TO stdout;", MIGRATION)).toEqual([]);
  });

  test("ignores reads, other tables, store tables and files outside migrations/", () => {
    const sql = [
      "SELECT * FROM read_orders FOR UPDATE;",
      "UPDATE store_orders SET a = 1;",
      "DELETE FROM kumiko_events;",
      'UPDATE "_kumiko_migrations" SET a = 1;',
    ].join("\n");
    expect(findMigrationDml(sql, MIGRATION)).toEqual([]);
    expect(findMigrationDml("UPDATE read_orders SET a = 1;", "kumiko/0001.sql")).toEqual([]);
  });

  test("a marker with a reason above or on the line skips exactly one statement", () => {
    const sql = [
      "-- kumiko-lint-ignore migration-dml backfill of the new column",
      "UPDATE read_orders SET total = 0;",
      "UPDATE read_orders SET total = 1;",
      "UPDATE read_items SET a = 1; -- kumiko-lint-ignore migration-dml one-off repair",
    ].join("\n");
    expect(findMigrationDml(sql, MIGRATION).map((f) => f.line)).toEqual([3]);
  });

  test("a marker without a reason or for another slug does not skip", () => {
    const sql = [
      "-- kumiko-lint-ignore migration-dml",
      "UPDATE read_orders SET total = 0;",
      "-- kumiko-lint-ignore raw-sql some reason",
      "UPDATE read_orders SET total = 1;",
    ].join("\n");
    expect(findMigrationDml(sql, MIGRATION).map((f) => f.line)).toEqual([2, 4]);
  });
});

describe("Migration-DML Guard baseline", () => {
  const OLD = "UPDATE read_orders SET total = 0;\n";

  function inRepo(
    files: Record<string, string>,
    baseline: Record<string, number> | undefined,
    body: (run: () => string[]) => void,
  ) {
    const dir = mkdtempSync(join(tmpdir(), "migration-dml-"));
    try {
      for (const [rel, text] of Object.entries(files)) {
        mkdirSync(join(dir, rel, ".."), { recursive: true });
        writeFileSync(join(dir, rel), text);
      }
      const baselineFile = join(dir, "baseline.json");
      if (baseline !== undefined) {
        writeFileSync(baselineFile, JSON.stringify({ format: 1, perFile: baseline }));
      }
      const root = fixtureRoot("app-fixture", dir, {
        kind: "app",
        sourceRoots: ["src"],
        testGlobs: [],
      });
      const sf = new Project({ useInMemoryFileSystem: true }).createSourceFile("/x/a.ts", "");
      body(() =>
        createGuard({ baselineFile })
          .run([sf], [root])
          .violations.map((v) => v.message),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("no baseline file and no hits is green", () => {
    inRepo({ "migrations/0001.sql": "SELECT 1;\n" }, undefined, (run) => {
      expect(run()).toEqual([]);
    });
  });

  test("no baseline file with hits asks to freeze", () => {
    inRepo({ "migrations/0001.sql": OLD }, undefined, (run) => {
      expect(run().join("\n")).toContain("--write-baseline");
    });
  });

  test("frozen old migrations are green", () => {
    inRepo({ "migrations/0001.sql": OLD }, { "migrations/0001.sql": 1 }, (run) => {
      expect(run()).toEqual([]);
    });
  });

  test("a new migration with DML fails, a marked one does not count", () => {
    const files = { "migrations/0001.sql": OLD, "migrations/0002.sql": OLD };
    inRepo(files, { "migrations/0001.sql": 1 }, (run) => {
      expect(run().join("\n")).toContain("over baseline");
    });
    const marked = `-- kumiko-lint-ignore migration-dml backfill, rebuild takes hours\n${OLD}`;
    inRepo({ ...files, "migrations/0002.sql": marked }, { "migrations/0001.sql": 1 }, (run) => {
      expect(run()).toEqual([]);
    });
  });

  test("one more statement in a frozen file fails", () => {
    inRepo({ "migrations/0001.sql": OLD + OLD }, { "migrations/0001.sql": 1 }, (run) => {
      expect(run().join("\n")).toContain("over baseline");
    });
  });
});
