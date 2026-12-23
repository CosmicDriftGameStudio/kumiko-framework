// The `jobs` feature registers `reindexEntity` as a manual + perTenant
// job. perTenant jobs fan out through a BullMQ wrapper that needs
// `getActiveTenantIds` (job-runner.ts) — setupTestStack's jobRunner doesn't
// wire that, so this calls the exported handler directly with a constructed
// context instead of going through jobRunner.dispatch(), same as
// inbound-mail-foundation's retention job test calls its sweep function
// directly rather than round-tripping through the queue.

import { describe, expect, test } from "bun:test";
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
import { setupTestStackForSuite, testDatabaseUrl } from "@cosmicdrift/kumiko-testing/helpers";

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

const stack = setupTestStackForSuite(() => ({ features: [widgetFeature, createJobsFeature()] }));

type Grants = Parameters<typeof createTenantDb>[0]["grants"];
const UNSAFE_RAW: Grants = {
  unsafeRaw: { reason: "test: job context mirrors systemScope() grant", grants: ["unsafeRaw"] },
};

const systemTenantDb = (db: typeof stack.db, tenantId: typeof admin.tenantId, grants?: Grants) =>
  createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "test seeds and inspects entity rows across tenants for the reindex job",
    ...(grants && { grants }),
  });

function jobContext(
  overrides: { db?: typeof stack.db; systemTenantId?: typeof admin.tenantId; grants?: Grants } = {},
): JobContext {
  const { db = stack.db, systemTenantId = admin.tenantId, grants } = overrides;
  return {
    db: createTenantDb({ db, tenantId: admin.tenantId }),
    registry: stack.registry,
    systemUser: admin,
    systemDb: createSystemDbView(systemTenantDb(db, systemTenantId, grants)),
    triggeredBy: null,
    attempt: 1,
    finalAttempt: true,
    defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
    canDefer: false,
    ...bridgeStub({ services: { searchAdapter: stack.search }, log: noopLogger }),
  };
}

const widgets = createEventStoreExecutor(widgetTable, widgetEntity, { entityName: "widget" });
const slowWidgets = createEventStoreExecutor(slowWidgetTable, slowWidgetEntity, {
  entityName: "slow-widget",
});

async function seedRow(executor: typeof widgets | typeof slowWidgets, name: string) {
  const tenantDb = systemTenantDb(stack.db, admin.tenantId);
  const created = await executor.create({ name }, admin, tenantDb);
  if (!created.isSuccess) throw new Error("seed failed");
  return created.data.id;
}

const search = (term: string, filterType: string) =>
  stack.search.search(admin.tenantId, term, { filterType });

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
  type Handler = NonNullable<ReturnType<typeof stack.registry.getJob>>["handler"];

  // The registry row still hand-builds JobContext: it does not cover jobRunner.dispatch()'s
  // ctx resolution, only that the registered handler indexes with a well-formed ctx.
  test.each<[string, string, string, () => Handler | undefined]>([
    ["called directly", "Job Backfillable Widget", "backfillable", () => reindexEntityJob],
    [
      "resolved through the registry",
      "Registry-Resolved Widget",
      "registry-resolved",
      () => stack.registry.getJob(REINDEX_ENTITY_JOB)?.handler,
    ],
  ])("%s, indexes rows for ctx.systemUser's tenant", async (_how, name, term, resolve) => {
    const id = await seedRow(widgets, name);
    // No stack.eventDispatcher.runOnce(): the row was never indexed live.
    expect(await search(term, "widget")).toHaveLength(0);

    const handler = resolve();
    expect(handler).toBeDefined();
    await handler?.({ entity: "widget" }, jobContext({ grants: UNSAFE_RAW }));

    expect((await search(term, "widget")).some((r) => r.entityId === id)).toBe(true);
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

  // job-runner.ts derives ctx.systemDb and ctx.systemUser from one per-dispatch value, so this
  // cannot occur live: it only proves the self-check is wired to the resolved tenant.
  test("fails closed when ctx.systemDb is scoped to another tenant than ctx.systemUser", async () => {
    const ctx = jobContext({ systemTenantId: TestUsers.otherTenant.tenantId });
    await expect(reindexEntityJob({ entity: "widget" }, ctx)).rejects.toThrow(
      /tenant self-check failed/,
    );
  });
});

describe("reindexEntityJob under a server statement_timeout", () => {
  const STATEMENT_TIMEOUT_MS = 150;
  const SCAN_SLEEP_SECONDS = 0.5;

  test("the batch scan runs without the pool's statement_timeout, also through the gated unsafeRaw runner", async () => {
    const id = await seedRow(slowWidgets, "Slow Scan Widget");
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
    const dbUrl = new URL(testDatabaseUrl());
    dbUrl.pathname = `/${String(dbNameRows[0]?.db_name)}`;
    const capped = createDbConnection({
      url: dbUrl.toString(),
      maxConnections: 2,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
    });
    try {
      const grants = { ...UNSAFE_RAW, projectionRegistry: stack.registry };
      await reindexEntityJob({ entity: "slow-widget" }, jobContext({ db: capped.db, grants }));
    } finally {
      await capped.close();
    }

    expect((await search("slow scan", "slow-widget")).some((r) => r.entityId === id)).toBe(true);
  });
});
