import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { freeLoopbackPort, outcomeOf, withEnvForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { Redis } from "ioredis";
import * as z from "zod";
import { defineFeature } from "../../engine/index.ts";
import { createLifecycle } from "../../lifecycle/index.ts";
import { testTenantId } from "../../seeding/index.ts";

const upstream = new URL(process.env["REDIS_URL"] ?? "");

// A TCP relay in front of the shared test Redis: cutting or stalling it is an outage for its clients only.
function redisRelay(port: number) {
  const sockets = new Set<Socket>();
  let server: Server | undefined;
  let stalled = false;
  const url = new URL(upstream);
  url.hostname = "127.0.0.1";
  url.port = String(port);

  return {
    url: url.toString(),
    async open(): Promise<void> {
      stalled = false;
      server = createServer((client) => {
        const target = createConnection(Number(upstream.port || 6379), upstream.hostname);
        for (const [from, to] of [
          [client, target],
          [target, client],
        ] as const) {
          sockets.add(from);
          from.on("data", (chunk) => {
            if (!stalled) to.write(chunk);
          });
          from.on("error", () => {});
          from.on("close", () => {
            sockets.delete(from);
            to.destroy();
          });
        }
      });
      await new Promise<void>((resolve) => server?.listen(port, "127.0.0.1", resolve));
    },
    /** Connections stay up, nothing is delivered any more. */
    stall(): void {
      stalled = true;
    },
    async cut(): Promise<void> {
      const closed = new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
      for (const socket of sockets) socket.destroy();
      await closed;
      server = undefined;
    },
  };
}

const next = (redis: Redis, event: "ready" | "close") =>
  new Promise<void>((resolve) => redis.once(event, () => resolve()));

async function timed<T>(run: () => T | Promise<T>) {
  const startedAt = performance.now();
  const result = await run();
  return { result, ms: performance.now() - startedAt };
}

const feature = defineFeature("outage", (r) => {
  r.queryHandler({
    name: "read",
    schema: z.object({}),
    access: { roles: ["anonymous"] },
    handler: async () => ({ ok: true }),
    rateLimit: { per: "ip", limit: 50, windowSeconds: 60, whenUnavailable: "allow" },
  });
});

const stackRelay = redisRelay(await freeLoopbackPort());

describe("a stack whose Redis goes away", () => {
  const relay = stackRelay;
  let stack: TestStack;

  withEnvForSuite({ REDIS_URL: relay.url });
  beforeAll(async () => {
    await relay.open();
    const lifecycle = createLifecycle();
    stack = await setupTestStack({
      features: [feature],
      lifecycle,
      anonymousAccess: { defaultTenantId: testTenantId(1) },
      rateLimit: { auth: { path: "/api/auth/*", limit: 5, windowSeconds: 60 } },
    });
    lifecycle.markReady();
  });
  afterAll(async () => {
    // Stalled connections lost data: cleanup needs fresh ones.
    await relay.cut();
    await relay.open();
    await stack.cleanup();
    await relay.cut();
  });

  const health = async () => {
    const { result, ms } = await timed(() => stack.app.request("/health/ready"));
    const body = z.object({ status: z.string() }).parse(await result.json());
    return { httpStatus: result.status, status: body.status, ms };
  };
  const read = () =>
    stack.http.raw("POST", "/api/query", { type: "outage:query:read", payload: {} });

  describe("while Redis is disconnected", () => {
    beforeAll(async () => {
      expect(await health()).toMatchObject({ httpStatus: 200, status: "ready" });
      const down = next(stack.redis.redis, "close");
      await relay.cut();
      await down;
    });
    afterAll(async () => {
      const back = next(stack.redis.redis, "ready");
      await relay.open();
      await back;
    });

    test("readiness answers 200 degraded within a second", async () => {
      const degraded = await health();
      expect(degraded).toMatchObject({ httpStatus: 200, status: "degraded" });
      expect(degraded.ms).toBeLessThan(1000);
    });

    test("a public query that allows it answers", async () => {
      expect((await read()).status).toBe(200);
    });

    test("sign-in is refused at once", async () => {
      const login = await timed(() =>
        stack.http.raw("POST", "/api/auth/login", { email: "a@example.com", password: "x" }),
      );
      expect(await outcomeOf(login.result)).toBe("503 rate_limit_unavailable");
      expect(login.ms).toBeLessThan(1000);
    });
  });

  test("readiness answers ready again after the reconnect", async () => {
    expect(await health()).toMatchObject({ httpStatus: 200, status: "ready" });
  });

  test("answers degraded within a second when Redis is connected but silent", async () => {
    relay.stall();

    const silent = await health();

    expect(silent).toMatchObject({ httpStatus: 200, status: "degraded" });
    expect(silent.ms).toBeLessThan(1000);
  });
});
