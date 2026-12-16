// The `jobs` feature registers the framework-owned single-run job
// `jobs:job:projection-rebuild`. Once jobs is composed,
// `enqueueProjectionRebuild` dispatches a tracked, retryable rebuild through BullMQ;
// the worker calls `rebuildProjection`. Without jobs, the helper falls back to an
// inline rebuild (covered in migrations/__tests__/pending-rebuilds.*).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  asRawClient,
  buildEntityTable,
  createDbConnection,
  createEventStoreExecutor,
  createSystemDbView,
  createTenantDb,
  type DbConnection,
  integer,
  table as pgTable,
  selectMany,
  type TenantDb,
  text,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  bridgeStub,
  createEntity,
  createRegistry,
  createTextField,
  defineApply,
  defineFeature,
  defineMspApply,
  type JobContext,
  type ProjectionDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb as createInternalTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createJobRunner, type JobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import {
  enqueueProjectionRebuild,
  PROJECTION_REBUILD_JOB,
} from "@cosmicdrift/kumiko-framework/migrations";
import {
  createEventConsumerStateTable,
  createProjectionStateTable,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { testDatabaseUrl, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  createTestRedis,
  type TestDb,
  type TestRedis,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createJobsFeature } from "../feature.ts";
import { projectionRebuildJob } from "../handlers/projection-rebuild.job.ts";
import { createJobRunLogger } from "../job-run-logger.ts";
import { jobRunLogsTable, jobRunsTable } from "../job-run-table.ts";

const itemEntity = createEntity({
  name: "rebuild-item",
  table: "read_rebuild_items",
  fields: {
    groupId: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    name: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});
const itemTable = buildEntityTable(itemEntity);
const executor = createEventStoreExecutor(itemTable, itemEntity, { entityName: "rebuild-item" });

const countsTable = pgTable("read_rebuild_counts", {
  groupId: uuid("group_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  itemCount: integer("item_count").notNull().default(0),
});

// This explicit projection is not populated live by the executor; it is materialized
// exclusively by the rebuild. Therefore, Count==2 after the job proves the replay,
// not a live write.
const countsProjection: ProjectionDefinition = {
  name: "rebuild-counts",
  source: "rebuild-item",
  table: countsTable,
  apply: {
    "rebuild-item.created": defineApply<{ groupId: string }>(async (event, tx) => {
      await asRawClient(tx).unsafe(
        `INSERT INTO "read_rebuild_counts" (group_id, tenant_id, item_count) VALUES ($1::uuid, $2::uuid, 1)
         ON CONFLICT (group_id) DO UPDATE SET item_count = read_rebuild_counts.item_count + 1`,
        [event.payload.groupId, event.tenantId],
      );
    }),
  },
};

const itemNamesTable = pgTable("read_rebuild_msp_names", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  name: text("name").notNull(),
});

const slowCountsTable = pgTable("read_rebuild_slow_counts", {
  groupId: uuid("group_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  itemCount: integer("item_count").notNull().default(0),
});
const slowNamesTable = pgTable("read_rebuild_slow_names", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  name: text("name").notNull(),
});

const APPLY_SLEEP_SECONDS = 0.4;
const SERVER_STATEMENT_TIMEOUT_MS = 150;

const PROJECTION = "rebuildtest:projection:rebuild-counts";
const SLOW_PROJECTION = "rebuildtest:projection:rebuild-slow-counts";
const SLOW_MSP_PROJECTION = "rebuildtest:projection:rebuild-slow-names";
const MSP_PROJECTION = "rebuildtest:projection:rebuild-item-names";
const GROUP = "00000000-0000-4000-8000-000000000001";

const appFeature = defineFeature("rebuildtest", (r) => {
  r.entity(itemEntity);
  r.projection(countsProjection);
  // Every apply is one statement longer than the pool's statement_timeout in the job test below.
  r.projection({
    name: "rebuild-slow-counts",
    source: "rebuild-item",
    table: slowCountsTable,
    apply: {
      "rebuild-item.created": defineApply<{ groupId: string }>(async (event, tx) => {
        await asRawClient(tx).unsafe(`SELECT pg_sleep(${APPLY_SLEEP_SECONDS})`);
        await asRawClient(tx).unsafe(
          `INSERT INTO "read_rebuild_slow_counts" (group_id, tenant_id, item_count) VALUES ($1::uuid, $2::uuid, 1)
           ON CONFLICT (group_id) DO UPDATE SET item_count = read_rebuild_slow_counts.item_count + 1`,
          [event.payload.groupId, event.tenantId],
        );
      }),
    },
  });
  r.multiStreamProjection({
    name: "rebuild-slow-names",
    table: slowNamesTable,
    apply: {
      "rebuild-item.created": defineMspApply<{ name: string }>(async (event, tx) => {
        await asRawClient(tx).unsafe(`SELECT pg_sleep(${APPLY_SLEEP_SECONDS})`);
        await asRawClient(tx).unsafe(
          `INSERT INTO "read_rebuild_slow_names" (id, tenant_id, name) VALUES ($1::uuid, $2::uuid, $3)
           ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
          [event.aggregateId, event.tenantId, event.payload.name],
        );
      }),
    },
  });
  r.multiStreamProjection({
    name: "rebuild-item-names",
    table: itemNamesTable,
    apply: {
      "rebuild-item.created": defineMspApply<{ name: string }>(async (event, tx) => {
        await asRawClient(tx).unsafe(
          `INSERT INTO "read_rebuild_msp_names" (id, tenant_id, name) VALUES ($1::uuid, $2::uuid, $3)
           ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
          [event.aggregateId, event.tenantId, event.payload.name],
        );
      }),
    },
  });
});

const admin = TestUsers.admin;
const registry = createRegistry([appFeature, createJobsFeature()]);

let testDb: TestDb;
let testRedis: TestRedis;
let db: DbConnection;
let tdb: TenantDb;
let jobRunner: JobRunner;

beforeAll(async () => {
  testDb = await createTestDb();
  testRedis = await createTestRedis();
  db = testDb.db;

  await unsafeCreateEntityTable(db, itemEntity, "rebuild-item");
  await createProjectionStateTable(db);
  await createEventConsumerStateTable(db);
  await unsafePushTables(db, {
    readRebuildCounts: countsTable,
    readRebuildMspNames: itemNamesTable,
    readRebuildSlowCounts: slowCountsTable,
    readRebuildSlowNames: slowNamesTable,
    jobRunsTable,
    jobRunLogsTable,
  });
  tdb = createTenantDb({ db, tenantId: admin.tenantId });

  const redisUrl = `redis://${testRedis.redis.options.host}:${testRedis.redis.options.port}/${testRedis.redis.options.db}`;
  const logger = createJobRunLogger({ db, registry });
  jobRunner = createJobRunner({
    registry,
    context: { db },
    redisUrl,
    consumerLane: "worker",
    queueNamePrefix: testRunQueueNamePrefix("kumiko-projrebuild-test"),
    ...logger,
  });
  await jobRunner.start();
});

afterAll(async () => {
  await jobRunner.stop();
  await testDb.cleanup();
  await testRedis.cleanup();
});

async function getCount(): Promise<number | undefined> {
  const [row] = await selectMany<{ itemCount: number }>(db, countsTable, { groupId: GROUP });
  return row?.itemCount;
}

describe("projection-rebuild job (jobs feature composed)", () => {
  test("jobs feature registers the framework rebuild job under its qualified name", () => {
    expect(registry.getJob(PROJECTION_REBUILD_JOB)).toBeDefined();
  });

  test("enqueueProjectionRebuild dispatches a tracked job that refills the projection", async () => {
    await executor.create({ groupId: GROUP, name: "a" }, admin, tdb);
    await executor.create({ groupId: GROUP, name: "b" }, admin, tdb);
    // The live executor does not populate the explicit projection; rebuild is the only way.
    expect(await getCount()).toBeUndefined();

    const outcome = await enqueueProjectionRebuild(PROJECTION, { db, registry, jobRunner });
    expect(outcome.mode).toBe("dispatched");
    if (outcome.mode === "dispatched") {
      expect(outcome.bullJobId).toBeTruthy();
    }

    // Poll until the worker drained the queue and the rebuild refilled.
    await waitFor(async () => (await getCount()) === 2, { delays: Array(30).fill(200) });
    expect(await getCount()).toBe(2);

    // getCount()==2 only proves rebuildProjection's own writes landed — the
    // run-completed event (job-run-logger's onJobComplete) is a separate
    // async append that starts only after the handler returns, so it can
    // still be in flight here. Poll status too instead of racing it.
    let runs: readonly { jobName: string; status: string }[] = [];
    await waitFor(
      async () => {
        runs = await selectMany<{ jobName: string; status: string }>(db, jobRunsTable, {
          jobName: PROJECTION_REBUILD_JOB,
        });
        return runs.some((r) => r.status === "completed");
      },
      { delays: Array(30).fill(200) },
    );
    expect(runs.length).toBeGreaterThanOrEqual(1);
    expect(runs.some((r) => r.status === "completed")).toBe(true);
  });

  test("enqueueProjectionRebuild refills a multi-stream projection through the job", async () => {
    await executor.create({ groupId: GROUP, name: "msp-a" }, admin, tdb);
    await asRawClient(db).unsafe('DELETE FROM "read_rebuild_msp_names"');
    expect(await selectMany(db, itemNamesTable)).toHaveLength(0);

    const outcome = await enqueueProjectionRebuild(MSP_PROJECTION, { db, registry, jobRunner });
    if (outcome.mode !== "dispatched") throw new Error(`expected dispatch, got ${outcome.mode}`);

    await waitFor(async () => (await selectMany(db, itemNamesTable)).length > 0, {
      delays: Array(30).fill(200),
    });
    const names = (await selectMany<{ name: string }>(db, itemNamesTable)).map((r) => r.name);
    expect(names).toContain("msp-a");

    let status: string | undefined;
    await waitFor(
      async () => {
        const [run] = await selectMany<{ status: string }>(db, jobRunsTable, {
          bullJobId: outcome.bullJobId,
        });
        status = run?.status;
        return status === "completed" || status === "failed";
      },
      { delays: Array(30).fill(200) },
    );
    expect(status).toBe("completed");
  });

  test("enqueueProjectionRebuild without a jobRunner rebuilds a multi-stream projection inline", async () => {
    await executor.create({ groupId: GROUP, name: "msp-inline" }, admin, tdb);
    await asRawClient(db).unsafe('DELETE FROM "read_rebuild_msp_names"');
    expect(await selectMany(db, itemNamesTable)).toHaveLength(0);

    const outcome = await enqueueProjectionRebuild(MSP_PROJECTION, { db, registry });
    if (outcome.mode !== "inline") throw new Error(`expected inline, got ${outcome.mode}`);

    expect(outcome.result.eventsProcessed).toBeGreaterThan(0);
    const names = (await selectMany<{ name: string }>(db, itemNamesTable)).map((r) => r.name);
    expect(names).toContain("msp-inline");
  });
});

const noopLogger: JobContext["obs"]["log"] = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return noopLogger;
  },
};

describe("projection-rebuild job under a server statement_timeout", () => {
  async function runJobOnCappedPool(projection: string): Promise<void> {
    const dbUrl = new URL(testDatabaseUrl());
    dbUrl.pathname = `/${testDb.dbName}`;
    const capped = createDbConnection({
      url: dbUrl.toString(),
      maxConnections: 2,
      statementTimeoutMs: SERVER_STATEMENT_TIMEOUT_MS,
    });
    try {
      const ctx: JobContext = {
        db: createTenantDb({ db: capped.db, tenantId: admin.tenantId }),
        registry,
        systemUser: admin,
        systemDb: createSystemDbView(
          createInternalTenantDb({
            db: capped.db,
            tenantId: admin.tenantId,
            mode: "system",
            reason: "test runs the global projection rebuild job on a pool with a server timeout",
            grants: {
              unsafeRaw: {
                reason: "test: job context mirrors systemScope() grant",
                grants: ["unsafeRaw"],
              },
              projectionRegistry: registry,
            },
          }),
        ),
        triggeredBy: null,
        attempt: 1,
        finalAttempt: true,
        defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
        canDefer: false,
        ...bridgeStub({ services: {}, log: noopLogger }),
      };
      await projectionRebuildJob({ projection }, ctx);
    } finally {
      await capped.close();
    }
  }

  test("an explicit projection whose replay statements outlast the pool timeout still rebuilds", async () => {
    await executor.create({ groupId: GROUP, name: "slow-a" }, admin, tdb);

    const created = await selectMany(db, eventsTable, {
      aggregateType: "rebuild-item",
      type: "rebuild-item.created",
    });

    await runJobOnCappedPool(SLOW_PROJECTION);

    const rows = await selectMany<{ itemCount: number }>(db, slowCountsTable, { groupId: GROUP });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.itemCount).toBe(created.length);
  });

  test("a multi-stream projection whose replay statements outlast the pool timeout still rebuilds", async () => {
    await executor.create({ groupId: GROUP, name: "slow-msp" }, admin, tdb);

    await runJobOnCappedPool(SLOW_MSP_PROJECTION);

    const names = (await selectMany<{ name: string }>(db, slowNamesTable)).map((r) => r.name);
    expect(names).toContain("slow-msp");
  });
});
