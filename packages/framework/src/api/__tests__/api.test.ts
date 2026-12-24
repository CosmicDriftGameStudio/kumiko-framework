import { describe, expect, test } from "bun:test";
import { createBarrier, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { Hono } from "hono";
import * as z from "zod";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
  type TenantId,
} from "../../engine/index.ts";
import type { Dispatcher } from "../../pipeline/dispatcher.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";
import { createApiRoutes, MAX_PAYLOAD_DEPTH, pumpStream, StreamFrame } from "../routes.ts";
import { buildServer } from "../server.ts";
import { bearer, post, stubDispatcher, TEST_JWT_SECRET } from "./auth-stage.ts";

const openToAll = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const adminOnly = { roles: ["Admin"] };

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
    access: adminOnly,
  });
  r.queryHandler({
    name: "item:list",
    schema: z.object({ search: z.string().optional() }),
    handler: async () => [{ id: 1, name: "Test" }],
    access: openToAll,
  });
  r.streamHandler({
    name: "item:tail",
    schema: z.object({ count: z.number().int().min(0), thenFail: z.boolean().optional() }),
    handler: async function* ({ payload }) {
      for (let i = 0; i < payload.count; i++) yield { i };
      if (payload.thenFail) throw new Error("boom");
    },
    access: adminOnly,
  });
});

const serve = (
  feature: ReturnType<typeof defineFeature>,
  options: Partial<Parameters<typeof buildServer>[0]> = {},
) =>
  buildServer({
    registry: createRegistry([feature]),
    context: {},
    jwtSecret: TEST_JWT_SECRET,
    ...options,
  });

const { app, jwt } = serve(testFeature);
const admin = bearer(await jwt.sign(TestUsers.admin));
const guest = bearer(await jwt.sign(createTestUser({ id: 2, roles: ["Guest"] })));

const CREATE = "test:write:item:create";
const LIST = "test:query:item:list";
const TAIL = "test:stream:item:tail";

const send = (path: string, type: string, payload: unknown, headers: Record<string, string>) =>
  post(app, path, { type, payload }, headers);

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

const chunk = (i: number) => ({ event: "chunk", data: JSON.stringify({ i }) });

test("GET /health returns ok", async () => {
  const res = await app.request("/health");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "ok" });
});

describe("answers of the dispatcher routes", () => {
  const invalidToken = { Authorization: "Bearer invalid.token.here" };
  const code = (value: string) => ({ error: { code: value } });
  const items = { data: [{ id: 1, name: "Test" }] };

  // Everything that fails before a stream's first yield (feature, rate limit, access, validation,
  // the handler itself) is a real HTTP status, not an error frame behind a flushed 200.
  test.each<[string, Record<string, string>, string, string, object, number, object]>([
    ["write without token", {}, "/api/write", CREATE, { name: "x" }, 401, {}],
    ["write with an invalid token", invalidToken, "/api/write", CREATE, { name: "x" }, 401, {}],
    [
      "write",
      admin,
      "/api/write",
      CREATE,
      { name: "Hello" },
      200,
      { isSuccess: true, data: { name: "Hello" } },
    ],
    [
      "write with an invalid payload",
      admin,
      "/api/write",
      CREATE,
      { name: "" },
      400,
      { error: { code: "validation_error", i18nKey: expect.any(String) } },
    ],
    [
      "write without the role",
      guest,
      "/api/write",
      CREATE,
      { name: "Test" },
      403,
      code("access_denied"),
    ],
    ["query", admin, "/api/query", LIST, {}, 200, items],
    ["unknown query", admin, "/api/query", "nope", {}, 404, {}],
    ["command", admin, "/api/command", CREATE, { name: "Fire" }, 202, { ok: true }],
    ["command without the role", guest, "/api/command", CREATE, { name: "x" }, 403, {}],
    [
      "stream without the role",
      guest,
      "/api/stream",
      TAIL,
      { count: 1 },
      403,
      code("access_denied"),
    ],
    ["unknown stream", admin, "/api/stream", "nope", {}, 404, {}],
    ["stream with an invalid payload", admin, "/api/stream", TAIL, { count: -1 }, 400, {}],
    [
      "stream that fails before the first yield",
      admin,
      "/api/stream",
      TAIL,
      { count: 0, thenFail: true },
      500,
      code("internal_error"),
    ],
  ])("%s", async (_case, headers, path, type, payload, status, body) => {
    const res = await send(path, type, payload, headers);

    expect(res.status).toBe(status);
    expect(res.headers.get("content-type")).not.toContain("text/event-stream");
    expect(await res.json()).toMatchObject(body);
  });

  test("GET /api/sse needs auth and answers an event stream", async () => {
    expect((await app.request("/api/sse")).status).toBe(401);

    const res = await app.request("/api/sse", { headers: admin });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
  });
});

// The body byte limit does not stop deep nesting from blowing the stack in recursive Zod
// validation, so routes.ts walks the parsed object before any handler schema sees it.
describe("payload depth cap", () => {
  function nestedPayload(depth: number): unknown {
    let value: unknown = "leaf";
    for (let i = 0; i < depth; i++) value = { nested: value };
    return value;
  }
  const payload = nestedPayload(MAX_PAYLOAD_DEPTH + 1);

  // For /api/stream it must be a plain 400, not an SSE error frame.
  test.each<[string, object]>([
    ["/api/write", { type: CREATE, payload }],
    ["/api/query", { type: LIST, payload }],
    ["/api/command", { type: CREATE, payload }],
    ["/api/batch", { commands: [{ type: CREATE, payload }] }],
    ["/api/stream", { type: TAIL, payload }],
  ])("%s rejects a payload nested past the cap with 400", async (path, body) => {
    const res = await post(app, path, body, admin);

    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).not.toContain("text/event-stream");
    const { error } = await res.json();
    expect(error.code).toBe("validation_error");
    expect(error.details.fields[0]).toMatchObject({
      path: "payload",
      code: "too_deep",
      i18nKey: "errors.validation.payload_too_deep",
    });
  });

  // Still 400 because "name" is missing, but not via the cap: the boundary is exactly the max.
  test("a payload nested exactly at the cap fails ordinary schema validation instead", async () => {
    const res = await send("/api/write", CREATE, nestedPayload(MAX_PAYLOAD_DEPTH), admin);

    expect(res.status).toBe(400);
    const { fields } = (await res.json()).error.details;
    expect(fields).not.toHaveLength(0);
    expect(fields).not.toContainEqual(expect.objectContaining({ code: "too_deep" }));
  });
});

describe("POST /api/stream", () => {
  test.each([
    ["ends with done", { count: 3 }, [chunk(0), chunk(1), chunk(2), { event: "done", data: "" }]],
    // Headers are already flushed after the first chunk.
    [
      "stays HTTP 200 with an error frame when the handler fails after chunks",
      { count: 2, thenFail: true },
      [
        chunk(0),
        chunk(1),
        { event: "error", data: expect.stringContaining('"code":"internal_error"') },
      ],
    ],
  ])("%s", async (_case, payload, frames) => {
    const res = await send("/api/stream", TAIL, payload, admin);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(parseSseFrames(await res.text())).toEqual(frames);
  });
});

describe("pumpStream", () => {
  function fakeSseWriter({ failOnPing = false } = {}) {
    const frames: { event: string; data: string }[] = [];
    return {
      frames,
      async writeSSE(message: { event: string; data: string }) {
        if (failOnPing && message.event === StreamFrame.ping)
          throw new Error("client disconnected");
        frames.push(message);
      },
    };
  }

  test("a slow handler gets pings, and the pending chunk still arrives", async () => {
    const writer = fakeSseWriter();
    async function* slow() {
      yield { i: 0 };
      await Bun.sleep(40);
      yield { i: 1 };
    }

    await pumpStream(writer, slow(), 10);

    const events = writer.frames.map((frame) => frame.event);
    expect(events[0]).toBe("chunk");
    expect(events).toContain("ping");
    expect(events.at(-1)).toBe("done");
    expect(writer.frames.filter((frame) => frame.event === "chunk")).toEqual([chunk(0), chunk(1)]);
  });

  test("a handler faster than the heartbeat gets no ping", async () => {
    const writer = fakeSseWriter();
    async function* fast() {
      for (const i of [0, 1, 2]) yield { i };
    }

    await pumpStream(writer, fast(), 1000);

    expect(writer.frames.map((frame) => frame.event)).toEqual(["chunk", "chunk", "chunk", "done"]);
  });

  test("a throwing handler propagates its error after the chunks before it", async () => {
    const writer = fakeSseWriter();
    async function* throwing() {
      yield { i: 0 };
      throw new Error("handler-boom");
    }

    await expect(pumpStream(writer, throwing(), 1000)).rejects.toThrow("handler-boom");
    expect(writer.frames.map((frame) => frame.event)).toEqual(["chunk"]);
  });

  test("a client that disconnects on a ping closes the generator", async () => {
    let cleanedUp = false;
    async function* slow() {
      try {
        await Bun.sleep(50);
        yield { i: 0 };
      } finally {
        cleanedUp = true;
      }
    }

    const pumped = pumpStream(fakeSseWriter({ failOnPing: true }), slow(), 5);

    await expect(pumped).rejects.toThrow("client disconnected");
    // pumpStream cannot await generator.return() (a pending .next() would hang it), so
    // cleanedUp flips after its rejection.
    await waitFor(() => {
      expect(cleanedUp).toBe(true);
    });
  });

  test("a disconnect does not hang while a .next() pull is still in flight", async () => {
    // generator.return() queues behind an in-flight .next(), so awaiting it would hang for as
    // long as the pull never settles (a dead Redis/DB subscription).
    async function* dead() {
      await new Promise<never>(() => {});
      yield { i: 0 };
    }

    const pumped = pumpStream(fakeSseWriter({ failOnPing: true }), dead(), 5);
    const hung = Bun.sleep(500).then(() => "still hanging");

    await expect(Promise.race([pumped, hung])).rejects.toThrow("client disconnected");
  });

  test("an undefined value becomes an explicit null chunk instead of an invalid frame", async () => {
    const writer = fakeSseWriter();
    async function* nothing() {
      yield undefined;
    }

    await pumpStream(writer, nothing(), 1000);

    expect(writer.frames[0]).toEqual({ event: StreamFrame.chunk, data: "null" });
  });
});

/** The dispatcher routes alone, signed in as an admin, in front of a stubbed dispatcher. */
function routesApp(
  dispatcher: Partial<Dispatcher>,
  options: Parameters<typeof createApiRoutes>[2] = {},
): Hono {
  const routes = new Hono<{ Variables: { pipelineUser: typeof TestUsers.admin } }>();
  routes.use("*", async (c, next) => {
    c.set("pipelineUser", TestUsers.admin);
    await next();
  });
  routes.route("/", createApiRoutes(stubDispatcher(dispatcher), createRegistry([]), options));
  const mounted = new Hono();
  mounted.route("/api", routes);
  return mounted;
}

// A short sseHeartbeatMs exercises the pre-pull race without the 15s interval.
describe("POST /api/stream pre-pull race", () => {
  const openStream = (stream: Dispatcher["stream"], sseHeartbeatMs: number, signal?: AbortSignal) =>
    routesApp({ stream }, { sseHeartbeatMs }).request(
      new Request("http://localhost/api/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "any:stream:tail", payload: {} }),
        signal,
      }),
    );

  test("a slow first next() opens 200 SSE with pings instead of hanging as HTTP error", async () => {
    // 25x the heartbeat, not 3x: the timer has to win the race, and a loaded CI runner delays
    // timers by tens of milliseconds. At 60ms the run occasionally saw ["chunk","done"].
    const res = await openStream(async function* () {
      await Bun.sleep(500);
      yield { i: 0 };
    }, 20);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const events = parseSseFrames(await res.text()).map((frame) => frame.event);
    expect(events).toContain("ping");
    expect(events).toContain("chunk");
    expect(events.at(-1)).toBe("done");
  });

  test("a client abort during pre-pull answers 499 and runs generator cleanup", async () => {
    // Finite sleep: .return() queues behind the in-flight .next(), so cleanup only runs once the
    // pull settles. Abort on an entry signal, not a sleep margin, so the heartbeat cannot win.
    let cleanedUp = false;
    const entered = createBarrier({ expected: 2 });
    const client = new AbortController();
    const pending = openStream(
      async function* () {
        try {
          void entered.arrive();
          await Bun.sleep(80);
          yield { i: 0 };
        } finally {
          cleanedUp = true;
        }
      },
      40,
      client.signal,
    );

    await entered.arrive();
    client.abort();

    expect((await pending).status).toBe(499);
    await waitFor(() => {
      expect(cleanedUp).toBe(true);
    });
  });
});

describe("x-kumiko-now on the dispatcher routes", () => {
  const clock = { now: () => Temporal.Instant.from("2031-05-06T07:08:09.123456789Z") };
  const PINNED = "2031-05-06T07:08:09.123Z";
  const QUERY = JSON.stringify({ type: "x:query:y", payload: {} });
  const failingQuery = async () => {
    throw new Error("boom");
  };

  const ask = (target: Hono, body = QUERY, path = "/api/query") =>
    target.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });

  test.each<[string, Partial<Dispatcher>, string, string, boolean]>([
    ["query", {}, "/api/query", QUERY, true],
    ["write", {}, "/api/write", JSON.stringify({ type: "x:write:y", payload: {} }), true],
    ["query with invalid JSON", {}, "/api/query", "{not json", false],
    ["failing query", { query: failingQuery }, "/api/query", QUERY, false],
  ])("a %s carries the app clock in milliseconds", async (_case, dispatcher, path, body, ok) => {
    const res = await ask(routesApp(dispatcher, { clock }), body, path);

    expect(res.ok).toBe(ok);
    expect(res.headers.get("x-kumiko-now")).toBe(PINNED);
  });

  test("the header is read after the handler ran, not before", async () => {
    let now = Temporal.Instant.from("2031-05-06T07:08:09.000Z");
    const query = async () => {
      now = now.add({ milliseconds: 1_500 });
      return { rows: [] };
    };

    const res = await ask(routesApp({ query }, { clock: { now: () => now } }));

    expect(res.headers.get("x-kumiko-now")).toBe("2031-05-06T07:08:10.500Z");
  });

  test("without a clock the header holds the system time", async () => {
    const res = await ask(routesApp({}));

    const stamped = Date.parse(res.headers.get("x-kumiko-now") ?? "");
    expect(Math.abs(stamped - Date.now())).toBeLessThan(5_000);
  });
});

// Feature-declared routes outside /api/, wired through registry and buildServer.
describe("r.httpRoute", () => {
  test("a declared route answers and receives the app for internal fetches", async () => {
    const routes = defineFeature("routes", (r) => {
      r.httpRoute({
        method: "GET",
        path: "/version",
        anonymous: true,
        handler: (c, deps) =>
          c.json({ version: "1.2.3", canFetch: typeof deps.app.fetch === "function" }),
      });
    });

    const res = await serve(routes).app.request("/version");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ version: "1.2.3", canFetch: true });
  });

  // publicstatus feed.xml builds its view from internal /api/query data, without a Bearer token.
  test("a handler can call /api/query internally as anonymous on the default tenant", async () => {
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
        handler: async (c, deps) =>
          deps.app.fetch(
            new Request(`${new URL(c.req.url).origin}/api/query`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type: "inner:query:item:list", payload: {} }),
            }),
          ),
      });
    });
    const defaultTenantId = "00000000-0000-4000-8000-000000000000" as TenantId;

    const res = await serve(inner, { anonymousAccess: { defaultTenantId } }).app.request("/feed");

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual([{ id: 42, name: "hello" }]);
  });

  test.each([
    ["a route on /api/*", ["/api/forbidden"], /\/api\/\* namespace.*reserved/],
    ["a duplicate method and path", ["/x", "/x"], /already registered/],
  ])("%s is refused", (_case, paths, message) => {
    const define = () =>
      defineFeature("bad", (r) => {
        for (const path of paths) {
          r.httpRoute({ method: "GET", path, anonymous: true, handler: (c) => c.text("no") });
        }
      });

    expect(define).toThrow(message);
  });
});
