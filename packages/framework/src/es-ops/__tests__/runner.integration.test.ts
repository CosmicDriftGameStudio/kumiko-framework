// Seeds run against real Postgres and the real dispatcher, as an app does while it boots.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { testDatabaseUrl, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestDb } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createDbConnection } from "../../db/connection.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { asRawClient, insertOne, selectMany } from "../../db/query.ts";
import { tableExists } from "../../db/schema-inspection.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import { VersionConflictError } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { createEsOperationsTable, esOperationsTable } from "../operations-schema.ts";
import { seedingApp } from "./seed-stage.ts";

const probeEntity = createEntity({
  name: "esops-probe",
  table: "read_esops_probes",
  fields: { label: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const probes = createEventStoreExecutor(buildEntityTable(probeEntity), probeEntity, {
  entityName: "esops-probe",
});
const openToAll = { reason: "test handler callable by any signed-in test user" };

const app = seedingApp(
  defineFeature("esopstest", (r) => {
    const schema = z.object({ label: z.string().min(1) });
    r.entity(probeEntity);
    // The seed's system user has roles ["system"] and no bypass of a role gate, so this one is open.
    r.writeHandler({
      name: "probe:create",
      schema,
      handler: async (event, ctx) => probes.create(event.payload, event.user, ctx.db),
      access: { openToAll },
    });
    r.writeHandler({
      name: "probe:admin-only",
      schema,
      handler: async (event, ctx) => probes.create(event.payload, event.user, ctx.db),
      access: { roles: ["SystemAdmin"] },
    });
    r.writeHandler({
      name: "probe:fail",
      schema,
      handler: async () => {
        throw new VersionConflictError({
          entityId: "esops-probe",
          expectedVersion: 1,
          currentVersion: 2,
        });
      },
      access: { openToAll },
    });
  }),
);

const NOOP = "async () => {}";
const throws = (message: string) => `async () => { throw new Error("${message}"); }`;
const writes = (handler: string, extraRoles?: string) => `async (ctx) => {
  await ctx.systemWriteAs(
    "esopstest:write:probe:${handler}", { label: "seeded" }, undefined, ${extraRoles},
  );
}`;

/** Every stored event as `[type, tenantId]`. */
async function events(): Promise<string[][]> {
  const rows = await selectMany<{ type: string; tenantId: string }>(app.stack.db, eventsTable);
  return rows.map(({ type, tenantId }) => [type, tenantId]);
}
const ONE_SYSTEM_PROBE = [["esops-probe.created", SYSTEM_TENANT_ID]];

describe("runPendingSeedMigrations", () => {
  test("first boot applies pending seeds and writes the marker, second boot skips them", async () => {
    app.seed("2026-05-20-noop", NOOP);
    expect((await app.boot()).appliedIds).toEqual(["2026-05-20-noop"]);
    const markers = await selectMany(app.stack.db, esOperationsTable);
    expect(markers).toMatchObject([
      { id: "2026-05-20-noop", operationType: "seed-migration", appliedBy: "boot" },
    ]);

    expect((await app.boot()).appliedIds).toEqual([]);
    expect(await selectMany(app.stack.db, esOperationsTable)).toEqual(markers);
  });

  test("seeds run in chronological order and halt on the first failure, which leaves no marker", async () => {
    app.seed("2026-05-19-first", NOOP);
    app.seed("2026-05-20-fails", throws("stop here"));
    app.seed("2026-05-21-never", NOOP);
    await expect(app.boot()).rejects.toThrow(/stop here/);
    expect(await app.markerIds()).toEqual(["2026-05-19-first"]);
  });

  // The event in the system tenant's stream proves that the write went through the dispatcher and
  // ran as the system user.
  test("systemWriteAs dispatches to the real handler in the SYSTEM_TENANT stream", async () => {
    app.seed("2026-05-20-uses-dispatcher", writes("create"));
    await app.boot();
    expect(await events()).toEqual(ONE_SYSTEM_PROBE);
  });

  test("a role-gated handler is denied to systemWriteAs until extraRoles names the role", async () => {
    app.seed("2026-05-20-gated", writes("admin-only"));
    await expect(app.boot()).rejects.toThrow(/access_denied/);
    expect(await events()).toEqual([]);

    app.seed("2026-05-19-allowed", writes("admin-only", `["SystemAdmin"]`));
    await expect(app.boot()).rejects.toThrow(/access_denied/);
    expect(await app.markerIds()).toEqual(["2026-05-19-allowed"]);
    expect(await events()).toEqual(ONE_SYSTEM_PROBE);
  });

  // Otherwise a silently failed write would mark the seed as "applied", preventing a retry on
  // the next boot and leaving database drift undetected.
  test("WriteResult{isSuccess:false} throws and writes no marker", async () => {
    app.seed("2026-05-20-write-fails", writes("fail"));
    const logLines: string[] = [];
    const logger = (line: string) => logLines.push(line);
    await expect(app.boot({ logger })).rejects.toThrow(/version_conflict/);

    // The runner's own logger already carries the es-ops/seed-migration namespace.
    const failureLine = logLines.find((line) => line.startsWith("✗"));
    expect(failureLine).toContain("systemWriteAs(");
    expect(failureLine).not.toContain("[es-ops/seed-migration]");
    expect(await app.markerIds()).toEqual([]);
    expect(await events()).toEqual([]);
  });

  // systemWriteAs runs through the app dispatcher, which opens its own transaction. The runner's
  // transaction protects only the marker and direct dbRunner reads, so seeds must be idempotent.
  test("documented limitation: dispatcher writes before a throw stay committed", async () => {
    app.seed(
      "2026-05-20-write-then-throw",
      `async (ctx) => { await (${writes("create")})(ctx); throw new Error("post-write failure"); }`,
    );
    await expect(app.boot()).rejects.toThrow(/post-write failure/);
    expect(await events()).toEqual(ONE_SYSTEM_PROBE);
    expect(await app.markerIds()).toEqual([]);
  });

  test("a seed that another pod already marked as applied does not run", async () => {
    app.seed("2026-05-20-race", throws("MUST NOT BE CALLED"));
    await insertOne(app.stack.db, esOperationsTable, {
      id: "2026-05-20-race",
      operationType: "seed-migration",
      durationMs: 42,
      appliedBy: "boot",
      notes: "applied by simulated parallel-pod",
    });
    await app.boot();
    expect(await app.markerIds()).toEqual(["2026-05-20-race"]);
  });

  test("a skippable seed is skipped without a marker while its env flag is set, so the next boot runs it", async () => {
    app.seed("2026-05-20-skip-via-env", writes("create"), { skippable: true });
    const skipped = await withEnv({ KUMIKO_SKIP_ES_OPS_2026_05_20_SKIP_VIA_ENV: "1" }, () =>
      app.boot(),
    );
    expect(skipped).toEqual({ appliedIds: [], skippedIds: ["2026-05-20-skip-via-env"] });
    expect(await app.markerIds()).toEqual([]);
    expect(await events()).toEqual([]);

    expect(await app.boot()).toEqual({ appliedIds: ["2026-05-20-skip-via-env"], skippedIds: [] });
    expect(await app.markerIds()).toEqual(["2026-05-20-skip-via-env"]);
  });

  test("two runners booting in parallel: exactly one runs the seed, the other race-skips", async () => {
    const counterFile = app.seedsPath("runs.log");
    // Slow enough for the second runner to wait on the lock.
    app.seed(
      "2026-05-22-slow",
      `async () => {
        appendFileSync(${JSON.stringify(counterFile)}, "run\\n");
        await new Promise((resolve) => setTimeout(resolve, 400));
      }`,
      { imports: `import { appendFileSync } from "node:fs";` },
    );
    const logs: string[] = [];
    const logger = (line: string) => logs.push(line);
    const [first, second] = await Promise.all([app.boot({ logger }), app.boot({ logger })]);

    expect(readFileSync(counterFile, "utf8")).toBe("run\n");
    expect(first.appliedIds.length + second.appliedIds.length).toBe(1);
    expect(logs.some((line) => line.includes("race-skip"))).toBe(true);
    expect(await app.markerIds()).toEqual(["2026-05-22-slow"]);
  });

  // The seed keeps the app transaction busy for longer than the idle timeout of the first pool.
  test.each([
    {
      pool: "longer than idle_in_transaction_session_timeout",
      options: { maxConnections: 2, idleInTransactionSessionTimeoutMs: 400 },
    },
    {
      pool: "on a single-connection pool (DATABASE_POOL_MAX=1)",
      options: {
        maxConnections: 1,
        statementTimeoutMs: 60_000,
        idleInTransactionSessionTimeoutMs: 300_000,
      },
    },
  ])("a seed running $pool keeps its lock and writes the marker", async ({ options }) => {
    app.seed(
      "2026-06-01-busy",
      `async (ctx) => {
        for (let i = 0; i < 6; i++) await ctx.findUserByEmail("nobody@example.test");
      }`,
    );
    const [current] = await asRawClient(app.stack.db).unsafe<{ name: string }>(
      "SELECT current_database() AS name",
    );
    const url = new URL(testDatabaseUrl());
    url.pathname = `/${current?.name}`;
    const capped = createDbConnection({ url: url.toString(), ...options });
    try {
      const { appliedIds } = await app.boot({
        db: capped.db,
        createContext: (dbRunner) => ({
          ...app.contextOn(dbRunner),
          findUserByEmail: async () => {
            await asRawClient(dbRunner).unsafe("SELECT pg_sleep(0.15)");
            return null;
          },
        }),
      });
      expect(appliedIds).toEqual(["2026-06-01-busy"]);
    } finally {
      await capped.close();
    }
    expect(await app.markerIds()).toEqual(["2026-06-01-busy"]);
  });
});

// API pods and workers of one app boot at the same time against a database that has no
// kumiko_es_operations yet; every process creates it on its first boot.
test.each([
  { poolMax: 8, callers: 8 },
  { poolMax: 1, callers: 1 },
  { poolMax: 2, callers: 4 },
])(
  "createEsOperationsTable: $callers concurrent callers on a pool of $poolMax all succeed",
  async ({ poolMax, callers }) => {
    const { db, cleanup } = await createTestDb({ poolMax });
    try {
      await asRawClient(db).unsafe(`DROP TABLE IF EXISTS "kumiko_es_operations"`);
      await Promise.all(Array.from({ length: callers }, () => createEsOperationsTable(db)));
      expect(await tableExists(db, "public.kumiko_es_operations")).toBe(true);
    } finally {
      await cleanup();
    }
  },
);
