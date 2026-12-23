// kumiko-lint-ignore-file test-stack-drift the seed runner is boot-time code — dispatcher.write runs
// immediately before entrypoint.start() (run-prod-app pattern), so no HTTP route is needed.
//
// Integration test against real Postgres and the real dispatcher. Verifies:
// - The marker is written to kumiko_es_operations after success
// - Idempotency: the second boot skips applied seeds
// - Transaction rollback on failure (no marker is written)
// - systemWriteAs reaches the real handler in the SYSTEM_TENANT stream
// - WriteResult{isSuccess:false} aborts the run (no marker is written)
//
// createDispatcher is used instead of setupTestStack/HTTP because the seed runner is
// boot-time code that calls dispatcher.write immediately before entrypoint.start()
// (see run-prod-app.ts), not an HTTP route. A real esopstest feature provides the
// handlers targeted by the seeds; nothing is mocked.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testDatabaseUrl } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createDbConnection, type DbConnectionOptions } from "../../db/connection.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient, insertOne, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import { VersionConflictError } from "../../errors/index.ts";
import { createDispatcher, type Dispatcher } from "../../pipeline/index.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { createSeedMigrationContext } from "../context.ts";
import { createEsOperationsTable, esOperationsTable } from "../operations-schema.ts";
import { runPendingSeedMigrations } from "../runner.ts";

// Minimal real feature whose handlers the seeds target. probe:create emits a
// real event through the real dispatcher; probe:fail returns a failed
// WriteResult (via a thrown VersionConflictError) so the isSuccess:false path
// is exercised against the production write-pipeline, not a stubbed return.
const probeEntity = createEntity({
  name: "esops-probe",
  table: "read_esops_probes",
  fields: { label: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
type EsOperationRow = {
  readonly id: string;
  readonly operationType: string;
  readonly appliedBy: string;
};

const probeTable = buildEntityTable(probeEntity);
const probeExecutor = createEventStoreExecutor(probeTable, probeEntity, {
  entityName: "esops-probe",
});

const seedTestFeature = defineFeature("esopstest", (r) => {
  r.entity(probeEntity);
  // openToAll: reachable by the seed's system user (roles ["system"]) —
  // hasAccess has no system-bypass, so a role-gated handler would be denied.
  r.writeHandler({
    name: "probe:create",
    schema: z.object({ label: z.string().min(1) }),
    handler: async (event, ctx) => probeExecutor.create(event.payload, event.user, ctx.db),
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });
  r.writeHandler({
    name: "probe:fail",
    schema: z.object({ label: z.string() }),
    handler: async () => {
      throw new VersionConflictError({
        entityId: "esops-probe",
        expectedVersion: 1,
        currentVersion: 2,
      });
    },
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });
  // Role-gated handler (no openToAll): the bare system actor has no bypass
  // for explicit role gates — only systemWriteAs' extraRoles reaches it.
  r.writeHandler({
    name: "probe:admin-only",
    schema: z.object({ label: z.string().min(1) }),
    handler: async (event, ctx) => probeExecutor.create(event.payload, event.user, ctx.db),
    access: { roles: ["SystemAdmin"] },
  });
});

type RunOptions = Parameters<typeof runPendingSeedMigrations>[0];

let testDb: TestDb;
let dispatcher: Dispatcher;
let registry: ReturnType<typeof createRegistry>;

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
  await createEsOperationsTable(testDb.db);
  await unsafeCreateEntityTable(testDb.db, probeEntity, "esops-probe");
  registry = createRegistry([seedTestFeature]);
  dispatcher = createDispatcher(registry, {
    db: testDb.db,
    // The seed-migration path does not use redis — undefined
    // is safe here; the `as never` cast only suppresses the required types.
    redis: undefined as never,
    registry,
  });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_es_operations, kumiko_events, read_esops_probes RESTART IDENTITY`,
    ),
  );
});

// Each entry is `<migration id>: <source of its run function>`.
type Seeds = Record<string, string>;

function writeSeed(dir: string, id: string, run: string, imports = ""): void {
  writeFileSync(
    join(dir, `${id}.ts`),
    `${imports}\nexport default { description: "${id}", run: ${run} };`,
  );
}

async function withSeeds(seeds: Seeds, check: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "es-ops-integration-"));
  try {
    for (const [id, run] of Object.entries(seeds)) writeSeed(dir, id, run);
    await check(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const writes = (handler: string, label: string) =>
  `async (ctx) => { await ctx.systemWriteAs("esopstest:write:${handler}", { label: "${label}" }); }`;

const runSeeds = (seedsDir: string, overrides: Partial<RunOptions> = {}) =>
  runPendingSeedMigrations({
    db: testDb.db,
    seedsDir,
    appliedBy: "boot",
    registry,
    createContext: (dbRunner) => createSeedMigrationContext({ dispatcher, dbRunner }),
    logger: () => {},
    ...overrides,
  });

const selectMarkers = () => selectMany<EsOperationRow>(testDb.db, esOperationsTable);
const markerIds = async () => (await selectMarkers()).map((m) => m.id);

async function selectEvents(): Promise<readonly { type: string; tenant_id: string }[]> {
  return (await asRawClient(testDb.db).unsafe(
    `SELECT type, tenant_id::text AS tenant_id FROM kumiko_events ORDER BY id`,
  )) as unknown as readonly { type: string; tenant_id: string }[];
}

async function expectOneSystemTenantProbe() {
  const events = await selectEvents();
  expect(events).toHaveLength(1);
  expect(events[0]?.type).toBe("esops-probe.created");
  expect(events[0]?.tenant_id).toBe(SYSTEM_TENANT_ID);
}

describe("runPendingSeedMigrations (integration)", () => {
  test("first run: applies pending + writes marker, second run: skips applied", async () => {
    await withSeeds({ "2026-05-20-noop": "async () => {}" }, async (dir) => {
      expect((await runSeeds(dir)).appliedIds).toEqual(["2026-05-20-noop"]);

      const markers = await selectMarkers();
      expect(markers).toHaveLength(1);
      expect(markers[0]?.id).toBe("2026-05-20-noop");
      expect(markers[0]?.operationType).toBe("seed-migration");
      expect(markers[0]?.appliedBy).toBe("boot");

      expect((await runSeeds(dir)).appliedIds).toEqual([]);
      expect(await selectMarkers()).toHaveLength(1);
    });
  });

  test("seed throws → Tx rollback, no marker written", async () => {
    const fails = `async () => { throw new Error("boom"); }`;
    await withSeeds({ "2026-05-20-fails": fails }, async (dir) => {
      await expect(runSeeds(dir)).rejects.toThrow(/boom/);
      expect(await selectMarkers()).toHaveLength(0);
    });
  });

  // No tenantIdOverride → createSystemUser(SYSTEM_TENANT_ID); the event in that stream proves
  // the write routed through the dispatcher AND ran as the system user.
  test("systemWriteAs dispatches to the real handler in the SYSTEM_TENANT stream", async () => {
    const seeds = { "2026-05-20-uses-dispatcher": writes("probe:create", "bar") };
    await withSeeds(seeds, async (dir) => {
      await runSeeds(dir);
      await expectOneSystemTenantProbe();
    });
  });

  test("systemWriteAs without extraRoles → access_denied for role-gated handler, with extraRoles → proceeds", async () => {
    const denied = { "2026-05-20-denied": writes("probe:admin-only", "denied") };
    await withSeeds(denied, async (dir) => {
      await expect(runSeeds(dir)).rejects.toThrow(/access_denied/);
      expect(await selectEvents()).toHaveLength(0);
    });

    const allowed = `async (ctx) => {
      await ctx.systemWriteAs(
        "esopstest:write:probe:admin-only", { label: "allowed" }, undefined, ["SystemAdmin"],
      );
    }`;
    await withSeeds({ "2026-05-20-allowed": allowed }, async (dir) => {
      await runSeeds(dir);
      await expectOneSystemTenantProbe();
    });
  });

  // Otherwise a silently failed write would mark the seed as "applied", preventing a retry on
  // the next boot and leaving database drift undetected.
  test("WriteResult{isSuccess:false} → throw + marker not written", async () => {
    const seeds = { "2026-05-20-write-fails": writes("probe:fail", "bar") };
    await withSeeds(seeds, async (dir) => {
      const logLines: string[] = [];
      await expect(runSeeds(dir, { logger: (line) => logLines.push(line) })).rejects.toThrow(
        /version_conflict/,
      );

      // The runner's own logger already carries the es-ops/seed-migration namespace.
      const failureLine = logLines.find((line) => line.startsWith("✗"));
      expect(failureLine).toContain("systemWriteAs(");
      expect(failureLine).not.toContain("[es-ops/seed-migration]");

      expect(await selectMarkers()).toHaveLength(0);
      expect(await selectEvents()).toHaveLength(0);
    });
  });

  // Documented limitation: systemWriteAs runs through the app dispatcher, which opens its own
  // transaction (the runner's outer one is not passed through). The runner transaction protects
  // only the marker insert and direct dbRunner reads, so seeds must be idempotent: the committed
  // write survives the rollback and the seed runs again on the next boot.
  test("documented limitation: dispatcher writes before throw remain committed (idempotency requirement for seeds)", async () => {
    const writeThenThrow = `async (ctx) => {
      await ctx.systemWriteAs("esopstest:write:probe:create", { label: "step1" });
      throw new Error("post-write failure");
    }`;
    await withSeeds({ "2026-05-20-write-then-throw": writeThenThrow }, async (dir) => {
      await expect(runSeeds(dir)).rejects.toThrow(/post-write failure/);

      const events = await selectEvents();
      expect(events).toHaveLength(1);
      expect(events[0]?.type).toBe("esops-probe.created");
      expect(await selectMarkers()).toHaveLength(0);
    });
  });

  // Covers only the loadAppliedIds filter (pending = files \ applied), the common path. The
  // advisory lock and in-transaction re-check against parallel pods need lock coordination that
  // a single-process test does not have.
  test("applied-set filter: entries already in kumiko_es_operations are skipped", async () => {
    const mustNotRun = `async () => { throw new Error("MUST NOT BE CALLED — re-check should skip"); }`;
    await withSeeds({ "2026-05-20-race": mustNotRun }, async (dir) => {
      // Pre-seed a marker as if a parallel pod had already completed.
      await insertOne(testDb.db, esOperationsTable, {
        id: "2026-05-20-race",
        operationType: "seed-migration",
        durationMs: 42,
        appliedBy: "boot",
        notes: "applied by simulated parallel-pod",
      });

      await runSeeds(dir);

      expect(await selectEvents()).toHaveLength(0);
      expect(await selectMarkers()).toHaveLength(1); // only the pre-seeded marker
    });
  });

  test("multiple seeds: apply in chronological order, halt on first failure", async () => {
    const seeds = {
      "2026-05-19-first": "async () => {}",
      "2026-05-20-fails": `async () => { throw new Error("stop here"); }`,
      "2026-05-21-never": "async () => {}",
    };
    await withSeeds(seeds, async (dir) => {
      await expect(runSeeds(dir)).rejects.toThrow(/stop here/);
      expect(await markerIds()).toEqual(["2026-05-19-first"]);
    });
  });

  test("two runners booting in parallel: exactly one runs the seed, the other race-skips", async () => {
    await withSeeds({}, async (dir) => {
      const counterFile = join(dir, "runs.log");
      // Slow enough for the second runner to wait on the lock.
      writeSeed(
        dir,
        "2026-05-22-slow",
        `async () => {
           appendFileSync(${JSON.stringify(counterFile)}, "run\\n");
           await new Promise((resolve) => setTimeout(resolve, 400));
         }`,
        `import { appendFileSync } from "node:fs";`,
      );
      const logs: string[] = [];
      const runOnce = () => runSeeds(dir, { logger: (line) => logs.push(line) });

      const [first, second] = await Promise.all([runOnce(), runOnce()]);

      const runs = readFileSync(counterFile, "utf8").split("\n").filter(Boolean);
      expect(runs).toHaveLength(1);
      expect(first.appliedIds.length + second.appliedIds.length).toBe(1);
      expect(logs.some((line) => line.includes("race-skip"))).toBe(true);
      expect(await markerIds()).toEqual(["2026-05-22-slow"]);
    });
  });
});

describe("runPendingSeedMigrations on a capped app pool (integration)", () => {
  // Keeps the app transaction busy for longer than the idle timeout.
  const busy = `async (ctx) => {
    for (let i = 0; i < 6; i++) await ctx.findUserByEmail("nobody@example.test");
  }`;

  async function expectBusySeedApplied(poolOptions: DbConnectionOptions) {
    const dbUrl = new URL(testDatabaseUrl());
    dbUrl.pathname = `/${testDb.dbName}`;
    const capped = createDbConnection({ url: dbUrl.toString(), ...poolOptions });
    try {
      await withSeeds({ "2026-06-01-busy": busy }, async (dir) => {
        const result = await runSeeds(dir, {
          db: capped.db,
          createContext: (dbRunner) => ({
            ...createSeedMigrationContext({ dispatcher, dbRunner }),
            findUserByEmail: async () => {
              await asRawClient(dbRunner).unsafe("SELECT pg_sleep(0.15)");
              return null;
            },
          }),
        });
        expect(result.appliedIds).toEqual(["2026-06-01-busy"]);
      });
    } finally {
      await capped.close();
    }
  }

  test("a seed running longer than idle_in_transaction_session_timeout keeps its lock and writes the marker", async () => {
    await expectBusySeedApplied({ maxConnections: 2, idleInTransactionSessionTimeoutMs: 400 });
    expect(await markerIds()).toEqual(["2026-06-01-busy"]);
  });

  test("a single-connection app pool (DATABASE_POOL_MAX=1) does not deadlock the lock transaction", async () => {
    await expectBusySeedApplied({
      maxConnections: 1,
      statementTimeoutMs: 60_000,
      idleInTransactionSessionTimeoutMs: 300_000,
    });
  });
});
