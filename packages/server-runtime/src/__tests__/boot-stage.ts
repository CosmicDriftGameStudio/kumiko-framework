// Shared stage of the production boot integration tests: one throwaway database
// per suite, real Postgres + Redis, and boots whose handles stop after each test.

import { afterAll, afterEach, beforeAll } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { NO_ROUTE_MATCH_HEADER_NAME, requestContext } from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  createBooleanField,
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineEntityListHandler,
  defineFeature,
  type EntityDefinition,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { createArchivedStreamsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createEventConsumerStateTable,
  createProjectionStateTable,
} from "@cosmicdrift/kumiko-framework/pipeline";
import {
  freeLoopbackPort,
  readSseFrames,
  type SseFrame,
  waitFor,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeEnsureEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { type ProdAppHandle, type RunProdAppOptions, runProdApp } from "../run-prod-app.ts";
import { type RunWorkerAppOptions, runWorkerApp, type WorkerAppHandle } from "../run-worker-app.ts";

export const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;

export const widgetEntity = createEntity({
  name: "widget",
  fields: {
    name: createTextField({ personal: false, reason: "test_fixture", required: true }),
    active: createBooleanField({ default: true }),
  },
  table: "prod_widgets",
});

const anonymousProbe = {
  schema: z.object({}),
  access: { roles: ["anonymous"] },
  rateLimit: { per: "ip+handler", limit: 60, windowSeconds: 60 },
} as const;

export const widgetFeature = defineFeature("prod-probe", (r) => {
  r.entity(widgetEntity);
  r.queryHandler({ name: "ping", ...anonymousProbe, handler: async () => ({ pong: true }) });
  r.queryHandler({
    name: "ip-probe",
    ...anonymousProbe,
    handler: async () => ({ ip: requestContext.get()?.ip }),
  });
  r.queryHandler({
    name: "kms-probe",
    ...anonymousProbe,
    handler: async (_event, ctx) => ({ hasKms: ctx.services.kms !== undefined }),
  });
  // Echoes the acting user: proves dispatchSystemWrite passes Zod + access check as the target
  // tenant's SystemAdmin.
  r.writeHandler({
    name: "probe-write",
    schema: z.object({ note: z.string() }),
    access: { roles: ["SystemAdmin"] },
    handler: async (event) => ({
      isSuccess: true as const,
      data: { tenantSeen: event.user.tenantId, roles: event.user.roles },
    }),
  });
});

export const noteEntity = createEntity({
  name: "note",
  fields: {
    title: createTextField({
      personal: false,
      reason: "test_fixture",
      required: true,
      searchable: true,
    }),
  },
  table: "boot_probe_notes",
});

export const noteFeature = defineFeature("note-probe", (r) => {
  r.entity(noteEntity);
  const write = { access: { roles: ["SystemAdmin"] } };
  r.writeHandler(defineEntityCreateHandler("note", noteEntity, write));
  const read = { access: { roles: ["TenantAdmin"] } };
  r.queryHandler(defineEntityListHandler("note", noteEntity, read));
});

/** A migrations directory whose only migration was never applied: every boot on it must abort. */
export const pendingMigrationFiles = {
  "0001_pending.sql": `CREATE TABLE "never_created_table" ("id" uuid PRIMARY KEY);`,
  ".snapshot.json": JSON.stringify({
    version: 1,
    tables: [{ tableName: "never_created_table", columns: [] }],
  }),
};

type BootEnv = Readonly<Record<string, string | undefined>>;
type ProdBoot = Partial<RunProdAppOptions> & { readonly env?: BootEnv };
type WorkerBoot = Partial<RunWorkerAppOptions> & { readonly env?: BootEnv };

const bootDefaults = {
  rowLevelSecurity: "off",
  features: [],
  migrations: false,
} as const;
const prodDefaults = {
  ...bootDefaults,
  envSchema: composeEnvSchema({ features: [] }),
  autoListen: false,
} as const;

export type BootSuiteOptions = {
  readonly entities?: readonly EntityDefinition[];
  readonly tables?: Readonly<Record<string, unknown>>;
  readonly prepare?: (db: DbConnection) => Promise<void>;
};

/**
 * `bootProd`/`bootWorker` read the environment from process.env, the way a container does; with
 * `env` they get those values on top of the base ones as an explicit `envSource`.
 */
export function bootSuite({ entities = [], tables, prepare }: BootSuiteOptions = {}) {
  let testDb: TestDb | undefined;
  const running: { stop: () => Promise<void> }[] = [];
  const tempDirs: string[] = [];

  const liveDb = (): TestDb => {
    if (testDb === undefined) throw new Error("the suite database exists only inside a test");
    return testDb;
  };
  const baseEnv = () => ({
    DATABASE_URL: (process.env["TEST_DATABASE_URL"] ?? "").replace(
      /\/[^/]+$/,
      `/${liveDb().dbName}`,
    ),
    REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
    JWT_SECRET: "test-runprod-secret-32-chars-min!!",
    PORT: "0",
  });

  // The app is migrated before it boots, as `kumiko migrate apply` does in production.
  beforeAll(async () => {
    testDb = await createTestDb();
    await createArchivedStreamsTable(testDb.db);
    await createProjectionStateTable(testDb.db);
    await createEventConsumerStateTable(testDb.db);
    for (const entity of entities) await unsafeEnsureEntityTable(testDb.db, entity, entity.name);
    if (tables !== undefined) await unsafePushTables(testDb.db, tables);
    await prepare?.(testDb.db);
  });

  afterEach(async () => {
    for (const handle of running.splice(0)) await handle.stop();
    for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  afterAll(async () => {
    await testDb?.cleanup();
    testDb = undefined;
  });

  async function track<H extends { stop: () => Promise<void> }>(
    env: BootEnv | undefined,
    boot: (envSource: { envSource?: Record<string, string | undefined> }) => Promise<H>,
  ): Promise<H> {
    const bootEnv = { ...baseEnv(), PORT: String(await freeLoopbackPort()) };
    const handle = await (env === undefined
      ? withEnv(bootEnv, () => boot({}))
      : boot({ envSource: { ...bootEnv, ...env } }));
    running.push(handle);
    return handle;
  }

  return {
    get db(): DbConnection {
      return liveDb().db;
    },
    baseEnv,
    bootProd: ({ env, ...options }: ProdBoot = {}): Promise<ProdAppHandle> =>
      track(env, (source) => runProdApp({ ...prodDefaults, ...source, ...options })),
    bootWorker: ({ env, ...options }: WorkerBoot = {}): Promise<WorkerAppHandle> =>
      track(env, (source) => runWorkerApp({ ...bootDefaults, ...source, ...options })),
    /** Stops now and keeps the handle out of the clean-up after the test. */
    stopNow: async (handle: { stop: () => Promise<void> }): Promise<void> => {
      running.splice(0, running.length, ...running.filter((other) => other !== handle));
      await handle.stop();
    },
    tempDir: async (files: Readonly<Record<string, string>> = {}): Promise<string> => {
      const dir = await mkdtemp(join(tmpdir(), "kumiko-boot-"));
      tempDirs.push(dir);
      for (const [name, content] of Object.entries(files)) {
        await mkdir(dirname(join(dir, name)), { recursive: true });
        await writeFile(join(dir, name), content);
      }
      return dir;
    },
  };
}

/** Request through the outermost fetch handler, static fallback included. */
export const get = (app: ProdAppHandle, url: string, init?: RequestInit): Promise<Response> =>
  Promise.resolve(app.fetch(new Request(new URL(url, "http://test"), init)));

export async function seen(response: Response | Promise<Response>) {
  const answer = await response;
  return {
    status: answer.status,
    body: await answer.text(),
    leaksMarker: answer.headers.has(NO_ROUTE_MATCH_HEADER_NAME),
  };
}

export type Caller = {
  readonly id?: string;
  readonly tenantId?: TenantId;
  readonly roles?: readonly string[];
};

export const tokenOf = (app: ProdAppHandle, caller: Caller = {}): Promise<string> =>
  app.entrypoint.jwt.sign({ id: "boot-user", tenantId: TENANT_ID, roles: ["User"], ...caller });

/** /api/write or /api/query; `caller: "anonymous"` sends no token. */
export async function call(
  app: ProdAppHandle,
  route: "write" | "query",
  type: string,
  payload: Record<string, unknown> = {},
  caller: Caller | "anonymous" = {},
  headers: Record<string, string> = {},
): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> {
  const authorization: Record<string, string> =
    caller === "anonymous" ? {} : { Authorization: `Bearer ${await tokenOf(app, caller)}` };
  const response = await app.entrypoint.app.fetch(
    new Request(`http://test/api/${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authorization, ...headers },
      body: JSON.stringify({ type, payload }),
    }),
  );
  return { status: response.status, body: await response.json() };
}

/**
 * Frames a TenantAdmin's SSE client reads until one matches. Pub/Sub does not buffer for a
 * subscriber whose psubscribe ack has not landed yet, so `write` repeats until then.
 */
export async function sseFramesAfter(
  app: ProdAppHandle,
  write: () => Promise<void>,
  until: (frame: SseFrame) => boolean = (frame) => frame.event !== undefined,
): Promise<readonly SseFrame[]> {
  const token = await tokenOf(app, { id: "sse-listener", roles: ["TenantAdmin"] });
  const response = await app.entrypoint.app.fetch(
    new Request("http://test/api/sse", { headers: { Authorization: `Bearer ${token}` } }),
  );
  if (response.status !== 200) throw new Error(`SSE connect answered ${response.status}`);
  const reads: { frames?: readonly SseFrame[]; error?: unknown }[] = [];
  void readSseFrames(response, { until }).then(
    (frames) => reads.push({ frames }),
    (error: unknown) => reads.push({ error }),
  );
  await waitFor(
    async () => {
      await write();
      return reads.length > 0;
    },
    { delays: Array(80).fill(100) },
  );
  const [read] = reads;
  if (!read?.frames) throw new Error("no SSE frame reached the client", { cause: read?.error });
  return read.frames;
}
