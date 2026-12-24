// How a database gets its tables: `kumiko schema apply` on deploy, a plain reboot in development.
// An empty database needs the infrastructure tables (event store, pipeline state) before the
// first app migration; otherwise it fails with `relation "kumiko_events" does not exist`.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  asRawClient,
  buildEntityTable,
  createDbConnection,
  createEventStoreExecutor,
  createTenantDb,
  type DbConnection,
  integer,
  table as pgTable,
  selectMany,
  tableExists,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineApply,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { dropDatabaseIfExists } from "@cosmicdrift/kumiko-framework/internal/stack-support";
import { createLogger, setProcessLogger } from "@cosmicdrift/kumiko-framework/logging";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { testDatabaseUrl, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  pushEntityProjectionTables,
  setupTestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { runSchemaApply } from "../schema-apply.ts";
import { devServers } from "./dev-server-stage.ts";

const databaseUrl = (name: string) => testDatabaseUrl().replace(/\/[^/]+$/, `/${name}`);
const field = { personal: false, reason: "test_fixture", required: true } as const;

async function tablesIn(db: DbConnection, ...names: readonly string[]): Promise<string[]> {
  const found = await Promise.all(names.map((name) => tableExists(db, `public.${name}`)));
  return names.filter((_name, index) => found[index]);
}

describe("runSchemaApply", () => {
  const { folder, stopLater } = devServers(afterAll);
  const INFRASTRUCTURE = ["kumiko_events", "kumiko_event_consumers", "kumiko_projections"];
  let db: DbConnection;
  let url: string;
  let appCwd: string;

  beforeAll(async () => {
    const testDb = await createTestDb();
    stopLater({ stop: () => testDb.cleanup() });
    url = databaseUrl(testDb.dbName);
    const connection = createDbConnection({ url });
    stopLater({ stop: () => connection.close() });
    db = connection.db;
    // createTestDb brings the infrastructure tables; a new production database has none.
    for (const name of [...INFRASTRUCTURE, "_kumiko_migrations"]) {
      await asRawClient(db).unsafe(`DROP TABLE IF EXISTS "${name}" CASCADE`);
    }
    appCwd = folder({
      "kumiko/migrations/0001_init.sql": `CREATE TABLE "read_thing" ("id" text PRIMARY KEY);`,
    });
  });

  /** A migration that also asks for a rebuild of these tables. */
  function addMigration(name: string, sql: string, tables: readonly string[]): void {
    const path = join(appCwd, "kumiko", "migrations", name);
    writeFileSync(`${path}.sql`, sql);
    writeFileSync(`${path}.rebuild.json`, JSON.stringify({ version: 1, tables }));
  }

  /** Exit code of `kumiko schema apply` and what it logs. */
  async function apply(features: readonly FeatureDefinition[] = []) {
    const lines: string[] = [];
    setProcessLogger(createLogger({ destination: { write: (line) => void lines.push(line) } }));
    try {
      const exitCode = await withEnv({ DATABASE_URL: url }, () =>
        runSchemaApply({ features, includeBundled: false, appCwd }),
      );
      return { exitCode, log: lines.join("\n") };
    } finally {
      setProcessLogger(null);
    }
  }

  test("an empty database gets infrastructure and app tables, a second run changes nothing", async () => {
    const all = [...INFRASTRUCTURE, "read_thing"];
    expect(await tablesIn(db, ...all)).toEqual([]);
    expect(await apply()).toMatchObject({ exitCode: 0 });
    expect(await tablesIn(db, ...all)).toEqual(all);

    expect(await apply()).toMatchObject({ exitCode: 0 });
    expect(await tablesIn(db, ...all)).toEqual(all);
  });

  test("a rebuild of a table no feature registers is only reported", async () => {
    addMigration("0002_more", `CREATE TABLE "read_more" ("id" text PRIMARY KEY);`, ["read_more"]);
    const { exitCode, log } = await apply();
    expect(exitCode).toBe(0);
    expect(log).toMatch(/^\{"level":50,.*read_more/m); // 50 is "error"
    expect(await tablesIn(db, "read_more")).toEqual(["read_more"]);
  });

  test("a failed rebuild exits with 1 and is retried without a new migration", async () => {
    // The rebuild that the test above left in the queue is not part of this case.
    await asRawClient(db).unsafe(`DROP TABLE IF EXISTS kumiko_pending_rebuilds`);
    const itemEntity = createEntity({
      name: "apply-fail-item",
      table: "read_apply_fail_items",
      fields: { groupId: createTextField(field) },
    });
    const countsTable = pgTable("read_apply_fail_counts", {
      groupId: uuid("group_id").primaryKey(),
      tenantId: uuid("tenant_id").notNull(),
      itemCount: integer("item_count").notNull().default(0),
    });
    let rebuildFails = true;
    const feature = defineFeature("applyfailtest", (r) => {
      r.entity(itemEntity);
      r.projection({
        name: "apply-fail-counts",
        source: "apply-fail-item",
        table: countsTable,
        apply: {
          "apply-fail-item.created": defineApply<{ groupId: string }>(async (event, tx) => {
            if (rebuildFails) throw new Error("simulated rebuild failure (test)");
            await asRawClient(tx).unsafe(
              `INSERT INTO "read_apply_fail_counts" (group_id, tenant_id, item_count)
               VALUES ($1::uuid, $2::uuid, 1) ON CONFLICT (group_id)
               DO UPDATE SET item_count = read_apply_fail_counts.item_count + 1`,
              [event.payload.groupId, event.tenantId],
            );
          }),
        },
      });
    });
    await unsafeCreateEntityTable(db, itemEntity, "apply-fail-item");
    await unsafePushTables(db, { readApplyFailCounts: countsTable });
    const groupId = "00000000-0000-4000-8000-0000000000b1";
    await createEventStoreExecutor(buildEntityTable(itemEntity), itemEntity, {
      entityName: "apply-fail-item",
    }).create(
      { groupId },
      TestUsers.admin,
      createTenantDb({ db, tenantId: TestUsers.admin.tenantId }),
    );
    const counted = async () =>
      (await selectMany(db, countsTable, { groupId })).map((row) => row["itemCount"]);

    // The migration counts as applied from here on: only the exit code and the queue keep the
    // failed rebuild from getting lost.
    addMigration("0003_touch_fail_counts", "SELECT 1;\n", ["read_apply_fail_counts"]);
    expect(await apply([feature])).toMatchObject({ exitCode: 1 });
    expect(await counted()).toStrictEqual([]);

    rebuildFails = false;
    expect(await apply([feature])).toMatchObject({ exitCode: 0 });
    expect(await counted()).toEqual([1]);
  });
});

// `bun dev` with KUMIKO_DEV_DB_NAME: after an edit the process reboots on the same database. A new
// entity must get its table without `kumiko schema apply`, an existing one must not be created twice.
describe("a reboot on a persistent dev database", () => {
  const entityFeature = (name: string) =>
    defineFeature(`reboot-${name}`, (r) => {
      r.entity(
        createEntity({ name, table: `reboot_${name}`, fields: { title: createTextField(field) } }),
      );
    });
  const before = [entityFeature("thing")];
  const after = [...before, entityFeature("note")];

  test("creates only the tables of added entities", async () => {
    const dbName = `kumiko_reboot_${generateId().slice(-8)}`;
    try {
      const boots: [FeatureDefinition[], string[]][] = [
        [before, ["reboot_thing"]],
        [after, ["reboot_thing", "reboot_note"]],
        [after, ["reboot_thing", "reboot_note"]],
      ];
      for (const [features, expectedTables] of boots) {
        const stack = await setupTestStack({ features, dbName, persistentDb: true });
        try {
          await pushEntityProjectionTables(stack, stack.registry);
          expect(await tablesIn(stack.db, "reboot_thing", "reboot_note")).toEqual(expectedTables);
        } finally {
          await stack.cleanup();
        }
      }
    } finally {
      const admin = createDbConnection({ url: databaseUrl("postgres"), maxConnections: 1 });
      await dropDatabaseIfExists(admin.db, dbName).finally(() => admin.close());
    }
  });
});
