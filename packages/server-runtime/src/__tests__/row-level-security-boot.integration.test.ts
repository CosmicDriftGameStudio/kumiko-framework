// Boot and tenant-resolution hooks that receive a `db` run before any tenant exists. With
// rowLevelSecurity "on" they must see the same system scope in runProdApp, runWorkerApp and the
// test stack; extraContext keeps the ambient request scope and is not covered here. At "off" both
// processes warn. The application role enforces the policies.

import { afterEach, beforeAll, expect, test } from "bun:test";
import { collectTableMetas, type DbConnection, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { seedRow, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { applicationRoleUrlOf, testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { runProdApp } from "../run-prod-app.ts";
import { runWorkerApp } from "../run-worker-app.ts";
import { makeProbeFeature } from "./boot-probe-fixture.ts";

const TABLE = "rls_boot_probe";
const features = [makeProbeFeature({ name: "rls-boot-probe", table: TABLE })];
const probeTable = collectTableMetas(features).find((meta) => meta.tableName === TABLE);

const ADMIN_URL = process.env["TEST_DATABASE_URL"] ?? "";
const SUFFIX = Date.now().toString(36);
const ON_DB = `kumiko_rlsboot_on_${SUFFIX}`;
const OFF_DB = `kumiko_rlsboot_off_${SUFFIX}`;
const ROWS_OF_BOTH_TENANTS = ["first-tenant-row", "second-tenant-row"];

const testStackHookDbs: Record<string, DbConnection> = {};
const enforced = setupTestStackForSuite(() => ({
  features,
  dbName: ON_DB,
  anonymousAccess: ({ db }) => {
    testStackHookDbs["factory"] = db;
    return {};
  },
  enrichAnonymousAccess: async (base, { db }) => {
    testStackHookDbs["enrich"] = db;
    return base;
  },
}));
setupTestStackForSuite(() => ({ features, dbName: OFF_DB, rowLevelSecurity: "off" }));

const running: { stop: () => Promise<void> }[] = [];
let warnings: string[] = [];
let reads: Record<string, unknown> = {};

beforeAll(async () => {
  if (!probeTable) throw new Error(`probe table ${TABLE} missing`);
  for (const name of ROWS_OF_BOTH_TENANTS) {
    const row = { id: crypto.randomUUID(), tenantId: crypto.randomUUID(), name };
    await seedRow(enforced.db, probeTable, row);
  }
});

afterEach(async () => {
  for (const handle of running.splice(0)) await handle.stop();
  warnings = [];
  reads = {};
});

async function visibleNames(db: DbConnection) {
  if (!probeTable) throw new Error(`probe table ${TABLE} missing`);
  const rows = await selectMany<{ name: string }>(db, probeTable, {});
  return rows.map(({ name }) => name).sort();
}

/** A hook that notes what its db sees; a rejected read is noted as the error. */
const noting = (hook: string) => async (db: DbConnection) => {
  reads[hook] = await visibleNames(db).catch((error: unknown) => error);
};

const log: Logger = {
  info: () => undefined,
  debug: () => undefined,
  error: () => undefined,
  warn: (message) => void warnings.push(message),
  child: () => log,
};

const bootBase = (databaseUrl: string) => ({
  features,
  migrations: false as const,
  extraContext: { log },
  envSource: {
    DATABASE_URL: databaseUrl,
    REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
    JWT_SECRET: "test-rls-boot-hooks-secret-32-chars!",
    PORT: "0",
  },
});
const boots = {
  runProdApp: async (rowLevelSecurity: "on" | "off", databaseUrl: string) => {
    let factoryRead: Promise<void> | undefined;
    const handle = await runProdApp({
      ...bootBase(databaseUrl),
      rowLevelSecurity,
      kmsMode: { plaintextReason: "test: row level security focus, not crypto" },
      envSchema: composeEnvSchema({ features: [] }),
      anonymousAccess: ({ db }) => {
        factoryRead = noting("anonymousAccess")(db);
        return {};
      },
      wire: ({ db }) => noting("wire")(db),
      seeds: [({ db }) => noting("seed")(db)],
      autoListen: false,
    });
    running.push(handle);
    await factoryRead;
  },
  runWorkerApp: async (rowLevelSecurity: "on" | "off", databaseUrl: string) => {
    const handle = await runWorkerApp({
      ...bootBase(databaseUrl),
      rowLevelSecurity,
      jobs: { queueNamePrefix: testRunQueueNamePrefix(`test-rlsboot-${rowLevelSecurity}`) },
      wireComponents: ({ db }) => noting("wireComponents")(db),
    });
    running.push(handle);
  },
};

const rlsWarnings = () =>
  warnings.filter((message) => /Postgres row level security is not enforced/.test(message));

test.each([
  ["runProdApp", ["anonymousAccess", "wire", "seed"]],
  ["runWorkerApp", ["wireComponents"]],
] as const)("%s at on: no warning, and %j see every tenant", async (process, hooks) => {
  await boots[process]("on", applicationRoleUrlOf(ADMIN_URL, ON_DB));
  expect(reads).toEqual(Object.fromEntries(hooks.map((hook) => [hook, ROWS_OF_BOTH_TENANTS])));
  expect(rlsWarnings()).toEqual([]);
});

test.each(["runProdApp", "runWorkerApp"] as const)("%s at off warns once", async (process) => {
  await boots[process]("off", ADMIN_URL.replace(/\/[^/]+$/, `/${OFF_DB}`));
  expect(rlsWarnings()).toHaveLength(1);
});

// The test stack connects as the application role too, so its pool enforces the policies as in prod.
test.each(["factory", "enrich"])(
  "setupTestStack's anonymous %s hook sees them too",
  async (hook) => {
    const db = testStackHookDbs[hook];
    if (!db) throw new Error(`test stack never called the anonymousAccess ${hook} hook`);
    expect(await visibleNames(db)).toEqual(ROWS_OF_BOTH_TENANTS);
  },
);
