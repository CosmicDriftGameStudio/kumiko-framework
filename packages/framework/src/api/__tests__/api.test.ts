import { describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { Hono } from "hono";
import * as z from "zod";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
  type TenantId,
} from "../../engine/index.ts";
import type { BatchResult, Dispatcher, WriteResult } from "../../pipeline/dispatcher.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";
import { createApiRoutes, MAX_PAYLOAD_DEPTH, pumpStream, StreamFrame } from "../routes.ts";
import { buildServer } from "../server.ts";

// Reads the SSE wire format independently of the client-side parser in kumiko-renderer/live.
function parseSseFrames(text: string): { event: string; data: string }[] {
  return text
    .split("\n\n")
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => ({
      event: /^event: (.*)$/m.exec(block)?.[1] ?? "",
      data: /^data: (.*)$/m.exec(block)?.[1] ?? "",
    }));
}

const JWT_SECRET = "test-secret-at-least-32-chars-long!!";

const itemEntity = createEntity({
  name: "item",
  table: "Items",
  fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
});

const testFeature = defineFeature("test", (r) => {
  r.entity(itemEntity);

  r.writeHandler({
    name: "item:create",
    schema: z.object({ name: z.string().min(1) }),
    handler: async (event) => ({ isSuccess: true, data: { name: event.payload.name } }),
    access: { roles: ["Admin"] },
  });

  r.queryHandler({
    name: "item:list",
    schema: z.object({ search: z.string().optional() }),
    handler: async () => [{ id: 1, name: "Test" }],
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });

  r.streamHandler({
    name: "item:tail",
    schema: z.object({ count: z.number().int().min(0) }),
    handler: async function* (query) {
      for (let i = 0; i < query.payload.count; i++) {
        yield { i };
      }
    },
    access: { roles: ["Admin"] },
  });

  r.streamHandler({
    name: "item:tail-fail-mid",
    schema: z.object({}),
    handler: async function* () {
      yield { i: 0 };
      yield { i: 1 };
      throw new Error("boom");
    },
    access: { roles: ["Admin"] },
  });

  r.streamHandler({
    name: "item:tail-fail-first",
    schema: z.object({}),
    handler: // biome-ignore lint/correctness/useYield: deliberately throws before any yield — tests the pre-pull failure path
      async function* () {
        throw new Error("boom");
      },
    access: { roles: ["Admin"] },
  });
});

const registry = createRegistry([testFeature]);
const { app, jwt } = buildServer({ registry, context: {}, jwtSecret: JWT_SECRET });

const adminUser = TestUsers.admin;
const guestUser = createTestUser({ id: 2, roles: ["Guest"] });

async function authHeader(user: {
  id: string;
  tenantId: TenantId;
  roles: readonly string[];
}): Promise<Record<string, string>> {
  const token = await jwt.sign(user);
  return { Authorization: `Bearer ${token}` };
}

function req(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
  const init: RequestInit = {
    method,
    headers: { "Content-Type": "application/json", ...headers },
  };
  if (body) init.body = JSON.stringify(body);
  return app.request(path, init);
}

type AuthUser = Parameters<typeof authHeader>[0];

async function send(path: string, type: string, payload: unknown, user: AuthUser = adminUser) {
  return req("POST", path, { type, payload }, await authHeader(user));
}

const openToAll = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const CREATE_X = { type: "test:write:item:create", payload: { name: "x" } };

describe("health", () => {
  test("GET /health returns ok", async () => {
    const res = await req("GET", "/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});

describe("auth middleware", () => {
  test.each<[string, Record<string, string> | undefined]>([
    ["request without token", undefined],
    ["invalid token", { Authorization: "Bearer invalid.token.here" }],
  ])("rejects %s", async (_name, headers) => {
    expect((await req("POST", "/api/write", CREATE_X, headers)).status).toBe(401);
  });

  test("accepts valid token", async () => {
    const res = await send("/api/write", "test:write:item:create", { name: "Test" });
    expect(res.status).toBe(200);
  });
});

describe("POST /api/write", () => {
  test("dispatches write and returns result", async () => {
    const res = await send("/api/write", "test:write:item:create", { name: "Hello" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isSuccess: true, data: { name: "Hello" } });
  });

  test("returns 400 for validation error", async () => {
    const res = await send("/api/write", "test:write:item:create", { name: "" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: "validation_error", i18nKey: expect.any(String) });
  });

  test("returns 403 for access denied", async () => {
    const res = await send("/api/write", "test:write:item:create", { name: "Test" }, guestUser);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatchObject({ code: "access_denied" });
  });
});

describe("POST /api/query", () => {
  test("dispatches query and returns data", async () => {
    const res = await send("/api/query", "test:query:item:list", {});
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual([{ id: 1, name: "Test" }]);
  });

  test("returns 404 for unknown query", async () => {
    expect((await send("/api/query", "nope", {})).status).toBe(404);
  });
});

describe("POST /api/command", () => {
  test("dispatches command and returns 202", async () => {
    const res = await send("/api/command", "test:write:item:create", { name: "Fire" });
    expect(res.status).toBe(202);
    expect((await res.json()).ok).toBe(true);
  });

  test("returns 403 for access denied", async () => {
    const res = await send("/api/command", "test:write:item:create", { name: "x" }, guestUser);
    expect(res.status).toBe(403);
  });
});

// The body byte limit does not stop deep nesting from blowing the stack in recursive Zod
// validation, so routes.ts walks the parsed object before any handler schema sees it.
function nestedPayload(depth: number): unknown {
  let value: unknown = "leaf";
  for (let i = 0; i < depth; i++) value = { nested: value };
  return value;
}

describe("payload depth cap", () => {
  const tooDeep = nestedPayload(MAX_PAYLOAD_DEPTH + 1);

  test("rejects /api/write payload nested past MAX_PAYLOAD_DEPTH with 400 payload_too_deep", async () => {
    const res = await send("/api/write", "test:write:item:create", tooDeep);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("validation_error");
    expect(body.error.details.fields[0]).toMatchObject({
      path: "payload",
      code: "too_deep",
      i18nKey: "errors.validation.payload_too_deep",
    });
  });

  // Still 400 because "name" is missing, but not via the cap: the boundary is exactly the max.
  test("a payload nested exactly at MAX_PAYLOAD_DEPTH clears the cap (fails ordinary schema validation instead)", async () => {
    const atMax = nestedPayload(MAX_PAYLOAD_DEPTH);
    const res = await send("/api/write", "test:write:item:create", atMax);
    expect(res.status).toBe(400);
    const { fields } = (await res.json()).error.details;
    expect(fields.some((f: { code: string }) => f.code === "too_deep")).toBe(false);
  });

  // For /api/stream it must be a plain 400, not an SSE error frame.
  test.each<[string, object]>([
    ["/api/query", { type: "test:query:item:list", payload: tooDeep }],
    ["/api/command", { type: "test:write:item:create", payload: tooDeep }],
    ["/api/batch", { commands: [{ type: "test:write:item:create", payload: tooDeep }] }],
    ["/api/stream", { type: "test:stream:item:tail", payload: tooDeep }],
  ])("rejects a %s payload nested past MAX_PAYLOAD_DEPTH with 400", async (path, body) => {
    const res = await req("POST", path, body, await authHeader(adminUser));
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).not.toContain("text/event-stream");
    expect((await res.json()).error.details.fields[0]).toMatchObject({ code: "too_deep" });
  });
});

function fakeSseWriter({ failOnPing = false } = {}) {
  const frames: Array<{ event: string; data: string }> = [];
  return {
    frames,
    async writeSSE(message: { event: string; data: string }) {
      if (failOnPing && message.event === StreamFrame.ping) throw new Error("client disconnected");
      frames.push(message);
    },
  };
}

async function* delayedGenerator(values: readonly unknown[], delayMsByIndex: readonly number[]) {
  for (let i = 0; i < values.length; i++) {
    const delay = delayMsByIndex[i] ?? 0;
    if (delay > 0) await Bun.sleep(delay);
    yield values[i];
  }
}

describe("pumpStream", () => {
  test("emits a ping when the handler is slow, then still delivers the pending chunk (no loss)", async () => {
    const writer = fakeSseWriter();
    // heartbeatMs (10) fires before the 40ms-delayed second chunk resolves.
    const gen = delayedGenerator([{ i: 0 }, { i: 1 }], [0, 40]);

    await pumpStream(writer, gen, 10);

    const events = writer.frames.map((f) => f.event);
    expect(events[0]).toBe("chunk");
    expect(events).toContain("ping");
    expect(events.at(-1)).toBe("done");
    // Both chunks arrive despite the ping in between.
    const chunkData = writer.frames.filter((f) => f.event === "chunk").map((f) => f.data);
    expect(chunkData).toEqual([JSON.stringify({ i: 0 }), JSON.stringify({ i: 1 })]);
  });

  test("no heartbeat fires when the handler is faster than heartbeatMs — chunks then done", async () => {
    const writer = fakeSseWriter();
    const gen = delayedGenerator([{ i: 0 }, { i: 1 }, { i: 2 }], [0, 0, 0]);

    await pumpStream(writer, gen, 1000);

    expect(writer.frames.map((f) => f.event)).toEqual(["chunk", "chunk", "chunk", "done"]);
  });

  test("a handler generator that throws propagates the error instead of swallowing it", async () => {
    const writer = fakeSseWriter();
    async function* throwing() {
      yield { i: 0 };
      throw new Error("handler-boom");
    }

    await expect(pumpStream(writer, throwing(), 1000)).rejects.toThrow("handler-boom");
    // The chunk before the throw still made it out.
    expect(writer.frames.map((f) => f.event)).toEqual(["chunk"]);
  });

  test("closes the generator when writeSSE throws mid-loop (e.g. client disconnected on a ping)", async () => {
    let cleanedUp = false;
    async function* gen() {
      try {
        await Bun.sleep(50);
        yield { i: 0 };
      } finally {
        cleanedUp = true;
      }
    }
    const writer = fakeSseWriter({ failOnPing: true });

    await expect(pumpStream(writer, gen(), 5)).rejects.toThrow("client disconnected");
    // pumpStream cannot await generator.return() (a pending .next() would hang it), so
    // cleanedUp flips after its rejection.
    await waitFor(() => {
      expect(cleanedUp).toBe(true);
    });
  });

  test("does not hang when writeSSE throws while a .next() pull is still in flight", async () => {
    // generator.return() queues behind an in-flight .next(), so awaiting it would hang for as
    // long as the pull never settles (a dead Redis/DB subscription). `never` never resolves.
    const never = new Promise<never>(() => {});
    async function* gen() {
      await never;
      yield { i: 0 };
    }
    const writer = fakeSseWriter({ failOnPing: true });

    const TIMEOUT = Symbol("timeout");
    const outcome = await Promise.race([
      pumpStream(writer, gen(), 5).then(
        () => "resolved",
        (e) => e,
      ),
      Bun.sleep(500).then(() => TIMEOUT),
    ]);
    expect(outcome).not.toBe(TIMEOUT);
    expect(outcome).toBeInstanceOf(Error);
    expect((outcome as Error).message).toBe("client disconnected");
  });

  test("serializes an undefined yielded value as an explicit null chunk instead of an invalid frame", async () => {
    const writer = fakeSseWriter();
    async function* gen() {
      yield undefined;
    }

    await pumpStream(writer, gen(), 1000);

    expect(writer.frames[0]).toEqual({ event: StreamFrame.chunk, data: "null" });
  });
});

describe("GET /api/sse", () => {
  test("rejects without auth", async () => {
    expect((await app.request("/api/sse")).status).toBe(401);
  });

  test("returns event stream with auth", async () => {
    const res = await app.request("/api/sse", { headers: await authHeader(adminUser) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
  });
});

describe("POST /api/stream", () => {
  async function openStream(type: string, payload: object) {
    const res = await send("/api/stream", type, payload);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    return parseSseFrames(await res.text());
  }

  test("dispatches stream handler and yields chunk frames then done", async () => {
    expect(await openStream("test:stream:item:tail", { count: 3 })).toEqual([
      { event: "chunk", data: JSON.stringify({ i: 0 }) },
      { event: "chunk", data: JSON.stringify({ i: 1 }) },
      { event: "chunk", data: JSON.stringify({ i: 2 }) },
      { event: "done", data: "" },
    ]);
  });

  // Gates (feature, rate limit, access, validation) and a throw before the first yield happen
  // on the pre-pull, so they map to a real HTTP status instead of a flushed-200 error frame.
  test.each<[string, AuthUser, string, object, number, object]>([
    [
      "access denied",
      guestUser,
      "test:stream:item:tail",
      { count: 1 },
      403,
      { error: { code: "access_denied" } },
    ],
    ["unknown stream handler", adminUser, "nope", {}, 404, {}],
    ["schema validation failure", adminUser, "test:stream:item:tail", { count: -1 }, 400, {}],
    [
      "handler failure before the first yield",
      adminUser,
      "test:stream:item:tail-fail-first",
      {},
      500,
      { error: { code: "internal_error" } },
    ],
  ])("%s surfaces as a real HTTP error, not SSE", async (_n, user, type, payload, status, body) => {
    const res = await send("/api/stream", type, payload, user);
    expect(res.status).toBe(status);
    expect(res.headers.get("content-type")).not.toContain("text/event-stream");
    expect(await res.json()).toMatchObject(body);
  });

  // Headers are already flushed after the first chunk.
  test("handler failure after chunks already sent stays HTTP 200 with an error frame", async () => {
    const frames = await openStream("test:stream:item:tail-fail-mid", {});
    expect(frames).toHaveLength(3);
    expect(frames.slice(0, 2)).toEqual([
      { event: "chunk", data: JSON.stringify({ i: 0 }) },
      { event: "chunk", data: JSON.stringify({ i: 1 }) },
    ]);
    expect(frames[2]?.event).toBe("error");
    expect(JSON.parse(frames[2]?.data ?? "{}")).toMatchObject({ code: "internal_error" });
  });
});

// createApiRoutes with a short sseHeartbeatMs: the pre-pull race without the 15s interval.
describe("POST /api/stream pre-pull race", () => {
  const user = createTestUser({ roles: ["Admin"] });

  function stubDispatcher(streamImpl: Dispatcher["stream"]): Dispatcher {
    return {
      async write(): Promise<WriteResult> {
        return { isSuccess: true, data: {} };
      },
      async query(): Promise<unknown> {
        return [];
      },
      stream: streamImpl,
      async command(): Promise<void> {},
      async batch(): Promise<BatchResult> {
        return { isSuccess: true, results: [] };
      },
      async resolveAuthClaims(): Promise<Record<string, unknown>> {
        return {};
      },
      // Not exercised by this route — always "not_a_member" is fine.
      async resolveActiveMembership() {
        return { kind: "rejected", reason: "not_a_member" };
      },
      // Not exercised by this route.
      createMemberReader() {
        return async () => {
          throw new Error("createMemberReader not available in this stub");
        };
      },
    };
  }

  function requestStream(dispatcher: Dispatcher, sseHeartbeatMs: number, signal?: AbortSignal) {
    const app = new Hono<{ Variables: { pipelineUser: typeof user } }>();
    app.use("/api/*", async (c, next) => {
      c.set("pipelineUser", user);
      await next();
    });
    app.route("/api", createApiRoutes(dispatcher, createRegistry([]), { sseHeartbeatMs }));
    return app.request(
      new Request("http://localhost/api/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "any:stream:tail", payload: {} }),
        signal,
      }),
    );
  }

  test("slow first next() opens 200 SSE with ping frames instead of hanging as HTTP error", async () => {
    // 25x the heartbeat, not 3x: the timer has to win the race, and a loaded CI runner delays
    // timers by tens of milliseconds. At 60ms the run occasionally saw ["chunk","done"].
    const dispatcher = stubDispatcher(async function* () {
      await Bun.sleep(500);
      yield { i: 0 };
    });
    const res = await requestStream(dispatcher, 20);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const events = parseSseFrames(await res.text()).map((f) => f.event);
    expect(events).toContain("ping");
    expect(events).toContain("chunk");
    expect(events.at(-1)).toBe("done");
  });

  test("client abort during pre-pull returns 499 and runs generator cleanup", async () => {
    // Finite sleep: .return() queues behind the in-flight .next(), so cleanup only runs once the
    // pull settles. Abort on an entry signal, not a sleep margin, so the heartbeat cannot win.
    let cleanedUp = false;
    let entered: () => void;
    const atEntry = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const dispatcher = stubDispatcher(async function* () {
      try {
        entered();
        await Bun.sleep(80);
        yield { i: 0 };
      } finally {
        cleanedUp = true;
      }
    });
    const ac = new AbortController();
    const pending = requestStream(dispatcher, 40, ac.signal);
    await atEntry;
    ac.abort();
    const res = await pending;
    expect(res.status).toBe(499);
    await waitFor(() => {
      expect(cleanedUp).toBe(true);
    });
  });
});

// r.httpRoute (feature-declared routes outside /api/), wired through registry and buildServer.
describe("feature-declared HTTP routes (r.httpRoute)", () => {
  const serve = (
    feature: ReturnType<typeof defineFeature>,
    options: Partial<Parameters<typeof buildServer>[0]> = {},
  ) =>
    buildServer({
      registry: createRegistry([feature]),
      context: {},
      jwtSecret: JWT_SECRET,
      ...options,
    }).app;

  const routeFeature = defineFeature("routes", (r) => {
    r.entity(itemEntity);
    r.queryHandler({
      name: "item:list",
      schema: z.object({}),
      handler: async () => [{ id: 7 }],
      access: openToAll,
    });
    r.httpRoute({
      method: "GET",
      path: "/version",
      anonymous: true,
      handler: (c) => c.json({ version: "1.2.3" }),
    });
    r.httpRoute({
      method: "GET",
      path: "/probe-deps",
      anonymous: true,
      handler: (c, deps) =>
        c.json({
          hasApp: typeof deps.app === "object" && typeof deps.app.fetch === "function",
        }),
    });
  });
  const routeApp = serve(routeFeature);

  test("GET /version returnt deklarierten JSON-Response", async () => {
    const res = await routeApp.request("/version");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ version: "1.2.3" });
  });

  test("Handler receives deps.app — Hono instance for internal-fetch", async () => {
    const res = await routeApp.request("/probe-deps");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ hasApp: true });
  });

  // publicstatus feed.xml builds its view from internal /api/query data, without a Bearer token.
  test("Handler can call /api/query internally via deps.app (anonymous + defaultTenantId)", async () => {
    const inner = defineFeature("inner", (r) => {
      r.entity(itemEntity);
      // Deliberately "anonymous": openToAll excludes anonymous users (see access.ts), so
      // enabling anonymousAccess does not make every openToAll handler public.
      r.queryHandler({
        name: "item:list",
        schema: z.object({}),
        handler: async () => [{ id: 42, name: "hello" }],
        access: { roles: ["anonymous"] },
      });
      r.httpRoute({
        method: "GET",
        path: "/feed",
        anonymous: true,
        handler: async (c, deps) => {
          const queryRes = await deps.app.fetch(
            new Request(`${new URL(c.req.url).origin}/api/query`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type: "inner:query:item:list", payload: {} }),
            }),
          );
          const body = (await queryRes.json()) as { data?: unknown };
          return c.json({ status: queryRes.status, items: body.data });
        },
      });
    });
    const defaultTenantId = "00000000-0000-4000-8000-000000000000" as TenantId;
    const innerApp = serve(inner, { anonymousAccess: { defaultTenantId } });

    const res = await innerApp.request("/feed");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: number; items: unknown };
    expect(body.status).toBe(200);
    expect(body.items).toEqual([{ id: 42, name: "hello" }]);
  });

  test("Boot validator: route on /api/* is forbidden", () => {
    expect(() =>
      defineFeature("bad", (r) => {
        r.httpRoute({
          method: "GET",
          path: "/api/forbidden",
          anonymous: true,
          handler: (c) => c.text("nope"),
        });
      }),
    ).toThrow(/\/api\/\* namespace.*reserved/);
  });

  test("Boot validator: duplicate method+path combination is rejected", () => {
    expect(() =>
      defineFeature("dup", (r) => {
        r.httpRoute({ method: "GET", path: "/x", anonymous: true, handler: (c) => c.text("a") });
        r.httpRoute({ method: "GET", path: "/x", anonymous: true, handler: (c) => c.text("b") });
      }),
    ).toThrow(/already registered/);
  });
});
