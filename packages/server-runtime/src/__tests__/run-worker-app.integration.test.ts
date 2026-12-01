// runWorkerApp integration: boots the dedicated worker process against
// real Postgres + Redis. Proves:
//   - ensureTemporalPolyfill ran BEFORE the job executed (the bug that cost
//     real time — without the polyfill, every job in the worker fails with
//     "Temporal is not defined")
//   - event-triggered jobs run end-to-end (afterCommit → BullMQ → handler)
//   - the schema-drift gate aborts the boot on pending migrations
//   - wireComponents gets db/redis/registry/dispatchSystemWrite/lifecycle
//     and can register its own shutdown hooks

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createInboundMailSupervisor,
  mailAccountsProjectionTable,
} from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";
import {
  createSecretsFeature,
  requireSecretsContext,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createDbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  emitEvent,
  SYSTEM_USER_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  APP_INSTANCE_STREAM_TYPE,
  APP_STARTED_EVENT_TYPE,
  createArchivedStreamsTable,
  createEventsTable,
  streamAllEventsByType,
} from "@cosmicdrift/kumiko-framework/event-store";
import {
  createNoopProvider,
  createPrometheusMeter,
} from "@cosmicdrift/kumiko-framework/observability";
import {
  createDistributedLock,
  createEventConsumerStateTable,
  createProjectionStateTable,
  getConsumerState,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { waitFor, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import {
  testRunQueueNamePrefix,
  unsafeEnsureEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-types/identifiers";
import { Redis } from "ioredis";
import * as z from "zod";
import { startWorkerHeartbeat } from "../boot/worker-heartbeat.ts";
import { makeDispatchSystemWrite } from "../extra-routes-deps.ts";
import { runWorkerApp, type WorkerAppHandle } from "../run-worker-app.ts";

const bootJobQueuePrefix = testRunQueueNamePrefix("test-worker-boot");

const jobRuns: Array<{ note: string; temporalWasDefined: boolean }> = [];

const workerProbeEntity = createEntity({
  name: "probe",
  fields: { note: createTextField({ personal: false, reason: "test_fixture", required: true }) },
  table: "worker_probes",
});

const workerProbeFeature = defineFeature("worker-probe", (r) => {
  r.entity(workerProbeEntity);
  const pinged = r.defineEvent("pinged", z.object({ note: z.string() }), { piiFields: "none" });
  r.writeHandler({
    name: "ping",
    schema: z.object({ note: z.string() }),
    access: { roles: ["SystemAdmin"] },
    handler: async (event, ctx) => {
      await emitEvent(ctx, pinged, {
        aggregateId: crypto.randomUUID(),
        expectedVersion: 0,
        aggregateType: "probe-ping",
        payload: { note: event.payload.note },
      });
      return { isSuccess: true as const, data: { note: event.payload.note } };
    },
  });
  // The job's only purpose: prove Temporal is already defined by the time
  // the handler runs. Before, there was no framework-side boot path for this
  // — apps had to rebuild the polyfill call by hand and forgot it.
  r.job({
    name: "boot-probe",
    trigger: { manual: true },
    runIn: "worker",
    runOnBoot: true,
    handler: async () => {},
  });
  r.job({
    name: "record-ping",
    trigger: { on: "pinged" },
    runIn: "worker",
    handler: async (payload) => {
      const temporalWasDefined =
        typeof (globalThis as { Temporal?: unknown }).Temporal === "object";
      // Touches the global directly — throws "Temporal is not defined" if the
      // polyfill never ran, which is the exact failure mode.
      Temporal.Now.instant();
      jobRuns.push({
        note: (payload as { note: string }).note,
        temporalWasDefined,
      });
    },
  });
});

// A per-instance MSP keys its cursor row by the dispatcher's instance id, which makes
// the id the worker resolved observable in kumiko_event_consumers.
const perInstanceProbeFeature = defineFeature("worker-instance-probe", (r) => {
  r.multiStreamProjection({
    name: "echo",
    delivery: "per-instance",
    runIn: "worker",
    apply: { "worker-probe:event:never-emitted": async () => {} },
  });
});

const TENANT_ID = "00000000-0000-4000-8000-000000000002";
const TEST_DB = `kumiko_runworker_${Date.now().toString(36)}`;
const ADMIN_URL = process.env["TEST_DATABASE_URL"] ?? "";

const tempDirs: string[] = [];
let handles: WorkerAppHandle[] = [];

beforeAll(async () => {
  if (!ADMIN_URL) throw new Error("TEST_DATABASE_URL must be set");
  const adminClient = new Bun.SQL(ADMIN_URL.replace(/\/[^/]+$/, "/postgres"));
  try {
    await adminClient.unsafe(`CREATE DATABASE "${TEST_DB}"`);
  } finally {
    await adminClient.close();
  }
  const url = ADMIN_URL.replace(/\/[^/]+$/, `/${TEST_DB}`);
  const { db, close } = createDbConnection({ url, rowLevelSecurity: "off" });
  try {
    await createEventsTable(db);
    await createArchivedStreamsTable(db);
    await createProjectionStateTable(db);
    await createEventConsumerStateTable(db);
    await unsafeEnsureEntityTable(db, workerProbeEntity, "probe");
    await unsafePushTables(db, {
      tenant_secrets: tenantSecretsTable,
      read_mail_accounts: mailAccountsProjectionTable,
    });
  } finally {
    await close();
  }
});

afterEach(async () => {
  for (const handle of handles) {
    await handle.stop();
  }
  handles = [];
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true });
  }
  tempDirs.length = 0;
  jobRuns.length = 0;
});

async function boot(extra?: Partial<Parameters<typeof runWorkerApp>[0]>): Promise<WorkerAppHandle> {
  const originalDbUrl = process.env["DATABASE_URL"];
  process.env["DATABASE_URL"] = ADMIN_URL.replace(/\/[^/]+$/, `/${TEST_DB}`);
  process.env["REDIS_URL"] = process.env["REDIS_URL"] ?? "redis://localhost:16379";
  process.env["JWT_SECRET"] = "test-runworker-secret-32-chars-min!!";
  try {
    const handle = await runWorkerApp({
      rowLevelSecurity: "off",
      features: [workerProbeFeature],
      migrations: false,
      jobs: { queueNamePrefix: testRunQueueNamePrefix("test-worker") },
      ...(extra ?? {}),
    });
    handles.push(handle);
    return handle;
  } finally {
    if (originalDbUrl !== undefined) process.env["DATABASE_URL"] = originalDbUrl;
    else delete process.env["DATABASE_URL"];
  }
}

async function pollFor<T>(probe: () => T | undefined): Promise<T> {
  let result: T | undefined;
  await waitFor(
    () => {
      result = probe();
      return result !== undefined;
    },
    { delays: Array(80).fill(100) },
  );
  if (result === undefined) throw new Error("pollFor: timeout");
  return result;
}

describe("runWorkerApp", () => {
  test("boots against real Postgres/Redis — mode is worker, dispatcher available", async () => {
    const handle = await boot();
    expect(handle.entrypoint.mode).toBe("worker");
    expect(handle.entrypoint.dispatcher).toBeDefined();
  });

  test("records one app.started event under the system tenant with instance id and version", async () => {
    const dbUrl = ADMIN_URL.replace(/\/[^/]+$/, `/${TEST_DB}`);
    await boot({
      envSource: {
        DATABASE_URL: dbUrl,
        REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
        JWT_SECRET: "test-runworker-secret-32-chars-min!!",
        KUMIKO_INSTANCE_ID: "worker-app-started-probe",
        KUMIKO_APP_VERSION: "4.5.6",
        HOSTNAME: "ignored-pod",
      },
    });

    const { db, close } = createDbConnection({ url: dbUrl, rowLevelSecurity: "off" });
    try {
      const events = await Array.fromAsync(streamAllEventsByType(db, APP_INSTANCE_STREAM_TYPE));
      const mine = events.filter(
        (event) =>
          event.type === APP_STARTED_EVENT_TYPE &&
          event.payload["instanceId"] === "worker-app-started-probe",
      );
      expect(mine).toHaveLength(1);
      expect(mine[0]?.tenantId).toBe(SYSTEM_TENANT_ID);
      expect(mine[0]?.payload).toMatchObject({ version: "4.5.6" });
    } finally {
      await close();
    }
  });

  test("the worker dispatcher takes KUMIKO_INSTANCE_ID from envSource, like the API process", async () => {
    const dbUrl = ADMIN_URL.replace(/\/[^/]+$/, `/${TEST_DB}`);
    await boot({
      features: [workerProbeFeature, perInstanceProbeFeature],
      envSource: {
        DATABASE_URL: dbUrl,
        REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
        JWT_SECRET: "test-runworker-secret-32-chars-min!!",
        KUMIKO_INSTANCE_ID: "worker-env-source-pod",
      },
    });

    const { db, close } = createDbConnection({ url: dbUrl, rowLevelSecurity: "off" });
    try {
      const state = await getConsumerState(
        db,
        "worker-instance-probe:projection:echo",
        "worker-env-source-pod",
      );
      expect(state?.instanceId).toBe("worker-env-source-pod");
    } finally {
      await close();
    }
  });

  test("event-triggered job runs end-to-end with Temporal already defined", async () => {
    const handle = await boot();
    const dispatchSystemWrite = makeDispatchSystemWrite(handle.entrypoint.dispatcher);

    const result = await dispatchSystemWrite({
      handlerQn: "worker-probe:write:ping",
      payload: { note: "hello-from-worker" },
      tenantId: TENANT_ID as import("@cosmicdrift/kumiko-framework/engine").TenantId,
    });
    expect(result.isSuccess).toBe(true);

    const run = await pollFor(() => jobRuns.find((r) => r.note === "hello-from-worker"));
    expect(run.temporalWasDefined).toBe(true);
  });

  test("wireComponents receives db/redis/registry/dispatchSystemWrite/dispatchSystemQuery/lifecycle and can register a shutdown hook", async () => {
    let seenDeps: {
      db: boolean;
      redis: boolean;
      registry: boolean;
      dispatchSystemWrite: boolean;
      dispatchSystemQuery: boolean;
    } | null = null;
    let shutdownHookRan = false;

    const handle = await boot({
      wireComponents: async (deps) => {
        seenDeps = {
          db: deps.db !== undefined,
          redis: deps.redis !== undefined,
          registry: deps.registry.features.has("worker-probe"),
          dispatchSystemWrite: typeof deps.dispatchSystemWrite === "function",
          dispatchSystemQuery: typeof deps.dispatchSystemQuery === "function",
        };
        deps.lifecycle.registerShutdownHook("test-component", async () => {
          shutdownHookRan = true;
        });
      },
    });

    expect(seenDeps!).toEqual({
      db: true,
      redis: true,
      registry: true,
      dispatchSystemWrite: true,
      dispatchSystemQuery: true,
    });

    await handle.stop();
    handles = handles.filter((h) => h !== handle);
    expect(shutdownHookRan).toBe(true);
  });

  test("wireComponents gets ctx.secrets, so createInboundMailSupervisor can be mounted and stops cleanly", async () => {
    const originalMasterKey = process.env["KUMIKO_SECRETS_MASTER_KEY_V1"];
    process.env["KUMIKO_SECRETS_MASTER_KEY_V1"] = randomBytes(32).toString("base64");
    let supervisorStopped = false;
    let revealedSecret: string | undefined;
    try {
      const handle = await boot({
        features: [workerProbeFeature, createSecretsFeature()],
        wireComponents: async (deps) => {
          if (!deps.secrets) throw new Error("worker wire deps carry no secrets");
          const providerCtx = {
            registry: deps.registry,
            secrets: deps.secrets,
            auditUserId: SYSTEM_USER_ID,
          };
          // The path the IMAP provider takes to read an account credential.
          const secrets = requireSecretsContext(providerCtx, "run-worker-app-test");
          await secrets.set(TENANT_ID as TenantId, "worker-test:credential", "imap-password");
          revealedSecret = (
            await secrets.get(TENANT_ID as TenantId, "worker-test:credential")
          )?.reveal();

          const supervisor = createInboundMailSupervisor({
            lock: createDistributedLock(deps.redis, "test-watch-lease:"),
            providerCtx,
            db: deps.db,
            dispatchWrite: ({ handlerQn, payload, tenantId }) =>
              deps.dispatchSystemWrite({ handlerQn, payload, tenantId: tenantId as TenantId }),
          });
          await supervisor.start();
          deps.lifecycle.registerShutdownHook("inbound-mail-supervisor", async () => {
            await supervisor.stop();
            supervisorStopped = true;
          });
        },
      });
      expect(revealedSecret).toBe("imap-password");

      await handle.stop();
      handles = handles.filter((h) => h !== handle);
      expect(supervisorStopped).toBe(true);
    } finally {
      if (originalMasterKey !== undefined) {
        process.env["KUMIKO_SECRETS_MASTER_KEY_V1"] = originalMasterKey;
      } else {
        delete process.env["KUMIKO_SECRETS_MASTER_KEY_V1"];
      }
    }
  });

  test("metrics: the worker serves /metrics on its own port, token-protected, and stops with the worker", async () => {
    const meter = createPrometheusMeter();
    meter.registerMetric({ name: "kumiko_worker_probe_total", type: "counter" });
    meter.counter("kumiko_worker_probe_total").inc(3);

    const handle = await boot({
      observability: { ...createNoopProvider(), meter },
      metrics: { port: 0, token: "scrape-token" },
    });
    const port = handle.metricsServer?.port;
    if (port === undefined) throw new Error("no metrics server started");
    const url = `http://127.0.0.1:${port}/metrics`;

    const ok = await fetch(url, { headers: { Authorization: "Bearer scrape-token" } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Type")).toMatch(/openmetrics-text/);
    expect(await ok.text()).toContain("kumiko_worker_probe_total 3");
    expect((await fetch(url)).status).toBe(401);

    await handle.stop();
    handles = handles.filter((h) => h !== handle);
    await expect(
      fetch(url, { headers: { Authorization: "Bearer scrape-token" } }),
    ).rejects.toThrow();
  });

  test("metrics port already in use: the boot rejects before entrypoint.start() consumes anything", async () => {
    const occupier = Bun.serve({ port: 0, fetch: () => new Response("busy") });
    const redis = new Redis(process.env["REDIS_URL"] ?? "redis://localhost:16379");
    try {
      await expect(
        boot({
          jobs: { queueNamePrefix: bootJobQueuePrefix },
          observability: { ...createNoopProvider(), meter: createPrometheusMeter() },
          metrics: { port: occupier.port ?? 0 },
        }),
      ).rejects.toThrow(/in use|EADDRINUSE/i);
      // The queues exist after boot (":meta"), but only start() enqueues the runOnBoot job.
      const keys = await redis.keys(`bull:${bootJobQueuePrefix}*`);
      expect(keys.filter((key) => !key.endsWith(":meta"))).toEqual([]);
    } finally {
      await occupier.stop(true);
      redis.disconnect();
    }
  });

  test("appOverrides reach the worker's config resolver: an unknown key aborts the boot", async () => {
    await expect(
      boot({
        includeBundled: true,
        allowPlaintextPii: "test: boot wiring focus, not PII crypto",
        appOverrides: { "worker-probe:config:nope": 1 },
      }),
    ).rejects.toThrow(/unknown config key/i);
  });

  test("Schema-Drift-Gate: pending migration aborts the boot before anything else initializes", async () => {
    const driftDir = await mkdtemp(join(tmpdir(), "kumiko-worker-drift-boot-"));
    tempDirs.push(driftDir);
    await writeFile(
      join(driftDir, "0001_pending.sql"),
      `CREATE TABLE "worker_never_created_table" ("id" uuid PRIMARY KEY);`,
    );
    await writeFile(
      join(driftDir, ".snapshot.json"),
      JSON.stringify({
        version: 1,
        tables: [{ tableName: "worker_never_created_table", columns: [] }],
      }),
    );

    await expect(boot({ migrations: { dir: driftDir } })).rejects.toThrow(/Schema drift detected/);
  });
});

describe("worker heartbeat", () => {
  async function withHeartbeatFile<T>(run: (file: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), "kumiko-worker-heartbeat-"));
    tempDirs.push(dir);
    const file = join(dir, "heartbeat");
    return withEnv({ KUMIKO_WORKER_HEARTBEAT_FILE: file }, () => run(file));
  }

  test("the file exists after boot and is gone after stop", async () => {
    await withHeartbeatFile(async (file) => {
      const handle = await boot();
      expect(await Bun.file(file).exists()).toBe(true);
      await handle.stop();
      handles = handles.filter((h) => h !== handle);
      expect(await Bun.file(file).exists()).toBe(false);
    });
  });

  test("an aborted boot (schema drift) leaves no file", async () => {
    await withHeartbeatFile(async (file) => {
      const driftDir = await mkdtemp(join(tmpdir(), "kumiko-worker-heartbeat-drift-"));
      tempDirs.push(driftDir);
      await writeFile(
        join(driftDir, "0001_pending.sql"),
        `CREATE TABLE "worker_never_created_table" ("id" uuid PRIMARY KEY);`,
      );
      await writeFile(
        join(driftDir, ".snapshot.json"),
        JSON.stringify({
          version: 1,
          tables: [{ tableName: "worker_never_created_table", columns: [] }],
        }),
      );
      await expect(boot({ migrations: { dir: driftDir } })).rejects.toThrow(
        /Schema drift detected/,
      );
      expect(await Bun.file(file).exists()).toBe(false);
    });
  });

  test("a stale file from a killed run is gone when the boot fails", async () => {
    await withHeartbeatFile(async (file) => {
      await writeFile(file, "stale\n");
      const driftDir = await mkdtemp(join(tmpdir(), "kumiko-worker-heartbeat-stale-"));
      tempDirs.push(driftDir);
      await writeFile(
        join(driftDir, "0001_pending.sql"),
        `CREATE TABLE "worker_never_created_table" ("id" uuid PRIMARY KEY);`,
      );
      await writeFile(
        join(driftDir, ".snapshot.json"),
        JSON.stringify({
          version: 1,
          tables: [{ tableName: "worker_never_created_table", columns: [] }],
        }),
      );
      await expect(boot({ migrations: { dir: driftDir } })).rejects.toThrow(
        /Schema drift detected/,
      );
      expect(await Bun.file(file).exists()).toBe(false);
    });
  });

  test("the file is rewritten on every interval and an unwritable path only warns", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kumiko-worker-heartbeat-timer-"));
    tempDirs.push(dir);
    const file = join(dir, "heartbeat");
    const hooks: Array<() => Promise<void>> = [];
    await startWorkerHeartbeat({
      file,
      intervalMs: 20,
      lifecycle: { registerShutdownHook: (_name, fn) => void hooks.push(fn) },
    });
    const first = (await stat(file)).mtimeMs;
    await waitFor(async () => (await stat(file)).mtimeMs > first, {
      delays: Array(50).fill(20),
    });
    for (const stop of hooks) await stop();
    expect(await Bun.file(file).exists()).toBe(false);

    await startWorkerHeartbeat({
      file: join(dir, "missing-dir", "heartbeat"),
      intervalMs: 20,
      lifecycle: { registerShutdownHook: (_name, fn) => void hooks.push(fn) },
    });
    for (const stop of hooks) await stop();
  });
});
