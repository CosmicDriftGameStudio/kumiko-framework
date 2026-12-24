// runProdApp integration: boots the complete production chain with real Postgres + Redis and
// proves that what an app passes in reaches the running server. Static files and boot options
// have their own files.

import { describe, expect, test } from "bun:test";
import {
  createRedisSseBroker,
  ExtraRouteRejection,
  isRedisSseBroker,
  type SseEvent,
  signatureRoute,
} from "@cosmicdrift/kumiko-framework/api";
import { InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  APP_INSTANCE_STREAM_TYPE,
  APP_STARTED_EVENT_TYPE,
  streamAllEventsByType,
} from "@cosmicdrift/kumiko-framework/event-store";
import {
  createNoopProvider,
  createPrometheusMeter,
} from "@cosmicdrift/kumiko-framework/observability";
import { getConsumerState } from "@cosmicdrift/kumiko-framework/pipeline";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { waitFor, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-types/identifiers";
import { Queue } from "bullmq";
import * as z from "zod";
import type { SystemWireDeps } from "../extra-routes-deps.ts";
import type { ProdAppHandle, RunProdAppOptions } from "../run-prod-app.ts";
import { bootSuite, call, get, TENANT_ID, widgetEntity, widgetFeature } from "./boot-stage.ts";

// The write appends an event; the MSP projects it asynchronously into prod_probe_pings.
const pingFeature = defineFeature("ping-probe", (r) => {
  const pinged = r.defineEvent("pinged", z.object({ note: z.string() }), { piiFields: "none" });
  r.writeHandler({
    name: "append",
    schema: z.object({ aggregateId: z.string(), note: z.string() }),
    access: { roles: ["SystemAdmin"] },
    handler: async ({ payload }, ctx) => {
      // This test feature does not augment the event type map, so the typed append narrows to never.
      await ctx.events.unsafeAppend({
        aggregateId: payload.aggregateId,
        blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
        aggregateType: "probe",
        type: pinged.name,
        payload: { note: payload.note },
      });
      return { isSuccess: true as const, data: { ok: true as const } };
    },
  });
  r.multiStreamProjection({
    name: "pings",
    apply: {
      [pinged.name]: async (event, tx) => {
        await asRawClient(tx).unsafe(
          `INSERT INTO prod_probe_pings (aggregate_id, note) VALUES ($1, $2)`,
          [event.aggregateId, event.payload["note"]],
        );
      },
    },
  });
});

const suite = bootSuite({
  entities: [widgetEntity],
  prepare: async (db) => {
    await asRawClient(db).unsafe(
      `CREATE TABLE prod_probe_pings (aggregate_id UUID PRIMARY KEY, note TEXT NOT NULL)`,
    );
  },
});

const boot = (options: Parameters<typeof suite.bootProd>[0] = {}) =>
  suite.bootProd({ features: [widgetFeature], ...options });

const anonymousAccess = { defaultTenantId: TENANT_ID };
const healthOf = async (app: ProdAppHandle) => (await get(app, "/health")).status;
const ping = (app: ProdAppHandle) => call(app, "query", "prod-probe:query:ping", {}, "anonymous");

function urlOf(app: ProdAppHandle, path: string): string {
  if (app.server?.port === undefined) throw new Error("expected the app to listen");
  return `http://127.0.0.1:${app.server.port}${path}`;
}

const present = (deps: { db: unknown; redis: unknown; registry: unknown }) => ({
  db: deps.db !== undefined,
  redis: deps.redis !== undefined,
  registry: deps.registry !== undefined,
});
const allPresent = { db: true, redis: true, registry: true };

describe("boot", () => {
  test("a second boot against the same database is idempotent", async () => {
    expect(await healthOf(await boot())).toBe(200);
    expect(await healthOf(await boot())).toBe(200);
  });

  test("an unrecognized KUMIKO_DRY_RUN_ENV warns and boots normally", async () => {
    const originalWarn = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(" "));
    try {
      const app = await withEnv({ KUMIKO_DRY_RUN_ENV: "not-a-real-mode" }, () => boot());
      expect(await healthOf(app)).toBe(200);
      expect(warnings).toContainEqual(
        expect.stringMatching(/KUMIKO_DRY_RUN_ENV="not-a-real-mode".*unrecognized/s),
      );
    } finally {
      console.warn = originalWarn;
    }
  });

  test("aborts with a Redis message when Redis never becomes ready", async () => {
    await expect(
      suite.bootProd({
        features: [widgetFeature],
        env: { REDIS_URL: "redis://127.0.0.1:1" },
        redisReadyTimeoutMs: 50,
      }),
    ).rejects.toThrow(/Redis not ready within 50ms/);
  });

  test("each boot appends its own app.started event under the system tenant", async () => {
    const startedEvents = async () => {
      const events = await Array.fromAsync(
        streamAllEventsByType(suite.db, APP_INSTANCE_STREAM_TYPE),
      );
      return events.filter((event) => event.type === APP_STARTED_EVENT_TYPE);
    };
    const versioned = {
      KUMIKO_APP_VERSION: "1.2.3",
      KUMIKO_GIT_COMMIT: "abc1234",
      HOSTNAME: "pod-a",
    };
    const before = (await startedEvents()).length;

    for (const env of [versioned, versioned, { HOSTNAME: "pod-b" }]) {
      await suite.stopNow(await suite.bootProd({ env }));
    }

    const added = (await startedEvents()).slice(before);
    expect(added.map(({ tenantId, payload }) => ({ tenantId, payload }))).toEqual([
      ...[1, 2].map(() => ({
        tenantId: SYSTEM_TENANT_ID,
        payload: {
          version: "1.2.3",
          commit: "abc1234",
          instanceId: "pod-a",
          startedAt: expect.any(String),
        },
      })),
      // A missing version is recorded as such, a missing commit not at all.
      {
        tenantId: SYSTEM_TENANT_ID,
        payload: { version: "unknown", instanceId: "pod-b", startedAt: expect.any(String) },
      },
    ]);
    expect(new Set(added.map((event) => event.aggregateId)).size).toBe(3);
  });
});

describe("extraRoutes", () => {
  test("entry:anonymous mounts custom HTTP routes", async () => {
    const feed = '<?xml version="1.0"?><probe ok="true" />';
    const app = await boot({
      extraRoutes: [
        {
          method: "GET",
          path: "/feed.xml",
          entry: "anonymous",
          handler: (c) => c.body(feed, 200, { "content-type": "application/rss+xml" }),
        },
      ],
    });

    const response = await get(app, "/feed.xml");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/rss+xml");
    expect(await response.text()).toBe(feed);
  });

  test("deps.clientIp is the socket address, never a spoofed X-Forwarded-For", async () => {
    const app = await boot({
      extraRoutes: [
        {
          method: "GET",
          path: "/client-ip",
          entry: "anonymous",
          handler: (c, deps) => c.body(deps.clientIp, 200),
        },
      ],
    });
    const spoofed = () =>
      new Request("http://test/client-ip", { headers: { "x-forwarded-for": "1.2.3.4" } });

    expect(await (await app.fetch(spoofed(), "198.51.100.7")).text()).toBe("198.51.100.7");
    expect(await (await app.fetch(spoofed())).text()).toBe("unknown");
  });

  // The path of provider webhooks: verify() replaces the JWT, the write runs as a system user.
  test("entry:signature writes as the tenant's SystemAdmin, only once verified", async () => {
    const registrySawProbe: boolean[] = [];
    const app = await boot({
      extraRoutes: [
        signatureRoute({
          method: "POST",
          path: "/webhook-probe",
          entry: "signature",
          verify: async (req) => {
            if (req.headers["x-probe-signature"] !== "test-secret") {
              throw new ExtraRouteRejection(401, { error: "bad-signature" });
            }
          },
          handler: async (c, _verified, deps) => {
            registrySawProbe.push(deps.registry.features.has("prod-probe"));
            const result = await deps.dispatchSystemWrite({
              handlerQn: "prod-probe:write:probe-write",
              payload: { note: "from-webhook" },
              tenantId: TENANT_ID,
            });
            return c.json(result);
          },
        }),
      ],
    });
    const post = (signature: string) =>
      get(app, "/webhook-probe", { method: "POST", headers: { "x-probe-signature": signature } });

    const rejected = await post("wrong");
    expect(rejected.status).toBe(401);
    expect(await rejected.json()).toMatchObject({ error: "bad-signature" });
    expect(registrySawProbe).toEqual([]);

    const accepted = await post("test-secret");
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({
      isSuccess: true,
      data: { tenantSeen: TENANT_ID, roles: expect.arrayContaining(["SystemAdmin"]) },
    });
    expect(registrySawProbe).toEqual([true]);
  });
});

describe("request context", () => {
  test("anonymousAccess reaches the auth middleware, as a value and as a factory", async () => {
    const pong = { status: 200, body: { data: { pong: true } } };
    expect(await ping(await boot({ anonymousAccess }))).toMatchObject(pong);

    let seenDeps: unknown;
    const viaFactory = await boot({
      anonymousAccess: (deps) => {
        seenDeps = present(deps);
        return anonymousAccess;
      },
    });
    expect(seenDeps).toEqual(allPresent);
    expect(await ping(viaFactory)).toMatchObject(pong);
  });

  test("an extraContext factory runs once at boot, with db, redis and registry", async () => {
    const calls: unknown[] = [];
    const app = await boot({
      extraContext: (deps) => {
        calls.push(present(deps));
        return { _appCustomKey: "from-factory" };
      },
    });

    expect(calls).toEqual([allPresent]);
    expect(await healthOf(app)).toBe(200);
  });

  test("the kms option reaches the handler; without it there is none", async () => {
    const hasKms = (app: ProdAppHandle) =>
      call(app, "query", "prod-probe:query:kms-probe", {}, "anonymous");

    expect(
      await hasKms(await boot({ kms: new InMemoryKmsAdapter(), anonymousAccess })),
    ).toMatchObject({ status: 200, body: { data: { hasKms: true } } });
    expect(await hasKms(await boot({ anonymousAccess }))).toMatchObject({
      status: 200,
      body: { data: { hasKms: false } },
    });
  });
});

// The other tests call the fetch handler and never pass Bun.serve's TCP socket.
describe("real socket", () => {
  test("a loopback connection resolves to the actual socket address, not 'unknown'", async () => {
    const app = await boot({ autoListen: true, anonymousAccess });

    const response = await fetch(urlOf(app, "/api/query"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "prod-probe:query:ip-probe", payload: {} }),
    });
    expect(response.status).toBe(200);
    // Bare "127.0.0.1" or the IPv4-mapped "::ffff:127.0.0.1": that depends on the platform's
    // dual-stack listener, not on the code under test.
    expect(await response.json()).toMatchObject({
      data: { ip: expect.stringMatching(/^(::ffff:)?127\.0\.0\.1$/) },
    });
  });

  test("stop() closes HTTP before the job drain starts", async () => {
    const app = await boot({ autoListen: true, signals: false });
    // connection: close keeps a pooled keep-alive socket from skewing the probe
    const probe = () => fetch(urlOf(app, "/health"), { headers: { connection: "close" } });
    expect((await probe()).status).toBe(200);
    const url = urlOf(app, "/health");

    const whileDraining: Promise<"accepted" | "refused">[] = [];
    app.entrypoint.lifecycle.onStateChange((_from, to) => {
      if (to !== "draining") return;
      whileDraining.push(
        fetch(url, { headers: { connection: "close" } }).then(
          () => "accepted" as const,
          () => "refused" as const,
        ),
      );
    });
    await suite.stopNow(app);

    expect(await Promise.all(whileDraining)).toEqual(["refused"]);
  });

  test("a WebSocket upgrade refused without a session still carries nosniff", async () => {
    const wsProbeFeature = defineFeature("ws-probe", (r) => {
      r.webSocketRoute({ path: "/api/ws/probe", connect: () => ({}) });
    });
    const app = await boot({
      features: [widgetFeature, wsProbeFeature],
      autoListen: true,
      anonymousAccess,
    });

    const response = await fetch(urlOf(app, "/api/ws/probe"), {
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": Buffer.alloc(16, 7).toString("base64"),
      },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

// A single container has no other process that would apply multiStreamProjections.
describe("local event dispatcher", () => {
  const every100ms = { delays: Array(50).fill(100) };

  test.each([
    ["on its poll timer", 50],
    ["woken by LISTEN, long before the poll timer", 60_000],
  ])("applies an MSP %s and moves its cursor", async (_name, pollIntervalMs) => {
    const wired: SystemWireDeps[] = [];
    const app = await boot({
      features: [pingFeature],
      eventDispatcher: { pollIntervalMs },
      wire: (deps) => {
        wired.push(deps);
      },
    });
    expect(app.entrypoint.eventDispatcher).not.toBeUndefined();

    const cursor = async () => {
      const state = await getConsumerState(suite.db, "ping-probe:projection:pings");
      return state?.lastProcessedEventId ?? 0n;
    };
    const cursorBefore = await cursor();
    const aggregateId = crypto.randomUUID();
    const written = await wired[0]?.dispatchSystemWrite({
      handlerQn: "ping-probe:write:append",
      payload: { aggregateId, note: "dispatched" },
      tenantId: TENANT_ID,
    });
    expect(written).toMatchObject({ isSuccess: true });

    const notes = async () => {
      const rows = await asRawClient(suite.db).unsafe(
        `SELECT note FROM prod_probe_pings WHERE aggregate_id = $1`,
        [aggregateId],
      );
      return [...rows];
    };
    // Other boots leave events behind too, so a moved cursor alone does not mean this one arrived.
    await waitFor(
      async () => (await notes()).length > 0 && (await cursor()) > cursorBefore,
      every100ms,
    );
    expect(await notes()).toEqual([{ note: "dispatched" }]);
  });

  test("eventDispatcher.disabled builds none", async () => {
    const app = await boot({ eventDispatcher: { disabled: true } });

    expect(app.entrypoint.eventDispatcher).toBeUndefined();
  });
});

describe("job lanes", () => {
  // The lane the data-export job lives on: unscheduled, exports hang.
  const cronFeature = defineFeature("cron-probe", (r) => {
    r.job({
      name: "worker-lane-cron",
      trigger: { cron: "0 0 1 1 *" },
      runIn: "worker",
      handler: async () => {},
    });
  });

  async function workerQueue<T>(prefix: string, read: (queue: Queue) => Promise<T>): Promise<T> {
    const url = new URL(suite.baseEnv().REDIS_URL);
    const queue = new Queue(`${prefix}-worker`, {
      connection: { host: url.hostname, port: Number(url.port) },
    });
    // A post-close 'error' is otherwise attributed to whichever test runs next.
    queue.on("error", () => {});
    // Read-only: obliterating the queue would abort the running worker's blocking read.
    try {
      return await read(queue);
    } finally {
      await queue.close();
    }
  }

  const hasWorkerLaneCron = (prefix: string) =>
    workerQueue(prefix, async (queue) => {
      const schedulers = await queue.getJobSchedulers();
      return schedulers.some((s) => (s.name ?? s.key ?? "").includes("worker-lane-cron"));
    });

  test("a boot that fails on a taken port leaves no worker consuming jobs", async () => {
    const taken = Bun.serve({ port: 0, fetch: () => new Response() });
    const prefix = testRunQueueNamePrefix("test-port");
    const start = (port: number | undefined) =>
      boot({
        features: [cronFeature],
        jobs: { queueNamePrefix: prefix },
        env: { PORT: String(port) },
        autoListen: true,
      });
    const workers = () => workerQueue(prefix, (queue) => queue.getWorkersCount());
    try {
      const app = await start(0);
      expect(await workers()).toBe(1);
      await suite.stopNow(app);

      await expect(start(taken.port)).rejects.toThrow(/in use/);
      expect(await workers()).toBe(0);
    } finally {
      await taken.stop(true);
    }
  });

  test.each<[string, Partial<RunProdAppOptions>, string, boolean]>([
    ["a single instance schedules the worker-lane cron", {}, "all-in-one", true],
    ["runSingleInstance:false leaves it to a worker", { runSingleInstance: false }, "api", false],
  ])("%s", async (_name, options, mode, scheduled) => {
    const prefix = testRunQueueNamePrefix("test-rsi");
    const app = await boot({
      features: [cronFeature],
      jobs: { queueNamePrefix: prefix },
      ...options,
    });

    expect(String(app.entrypoint.mode)).toBe(mode);
    expect(await hasWorkerLaneCron(prefix)).toBe(scheduled);
  });
});

describe("/metrics", () => {
  const authorized = { headers: { Authorization: "Bearer t" } };

  test("answers OpenMetrics on every host, ahead of hostDispatch and static shell", async () => {
    const meter = createPrometheusMeter();
    meter.registerMetric({ name: "kumiko_probe_total", type: "counter" });
    meter.counter("kumiko_probe_total").inc(2);
    const metrics = {
      observability: { ...createNoopProvider(), meter },
      metrics: { token: "t" },
    };
    const apiOnly = await boot(metrics);
    const withSite = await boot({
      ...metrics,
      staticDir: await suite.tempDir({ "index.html": "<html><body>SPA</body></html>" }),
      hostDispatch: () => ({ kind: "html", file: "index.html" }),
    });

    for (const [app, host] of [
      [apiOnly, "test"],
      [withSite, "example.test"],
      [withSite, "acme.example.test"],
    ] as const) {
      const response = await get(app, `http://${host}/metrics`, authorized);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toMatch(/openmetrics-text/);
      const body = await response.text();
      expect(body).toContain("kumiko_probe_total 2");
      expect(body).toMatch(/# EOF\n$/);
      expect(body).not.toContain("SPA");
    }
  });

  test("is no route without observability and metrics", async () => {
    expect((await get(await boot(), "/metrics")).status).toBe(404);
  });
});

// Through runProdApp on purpose: an in-memory broker built there would win over buildServer's
// REDIS_URL default, and no test one level down would notice.
describe("sseBroker", () => {
  test("fans events out to other replicas through Redis", async () => {
    const app = await boot();
    const channel = `runprod-sse-${generateId()}`;
    const received: SseEvent[] = [];
    const event = { type: "unit.updated", data: { id: "1" } };
    const otherReplica = createRedisSseBroker({ redisUrl: suite.baseEnv().REDIS_URL });
    try {
      otherReplica.addClient(
        channel,
        (incoming) => received.push(incoming),
        () => {},
      );
      await waitFor(async () => {
        await app.entrypoint.sseBroker.pushToChannel(channel, event);
        return received.length > 0;
      });
      expect(received[0]).toEqual(event);
    } finally {
      await otherReplica.close();
    }
  });

  test("is closed exactly once on shutdown", async () => {
    const app = await boot();
    const broker = app.entrypoint.sseBroker;
    if (!isRedisSseBroker(broker)) throw new Error("expected a Redis-backed sseBroker");
    let closeCalls = 0;
    const originalClose = broker.close.bind(broker);
    broker.close = async () => {
      closeCalls += 1;
      await originalClose();
    };

    await suite.stopNow(app);

    expect(closeCalls).toBe(1);
  });
});
