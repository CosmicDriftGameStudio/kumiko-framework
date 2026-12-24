// Boot gate detectKumikoDrift / assertKumikoSchemaCurrent. In production it blocks container
// starts: every false positive blocks boot, every false negative lets schema drift through.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as z from "zod";
import { type BunTestDb, createTestDb } from "../../db/__tests__/query/bun-test-db.ts";
import { deriveEntityTableMeta } from "../../db/entity-table-meta.ts";
import { generateMigration, writeSnapshotJson } from "../../db/migrate-generator.ts";
import {
  baselineMigrations,
  loadMigrationsFromDir,
  runMigrationsFromDir,
} from "../../db/migrate-runner.ts";
import { asRawClient } from "../../db/query.ts";
import { tableExists } from "../../db/schema-inspection.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import { createEntity, createTextField } from "../../engine/index.ts";
import type { FeatureDefinition } from "../../engine/types/index.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { assertKumikoSchemaCurrent, detectKumikoDrift, SchemaDriftError } from "../kumiko-drift.ts";

const CREATE_WIDGET = `CREATE TABLE "kdrift_widget" ("id" text PRIMARY KEY);`;

let testDb: BunTestDb;
let dir: string;

const sql = (statement: string) => asRawClient(testDb.db).unsafe(statement);

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
});
afterAll(() => testDb.cleanup());

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "kumiko-mig-"));
  await sql(
    `DROP TABLE IF EXISTS "_kumiko_migrations", "kdrift_widget", "kdrift_gen", "kdriftMixed"`,
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A checked-in migration `0001_init` and the snapshot of the tables it is meant to create. */
function writeInit(migrationSql: string, ...snapshotTables: object[]): void {
  writeFileSync(join(dir, "0001_init.sql"), migrationSql);
  writeFileSync(
    join(dir, ".snapshot.json"),
    JSON.stringify({ version: 1, tables: snapshotTables }),
  );
}

const tableOf = (tableName: string) => ({ tableName, columns: [] });
const WIDGET = tableOf("kdrift_widget");

const applyMigrations = () => runMigrationsFromDir(testDb.db, dir);

async function expectGateOpen(features?: readonly FeatureDefinition[]): Promise<void> {
  expect(await detectKumikoDrift(testDb.db, dir, features)).toEqual({
    ok: true,
    migrationsDirMissing: false,
    pending: [],
    checksumMismatches: [],
    missingTables: [],
    missingColumns: [],
    tablesMissingFromSnapshot: [],
  });
  await assertKumikoSchemaCurrent(testDb.db, dir, features);
}

/** The report names exactly `drift` and the boot gate refuses; returns the error text. */
async function expectGateClosed(
  drift: object,
  features?: readonly FeatureDefinition[],
): Promise<string> {
  expect(await detectKumikoDrift(testDb.db, dir, features)).toEqual({
    ok: false,
    migrationsDirMissing: false,
    pending: [],
    checksumMismatches: [],
    missingTables: [],
    missingColumns: [],
    tablesMissingFromSnapshot: [],
    ...drift,
  });
  const error = await assertKumikoSchemaCurrent(testDb.db, dir, features).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(SchemaDriftError);
  return String(error);
}

describe("migrations against the database", () => {
  test("applied + table exists → ok", async () => {
    writeInit(CREATE_WIDGET, WIDGET);
    await applyMigrations();

    await expectGateOpen();
  });

  test("checked-in migration not applied → pending drift", async () => {
    writeInit(CREATE_WIDGET, WIDGET);

    await expectGateClosed({ pending: ["0001_init"], missingTables: ["kdrift_widget"] });
  });

  test("applied migration edited afterwards → checksum mismatch", async () => {
    writeInit(CREATE_WIDGET, WIDGET);
    await applyMigrations();
    writeInit(`CREATE TABLE "kdrift_widget" ("id" text PRIMARY KEY, "x" int);`, WIDGET);

    await expectGateClosed({ checksumMismatches: [expect.objectContaining({ id: "0001_init" })] });
  });

  test("snapshot table missing in DB → missingTables", async () => {
    writeInit("SELECT 1;", WIDGET);
    await applyMigrations();

    await expectGateClosed({ missingTables: ["kdrift_widget"] });
  });

  // The table was migrated from a thinner snapshot; without this layer the first write would
  // answer with a 500 instead of the boot failing with a hint to regenerate.
  test("snapshot column missing in DB → missingColumns", async () => {
    await sql(`CREATE TABLE "kdrift_widget" ("id" uuid PRIMARY KEY, "key" text)`);
    writeInit("SELECT 1;", {
      tableName: "kdrift_widget",
      columns: [
        { name: "id", pgType: "uuid", notNull: true },
        { name: "key", pgType: "text", notNull: true },
        { name: "envelope", pgType: "jsonb", notNull: true },
        { name: "metadata", pgType: "jsonb", notNull: true },
      ],
      indexes: [],
      source: "managed",
    });
    await applyMigrations();

    await expectGateClosed({
      missingColumns: [{ table: "kdrift_widget", columns: ["envelope", "metadata"] }],
    });
  });

  test("missing migrations dir → drift (SchemaDriftError, not a raw ENOENT)", async () => {
    rmSync(dir, { recursive: true, force: true });

    expect(await expectGateClosed({ migrationsDirMissing: true })).toContain("migrations: false");
  });

  // to_regclass folds unquoted names to lowercase; without the quote_ident round trip every
  // mixed-case entity table would be reported as drift.
  test("mixed-case snapshot tableName resolves via quote_ident round-trip", async () => {
    writeInit(`CREATE TABLE "kdriftMixed" ("id" text PRIMARY KEY);`, tableOf("kdriftMixed"));
    await applyMigrations();

    expect(await tableExists(testDb.db, "kdriftMixed")).toBe(true);
    expect(await tableExists(testDb.db, "kdriftmixed")).toBe(false);
    await expectGateOpen();
  });
});

describe("adopting a database whose tables already exist", () => {
  test("baseline marks migrations applied without running SQL", async () => {
    await sql(CREATE_WIDGET);
    writeInit(CREATE_WIDGET, WIDGET);
    const baseline = () => baselineMigrations(testDb.db, loadMigrationsFromDir(dir));

    expect(await baseline()).toMatchObject({ marked: ["0001_init"] });
    await expectGateOpen();
    expect(await baseline()).toEqual({ marked: [], alreadyTracked: ["0001_init"] });
  });

  test("commented-out SQL: apply is a recorded no-op, gate ok", async () => {
    await sql(CREATE_WIDGET);
    writeInit(`-- ${CREATE_WIDGET}  -- commented for prod adoption`, WIDGET);

    expect((await applyMigrations()).applied).toEqual(["0001_init"]);
    await expectGateOpen();
  });
});

describe("generated migrations and the tables the app boots", () => {
  const bootedEntity = (table: string) =>
    createEntity({
      name: "kdriftBooted",
      table,
      fields: {
        name: createTextField({ personal: false, reason: "test_fixture", required: true }),
      },
    });
  const bootedFeature = (table: string) =>
    defineFeature("kdrift-booted", (r) => {
      r.entity(bootedEntity(table));
    });

  beforeEach(async () => {
    const { filename, sqlContent, snapshot } = generateMigration({
      metas: [deriveEntityTableMeta(bootedEntity("kdrift_gen"))],
      prevSnapshot: null,
      name: "init",
      sequenceNumber: 1,
    });
    writeFileSync(join(dir, filename), sqlContent);
    writeSnapshotJson(join(dir, ".snapshot.json"), snapshot);
    await applyMigrations();
  });

  test("generate from entity metas → apply → gate ok", () => expectGateOpen());

  test("snapshot covers every booted table → ok", () =>
    expectGateOpen([bootedFeature("kdrift_gen")]));

  test("a booted entity table absent from the snapshot → not ok, names the table", async () => {
    const booted = [bootedFeature("kdrift_gen"), bootedFeature("kdrift_widget")];

    expect(
      await expectGateClosed({ tablesMissingFromSnapshot: ["kdrift_widget"] }, booted),
    ).toContain("kdrift_widget");
  });

  test("a changed event fingerprint at the same version does not fail the boot gate", async () => {
    const snapshotPath = join(dir, ".snapshot.json");
    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
    snapshot.eventSchemas = { "kdrift-booted:event:thing": { version: 1, fingerprint: "stale" } };
    writeFileSync(snapshotPath, JSON.stringify(snapshot));
    const booted = defineFeature("kdrift-booted", (r) => {
      r.entity(bootedEntity("kdrift_gen"));
      r.defineEvent("thing", z.object({ id: z.string() }), { piiFields: "none" });
    });

    await expectGateOpen([booted]);
  });
});
