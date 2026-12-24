// runWorkerApp integration: boots the dedicated worker process against real Postgres + Redis,
// from its environment to its jobs, wired components, metrics port, heartbeat file and gates.

import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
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
  streamAllEventsByType,
} from "@cosmicdrift/kumiko-framework/event-store";
import {
  createNoopProvider,
  createPrometheusMeter,
} from "@cosmicdrift/kumiko-framework/observability";
import { createDistributedLock, getConsumerState } from "@cosmicdrift/kumiko-framework/pipeline";
import { waitFor, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-types/identifiers";
import { Redis } from "ioredis";
import * as z from "zod";
import { startWorkerHeartbeat } from "../boot/worker-heartbeat.ts";
import { makeDispatchSystemWrite } from "../extra-routes-deps.ts";
import type { RunWorkerAppOptions } from "../run-worker-app.ts";
import { bootSuite, pendingMigrationFiles, TENANT_ID } from "./boot-stage.ts";

const jobRuns: { note: string; temporal: string }[] = [];

const probeEntity = createEntity({
  name: "probe",
  fields: { note: createTextField({ personal: false, reason: "test_fixture", required: true }) },
  table: "worker_probes",
});

const workerProbeFeature = defineFeature("worker-probe", (r) => {
  r.entity(probeEntity);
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
    // Without the boot's polyfill every job of a worker fails on this global.
    handler: async (payload) => {
      jobRuns.push({
        note: z.object({ note: z.string() }).parse(payload).note,
        temporal: Temporal.Now.instant().toString(),
      });
    },
  });
});

// A per-instance MSP keys its cursor row by the instance id the worker resolved.
const perInstanceProbeFeature = defineFeature("worker-instance-probe", (r) => {
  r.multiStreamProjection({
    name: "echo",
    delivery: "per-instance",
    runIn: "worker",
    apply: { "worker-probe:event:never-emitted": async () => {} },
  });
});

const suite = bootSuite({
  entities: [probeEntity],
  tables: {
    tenant_secrets: tenantSecretsTable,
    read_mail_accounts: mailAccountsProjectionTable,
  },
});

const boot = (options: Partial<RunWorkerAppOptions> & { env?: Record<string, string> } = {}) =>
  suite.bootWorker({
    features: [workerProbeFeature],
    jobs: { queueNamePrefix: testRunQueueNamePrefix("test-worker") },
    ...options,
  });

const expectDriftAbort = async () => {
  const dir = await suite.tempDir(pendingMigrationFiles);
  await expect(boot({ migrations: { dir } })).rejects.toThrow(/Schema drift detected/);
};

describe("runWorkerApp", () => {
  test("runs an event-triggered job end to end, with Temporal defined", async () => {
    const worker = await boot();
    expect(worker.entrypoint.mode).toBe("worker");

    const note = `ping-${crypto.randomUUID()}`;
    const written = await makeDispatchSystemWrite(worker.entrypoint.dispatcher)({
      handlerQn: "worker-probe:write:ping",
      payload: { note },
      tenantId: TENANT_ID,
    });
    expect(written.isSuccess).toBe(true);

    const mine = () => jobRuns.filter((run) => run.note === note);
    await waitFor(() => mine().length > 0, { delays: Array(80).fill(100) });
    expect(mine()).toEqual([{ note, temporal: expect.stringMatching(/^\d{4}-.*Z$/) }]);
  });

  test("records one app.started event with instance id and version", async () => {
    await boot({
      env: {
        KUMIKO_INSTANCE_ID: "worker-app-started-probe",
        KUMIKO_APP_VERSION: "4.5.6",
        HOSTNAME: "ignored-pod",
      },
    });

    const events = await Array.fromAsync(streamAllEventsByType(suite.db, APP_INSTANCE_STREAM_TYPE));
    const mine = events.filter((e) => e.payload["instanceId"] === "worker-app-started-probe");
    expect(mine).toMatchObject([
      {
        type: APP_STARTED_EVENT_TYPE,
        tenantId: SYSTEM_TENANT_ID,
        payload: { version: "4.5.6" },
      },
    ]);
  });

  test("the dispatcher takes KUMIKO_INSTANCE_ID from envSource, like the API process", async () => {
    const instanceId = "worker-env-source-pod";
    await boot({
      features: [workerProbeFeature, perInstanceProbeFeature],
      env: { KUMIKO_INSTANCE_ID: instanceId },
    });

    const state = await getConsumerState(
      suite.db,
      "worker-instance-probe:projection:echo",
      instanceId,
    );
    expect(state?.instanceId).toBe(instanceId);
  });

  test("a pending migration aborts the boot", expectDriftAbort);

  // Dropping the suite database fails if this late abort leaves a pool open.
  test("the worker's config resolver gets appOverrides: an unknown key aborts", async () => {
    await expect(
      boot({
        includeBundled: true,
        allowPlaintextPii: "test: boot wiring focus, not PII crypto",
        appOverrides: { "worker-probe:config:nope": 1 },
      }),
    ).rejects.toThrow(/unknown config key/i);
  });
});

describe("wireComponents", () => {
  test("gets the boot dependencies and can register a shutdown hook", async () => {
    const seen: unknown[] = [];
    let hookRuns = 0;
    const worker = await boot({
      wireComponents: async (deps) => {
        seen.push({
          db: deps.db !== undefined,
          redis: deps.redis !== undefined,
          registry: deps.registry.features.has("worker-probe"),
          dispatchSystemWrite: typeof deps.dispatchSystemWrite,
          dispatchSystemQuery: typeof deps.dispatchSystemQuery,
        });
        deps.lifecycle.registerShutdownHook("test-component", async () => {
          hookRuns++;
        });
      },
    });
    expect(seen).toEqual([
      {
        db: true,
        redis: true,
        registry: true,
        dispatchSystemWrite: "function",
        dispatchSystemQuery: "function",
      },
    ]);

    await suite.stopNow(worker);
    expect(hookRuns).toBe(1);
  });

  test("that throws fails the boot and stops the worker it was given", async () => {
    let hookRuns = 0;
    await expect(
      boot({
        wireComponents: (deps) => {
          deps.lifecycle.registerShutdownHook("test-component", async () => {
            hookRuns++;
          });
          throw new Error("component refused to start");
        },
      }),
    ).rejects.toThrow("component refused to start");
    expect(hookRuns).toBe(1);
  });

  test("gets secrets, so an inbound mail supervisor can be mounted and stops cleanly", async () => {
    let supervisorStopped = false;
    let revealedSecret: string | undefined;
    const masterKey = { KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64") };
    const worker = await withEnv(masterKey, () =>
      boot({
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
          await secrets.set(TENANT_ID, "worker-test:credential", "imap-password");
          revealedSecret = (await secrets.get(TENANT_ID, "worker-test:credential"))?.reveal();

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
      }),
    );
    expect(revealedSecret).toBe("imap-password");

    await suite.stopNow(worker);
    expect(supervisorStopped).toBe(true);
  });
});

describe("metrics port", () => {
  test("serves /metrics token-protected and stops with the worker", async () => {
    const meter = createPrometheusMeter();
    meter.registerMetric({ name: "kumiko_worker_probe_total", type: "counter" });
    meter.counter("kumiko_worker_probe_total").inc(3);
    const worker = await boot({
      observability: { ...createNoopProvider(), meter },
      metrics: { port: 0, token: "scrape-token" },
    });
    const port = worker.metricsServer?.port;
    if (port === undefined) throw new Error("no metrics server started");
    const url = `http://127.0.0.1:${port}/metrics`;
    const scrape = () => fetch(url, { headers: { Authorization: "Bearer scrape-token" } });

    const ok = await scrape();
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Type")).toMatch(/openmetrics-text/);
    expect(await ok.text()).toContain("kumiko_worker_probe_total 3");
    expect((await fetch(url)).status).toBe(401);

    await suite.stopNow(worker);
    await expect(scrape()).rejects.toThrow();
  });

  test("already in use: the boot rejects before entrypoint.start() consumes anything", async () => {
    const queueNamePrefix = testRunQueueNamePrefix("test-worker-boot");
    const occupier = Bun.serve({ port: 0, fetch: () => new Response("busy") });
    const redis = new Redis(suite.baseEnv().REDIS_URL);
    try {
      await expect(
        boot({
          jobs: { queueNamePrefix },
          observability: { ...createNoopProvider(), meter: createPrometheusMeter() },
          metrics: { port: occupier.port ?? 0 },
        }),
      ).rejects.toThrow(/in use|EADDRINUSE/i);
      // The queues exist after boot (":meta"), but only start() enqueues the runOnBoot job.
      const keys = await redis.keys(`bull:${queueNamePrefix}*`);
      expect(keys.filter((key) => !key.endsWith(":meta"))).toEqual([]);
    } finally {
      await occupier.stop(true);
      redis.disconnect();
    }
  });
});

describe("worker heartbeat", () => {
  const heartbeatFile = async (files: Record<string, string> = {}) =>
    join(await suite.tempDir(files), "heartbeat");

  test("the file exists after boot and is gone after stop", async () => {
    const file = await heartbeatFile();
    await withEnv({ KUMIKO_WORKER_HEARTBEAT_FILE: file }, async () => {
      const worker = await boot();
      expect(await Bun.file(file).exists()).toBe(true);
      await suite.stopNow(worker);
    });
    expect(await Bun.file(file).exists()).toBe(false);
  });

  test.each<[string, Record<string, string>]>([
    ["leaves no file", {}],
    ["removes the stale file of a killed run", { heartbeat: "stale\n" }],
  ])("an aborted boot %s", async (_name, files) => {
    const file = await heartbeatFile(files);

    await withEnv({ KUMIKO_WORKER_HEARTBEAT_FILE: file }, expectDriftAbort);

    expect(await Bun.file(file).exists()).toBe(false);
  });

  test("the file is rewritten on every interval and an unwritable path only warns", async () => {
    const hooks: (() => Promise<void>)[] = [];
    const start = (file: string) =>
      startWorkerHeartbeat({
        file,
        intervalMs: 20,
        lifecycle: { registerShutdownHook: (_name, stop) => void hooks.push(stop) },
      });
    const file = await heartbeatFile();

    await start(file);
    const first = (await stat(file)).mtimeMs;
    await waitFor(async () => (await stat(file)).mtimeMs > first, { delays: Array(50).fill(20) });
    for (const stop of hooks.splice(0)) await stop();
    expect(await Bun.file(file).exists()).toBe(false);

    await start(join(file, "missing-dir", "heartbeat"));
    for (const stop of hooks) await stop();
  });
});
