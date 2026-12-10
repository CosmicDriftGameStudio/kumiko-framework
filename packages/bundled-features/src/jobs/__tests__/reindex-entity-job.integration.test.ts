// The `jobs` feature registers `reindexEntity` as a manual + perTenant
// job. perTenant jobs fan out through a BullMQ wrapper that needs
// `getActiveTenantIds` (job-runner.ts) — setupTestStack's jobRunner doesn't
// wire that, so this calls the exported handler directly with a constructed
// context instead of going through jobRunner.dispatch(), same as
// inbound-mail-foundation's retention job test calls its sweep function
// directly rather than round-tripping through the queue.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  asRawClient,
  buildEntityTable,
  createDbConnection,
  createEventStoreExecutor,
  createSystemDbView,
} from "@cosmicdrift/kumiko-framework/db";
import {
  bridgeStub,
  createEntity,
  createTextField,
  defineFeature,
  type JobContext,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { testDatabaseUrl } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";

import { createJobsFeature } from "../feature.ts";
import { reindexEntityJob } from "../handlers/reindex-entity.job.ts";

// Resolved job name — operators trigger this via jobs:write:trigger with
// { jobName: "jobs:job:reindex-entity", payload: { entity: "..." } }.
const REINDEX_ENTITY_JOB = "jobs:job:reindex-entity";

const widgetEntity = createEntity({
  name: "widget",
  table: "read_reindex_job_widgets",
  fields: {
    name: createTextField({
      required: true,
      searchable: true,
      personal: false,
      reason: "technical_reference",
    }),
  },
});

const widgetTable = buildEntityTable(widgetEntity);

const slowWidgetEntity = createEntity({
  name: "slow-widget",
  table: "read_reindex_job_slow_widgets",
  fields: {
    name: createTextField({
      required: true,
      searchable: true,
      personal: false,
      reason: "technical_reference",
    }),
  },
});

const slowWidgetTable = buildEntityTable(slowWidgetEntity);

const widgetFeature = defineFeature("reindex-job-test", (r) => {
  r.entity(slowWidgetEntity);
  r.entity(widgetEntity);
});

let stack: TestStack;
const admin = TestUsers.admin;

const noopLogger: JobContext["obs"]["log"] = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return noopLogger;
  },
};

beforeAll(async () => {
  stack = await setupTestStack({ features: [widgetFeature, createJobsFeature()] });
  await unsafeCreateEntityTable(stack.db, widgetEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("jobs feature: reindexEntity registration", () => {
  test("registers reindexEntity as jobs:job:reindex-entity — the name jobs:write:trigger dispatches by", () => {
    const job = stack.registry.getJob(REINDEX_ENTITY_JOB);
    expect(job).toBeDefined();
    expect(job?.handler).toBe(reindexEntityJob);
    expect(job?.perTenant).toBe(true);
    expect(job?.trigger).toEqual({ manual: true });
  });
});

describe("reindexEntityJob", () => {
  test("indexes rows for the tenant resolved from ctx.systemUser", async () => {
    const executor = createEventStoreExecutor(widgetTable, widgetEntity, { entityName: "widget" });
    const tenantDb = createTenantDb({
      db: stack.db,
      tenantId: admin.tenantId,
      mode: "system",
      reason: "test seeds and inspects entity rows across tenants for the reindex job",
    });
    const created = await executor.create({ name: "Job Backfillable Widget" }, admin, tenantDb);
    if (!created.isSuccess) throw new Error("seed failed");

    // No stack.eventDispatcher.runOnce() — row was never indexed live.
    const preResults = await stack.search.search(admin.tenantId, "backfillable", {
      filterType: "widget",
    });
    expect(preResults).toHaveLength(0);

    const ctx: JobContext = {
      db: createTenantDb({ db: stack.db, tenantId: admin.tenantId }),
      registry: stack.registry,
      systemUser: admin,
      systemDb: createSystemDbView(
        createTenantDb({
          db: stack.db,
          tenantId: admin.tenantId,
          mode: "system",
          reason: "test seeds and inspects entity rows across tenants for the reindex job",
          grants: {
            unsafeRaw: {
              reason: "test: job context mirrors systemScope() grant",
              grants: ["unsafeRaw"],
            },
          },
        }),
      ),
      triggeredBy: null,
      attempt: 1,
      finalAttempt: true,
      defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
      canDefer: false,
      ...bridgeStub({ services: { searchAdapter: stack.search }, log: noopLogger }),
    };
    await reindexEntityJob({ entity: "widget" }, ctx);

    const postResults = await stack.search.search(admin.tenantId, "backfillable", {
      filterType: "widget",
    });
    expect(postResults.some((r) => r.entityId === created.data.id)).toBe(true);
  });

  test("the job is registered under REINDEX_ENTITY_JOB and its handler indexes", async () => {
    // Honest scope: this still hand-builds JobContext (same as
    // retention-cleanup's handler test) rather than going through
    // jobRunner.dispatch() — it does NOT cover the dispatch chain's own
    // ctx-resolution/guard logic, only that registry.getJob(REINDEX_ENTITY_JOB)
    // resolves to a handler and that handler indexes correctly when called
    // with a well-formed ctx. A bug in dispatch()'s ctx-resolution itself
    // (e.g. a systemUser that isn't wired through) would be invisible here,
    // same as in the two direct-call tests above.
    const executor = createEventStoreExecutor(widgetTable, widgetEntity, { entityName: "widget" });
    const tenantDb = createTenantDb({
      db: stack.db,
      tenantId: admin.tenantId,
      mode: "system",
      reason: "test seeds and inspects entity rows across tenants for the reindex job",
    });
    const created = await executor.create({ name: "Registry-Resolved Widget" }, admin, tenantDb);
    if (!created.isSuccess) throw new Error("seed failed");

    const preResults = await stack.search.search(admin.tenantId, "registry-resolved", {
      filterType: "widget",
    });
    expect(preResults).toHaveLength(0);

    const job = stack.registry.getJob(REINDEX_ENTITY_JOB);
    expect(job).toBeDefined();
    if (!job) return;

    const ctx: JobContext = {
      db: createTenantDb({ db: stack.db, tenantId: admin.tenantId }),
      registry: stack.registry,
      systemUser: admin,
      systemDb: createSystemDbView(
        createTenantDb({
          db: stack.db,
          tenantId: admin.tenantId,
          mode: "system",
          reason: "test seeds and inspects entity rows across tenants for the reindex job",
          grants: {
            unsafeRaw: {
              reason: "test: job context mirrors systemScope() grant",
              grants: ["unsafeRaw"],
            },
          },
        }),
      ),
      triggeredBy: null,
      attempt: 1,
      finalAttempt: true,
      defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
      canDefer: false,
      ...bridgeStub({ services: { searchAdapter: stack.search }, log: noopLogger }),
    };
    await job.handler({ entity: "widget" }, ctx);

    const postResults = await stack.search.search(admin.tenantId, "registry-resolved", {
      filterType: "widget",
    });
    expect(postResults.some((r) => r.entityId === created.data.id)).toBe(true);
  });

  test("skips silently when no tenant is resolvable (fan-out misfire)", async () => {
    await expect(
      reindexEntityJob(
        { entity: "widget" },
        // @cast-boundary test-seam — deliberately no systemUser: proves the no-tenant fan-out-misfire path
        {
          db: stack.db,
          registry: stack.registry,
          services: { searchAdapter: stack.search, extensions: {} },
        } as unknown as JobContext,
      ),
    ).resolves.toBeUndefined();
  });

  test("throws when ctx.searchAdapter is missing", async () => {
    await expect(
      reindexEntityJob(
        { entity: "widget" },
        // @cast-boundary test-seam — deliberately no searchAdapter: proves the missing-adapter throw
        {
          db: stack.db,
          registry: stack.registry,
          services: { extensions: {} },
          systemUser: admin,
        } as unknown as JobContext,
      ),
    ).rejects.toThrow(/searchAdapter/);
  });

  test("throws when ctx.systemDb is missing", async () => {
    await expect(
      reindexEntityJob(
        { entity: "widget" },
        // @cast-boundary test-seam — deliberately no systemDb: proves the missing-systemDb throw
        {
          db: stack.db,
          registry: stack.registry,
          services: { searchAdapter: stack.search, extensions: {} },
          systemUser: admin,
        } as unknown as JobContext,
      ),
    ).rejects.toThrow(/systemDb/);
  });

  // Honest scope: in production job-runner.ts derives both ctx.systemDb's
  // tenantId and ctx.systemUser from the same per-dispatch value, so this
  // mismatch can't occur live — it only proves the self-check is wired to
  // the tenant that was actually resolved, catching future drift between
  // the two, not a real cross-tenant hole.
  test("fails closed when ctx.systemDb is scoped to a different tenant than ctx.systemUser", async () => {
    const otherTenantId = TestUsers.otherTenant.tenantId;
    const ctx: JobContext = {
      db: createTenantDb({ db: stack.db, tenantId: admin.tenantId }),
      registry: stack.registry,
      systemUser: admin,
      systemDb: createSystemDbView(
        createTenantDb({
          db: stack.db,
          tenantId: otherTenantId,
          mode: "system",
          reason: "test seeds and inspects entity rows across tenants for the reindex job",
        }),
      ),
      triggeredBy: null,
      attempt: 1,
      finalAttempt: true,
      defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
      canDefer: false,
      ...bridgeStub({ services: { searchAdapter: stack.search }, log: noopLogger }),
    };
    await expect(reindexEntityJob({ entity: "widget" }, ctx)).rejects.toThrow(
      /tenant self-check failed/,
    );
  });
});

describe("reindexEntityJob under a server statement_timeout", () => {
  const STATEMENT_TIMEOUT_MS = 150;
  const SCAN_SLEEP_SECONDS = 0.5;

  test("the batch scan runs without the pool's statement_timeout, also through the gated unsafeRaw runner", async () => {
    await unsafeCreateEntityTable(stack.db, slowWidgetEntity, "slow-widget");
    const executor = createEventStoreExecutor(slowWidgetTable, slowWidgetEntity, {
      entityName: "slow-widget",
    });
    const systemTenantDb = createTenantDb({
      db: stack.db,
      tenantId: admin.tenantId,
      mode: "system",
      reason: "test seeds and inspects entity rows across tenants for the reindex job",
    });
    const created = await executor.create({ name: "Slow Scan Widget" }, admin, systemTenantDb);
    if (!created.isSuccess) throw new Error("seed failed");
    // The scan reads this view, so each row takes longer than the pool's statement_timeout.
    await asRawClient(stack.db).unsafe(
      `ALTER TABLE "read_reindex_job_slow_widgets" RENAME TO "read_reindex_job_slow_widgets_base"`,
    );
    await asRawClient(stack.db).unsafe(
      `CREATE VIEW "read_reindex_job_slow_widgets" WITH (security_invoker = true) AS
         SELECT *, pg_sleep(${SCAN_SLEEP_SECONDS})::text AS scan_delay FROM "read_reindex_job_slow_widgets_base"`,
    );

    const dbNameRows = await asRawClient(stack.db).unsafe<{ db_name: string }>(
      "SELECT current_database() AS db_name",
    );
    const dbName = String(dbNameRows[0]?.db_name);
    const dbUrl = new URL(testDatabaseUrl());
    dbUrl.pathname = `/${dbName}`;
    const capped = createDbConnection({
      url: dbUrl.toString(),
      maxConnections: 2,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
    });
    try {
      const ctx: JobContext = {
        db: createTenantDb({ db: capped.db, tenantId: admin.tenantId }),
        registry: stack.registry,
        systemUser: admin,
        systemDb: createSystemDbView(
          createTenantDb({
            db: capped.db,
            tenantId: admin.tenantId,
            mode: "system",
            reason: "test seeds and inspects entity rows across tenants for the reindex job",
            grants: {
              unsafeRaw: {
                reason: "test: job context mirrors systemScope() grant",
                grants: ["unsafeRaw"],
              },
              projectionRegistry: stack.registry,
            },
          }),
        ),
        triggeredBy: null,
        attempt: 1,
        finalAttempt: true,
        defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
        canDefer: false,
        ...bridgeStub({ services: { searchAdapter: stack.search }, log: noopLogger }),
      };
      await reindexEntityJob({ entity: "slow-widget" }, ctx);
    } finally {
      await capped.close();
    }

    const results = await stack.search.search(admin.tenantId, "slow scan", {
      filterType: "slow-widget",
    });
    expect(results.some((r) => r.entityId === created.data.id)).toBe(true);
  });
});
