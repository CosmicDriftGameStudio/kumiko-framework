// Generated migrations on tables that already hold rows, and what the runner does when another
// session is in the way.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import type { ColumnMeta, EntityTableMeta } from "../entity-table-meta.ts";
import { diffSnapshots, renderMigrationSql, snapshotFromMetas } from "../migrate-generator.ts";
import {
  fetchAppliedMigrations,
  MIGRATION_ADVISORY_LOCK_KEY,
  MigrationLockTimeoutError,
  runMigrations,
  runMigrationsFromDir,
} from "../migrate-runner.ts";
import { asRawClient } from "../query.ts";
import { dbStage, openTransaction } from "./db-stage.ts";

const stage = dbStage({ applicationRole: false });
const run = (sql: string, params?: readonly unknown[]) =>
  asRawClient(stage.unscopedDb).unsafe<Record<string, unknown>>(sql, params);

const columnsOf = async (tableName: string) => {
  const columns = await run(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = $1 ORDER BY ordinal_position`,
    [tableName],
  );
  return columns.map((column) => column["column_name"]);
};

const ID: ColumnMeta = { name: "id", pgType: "text", notNull: true, primaryKey: true };

function tableOf(
  tableName: string,
  source: "managed" | "unmanaged",
  ...columns: ColumnMeta[]
): EntityTableMeta {
  return { tableName, source, indexes: [], columns: [ID, ...columns] };
}

const migrationBetween = (before: EntityTableMeta, after: EntityTableMeta) =>
  renderMigrationSql(diffSnapshots(snapshotFromMetas([before]), snapshotFromMetas([after])), {
    name: "change",
    sequenceNumber: 1,
  });

describe("migrations from a folder", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "migrate-runner-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // Adding a NOT NULL column in place dies on existing rows. A managed table is recreated instead
  // and refilled from its events (pending-rebuilds.integration.test.ts).
  test("a managed table with rows is recreated once for a new required column", async () => {
    const name: ColumnMeta = { name: "name", pgType: "text", notNull: true };
    const envelope: ColumnMeta = { name: "envelope", pgType: "jsonb", notNull: true };
    const before = tableOf("read_proof", "managed", name);
    await run(`CREATE TABLE read_proof (id text PRIMARY KEY, name text NOT NULL)`);
    await seedRows(stage.db, before, [
      { id: "1", name: "a" },
      { id: "2", name: "b" },
    ]);
    const after = tableOf("read_proof", "managed", name, envelope);
    const sql = migrationBetween(before, after);
    expect(sql).toContain('DROP TABLE IF EXISTS "read_proof";');
    expect(sql).not.toContain("ADD COLUMN");
    writeFileSync(join(dir, "0001_add_envelope.sql"), sql);

    expect(await runMigrationsFromDir(stage.unscopedDb, dir)).toMatchObject({
      applied: ["0001_add_envelope"],
      skipped: [],
    });
    expect(await columnsOf("read_proof")).toEqual(["id", "name", "envelope"]);
    expect(await run(`SELECT * FROM read_proof`)).toEqual([]);

    // pg_locks spans the cluster; a bigint key is split into classid (high) and objid (low).
    const heldLocks = await run(
      `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND classid = 0 AND objid = $1
         AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      [MIGRATION_ADVISORY_LOCK_KEY],
    );
    expect(heldLocks).toEqual([]);

    await seedRows(stage.db, after, [{ id: "3", name: "c", envelope: {} }]);
    expect(await runMigrationsFromDir(stage.unscopedDb, dir)).toMatchObject({
      applied: [],
      skipped: ["0001_add_envelope"],
    });
    expect(await run(`SELECT id FROM read_proof`)).toEqual([{ id: "3" }]);
  });
});

// The generator writes the drop of a column commented out, with a guard in front.
describe("uncommenting a dropped column", () => {
  const legacy: ColumnMeta = { name: "legacy", pgType: "text", notNull: false };
  const statements = migrationBetween(
    tableOf("guarded", "unmanaged", legacy),
    tableOf("guarded", "unmanaged"),
  )
    .split("\n")
    .filter((line) => line.startsWith("-- DO $$") || line.startsWith("-- DESTRUCTIVE: ALTER"))
    .map((line) => line.replace(/^-- (DESTRUCTIVE: )?/, "").replace(/;\s+-- .*$/, ";"));
  const [guard = "", drop = ""] = statements;

  beforeEach(async () => {
    await run(`DROP TABLE IF EXISTS guarded`);
    await run(`CREATE TABLE guarded (id text PRIMARY KEY, legacy text)`);
  });

  test("aborts in the guard while the column has values", async () => {
    await run(`INSERT INTO guarded (id, legacy) VALUES ('a', 'still here')`);

    expect(statements).toHaveLength(2);
    expect(drop).toContain("DROP COLUMN");
    await expect(run(guard)).rejects.toThrow("guarded.legacy is not empty");
    expect(await run(`SELECT * FROM guarded`)).toEqual([{ id: "a", legacy: "still here" }]);
  });

  test("drops an empty column and keeps the rows", async () => {
    await run(`INSERT INTO guarded (id) VALUES ('a')`);

    await run(guard);
    await run(drop);

    expect(await run(`SELECT * FROM guarded`)).toEqual([{ id: "a" }]);
  });
});

describe("waiting for a table lock", () => {
  const isApplied = async (id: string) =>
    (await fetchAppliedMigrations(stage.unscopedDb)).some((migration) => migration.id === id);

  test("ends with an error that names the migration, which then runs on the next try", async () => {
    await run(`CREATE TABLE busy (id text PRIMARY KEY)`);
    const id = "0001_alter_locked";
    const statements = [`ALTER TABLE busy ADD COLUMN label text`];
    const migrate = () =>
      runMigrations(stage.unscopedDb, [{ id, checksum: "lock-0001", statements }], {
        lockTimeoutMs: 300,
      });
    const reader = await openTransaction(stage.unscopedDb, (tx) =>
      asRawClient(tx).unsafe(`LOCK TABLE busy IN ACCESS EXCLUSIVE MODE`),
    );
    try {
      const error = await migrate().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(MigrationLockTimeoutError);
      expect(error).toMatchObject({ migrationId: id, message: expect.stringContaining(id) });
    } finally {
      await reader.release();
    }
    expect(await isApplied(id)).toBe(false);
    expect(await columnsOf("busy")).toEqual(["id"]);

    expect(await migrate()).toMatchObject({ applied: [id] });
    expect(await isApplied(id)).toBe(true);
    expect(await columnsOf("busy")).toEqual(["id", "label"]);
  });

  // In Postgres a timeout of 0 means to wait forever.
  test.each([0, 0.5, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "a limit of %p is refused before any migration runs",
    async (lockTimeoutMs) => {
      const statements = [`CREATE TABLE never_created (id text)`];
      const migration = { id: "0002_never_applied", checksum: "lock-0002", statements };

      const error = await runMigrations(stage.unscopedDb, [migration], { lockTimeoutMs }).catch(
        (reason: unknown) => reason,
      );

      expect(error).toBeInstanceOf(RangeError);
      expect(error).toMatchObject({ message: expect.stringContaining(`got ${lockTimeoutMs}`) });
      expect(await isApplied(migration.id)).toBe(false);
      expect(await columnsOf("never_created")).toStrictEqual([]);
    },
  );
});
