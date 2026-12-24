// What a failed request answers, and which line reaches the log: 5xx on error with its cause,
// 4xx and client aborts on warn without anything the client submitted.

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { withEnv, withEnvForEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import * as z from "zod";
import { table as pgTable, serial } from "../../db/dialect.ts";
import { createTenantDbStatementRunner } from "../../db/tenant-db-statement-runner.ts";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import { RateLimitError, UnprocessableError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { ensureTemporalPolyfill } from "../../time/index.ts";
import { handleUncaughtRouteError } from "../route-error-responses.ts";
import { buildServer } from "../server.ts";
import { bearer, TEST_JWT_SECRET } from "./auth-stage.ts";

// Without Temporal the handler context throws first and the logged cause is the polyfill error;
// a run from packages/framework does not resolve the suite preload.
await ensureTemporalPolyfill();

const openToAll = {
  access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
} as const;
const noInput = { schema: z.object({}), ...openToAll };

// The handler calls this in the middle of its work, as if the client had just hung up.
let hangUp = () => {};
const readsTable = pgTable("abort_parallel_reads", { id: serial("id").primaryKey() });

const boom = defineFeature("boom", (r) => {
  r.queryHandler({
    name: "explode",
    ...noInput,
    handler: async () => {
      throw new Error("disk on fire");
    },
  });
  r.writeHandler({
    name: "explode",
    ...noInput,
    handler: async () => {
      throw new Error("disk on fire during write");
    },
  });
  r.queryHandler({
    name: "decode",
    ...noInput,
    handler: async () => {
      throw new UnprocessableError("vin_not_decodable", { details: { vin: "WDB0000000SECRET" } });
    },
  });
  r.queryHandler({
    name: "throttled",
    ...noInput,
    handler: async () => {
      throw new RateLimitError({
        bucket: "ip:203.0.113.7",
        limit: 1,
        windowSeconds: 60,
        remaining: 0,
        retryAfterSeconds: 60,
        resetAt: "2026-01-01T00:00:00.000Z",
      });
    },
  });
  r.queryHandler({
    name: "login",
    schema: z.object({ email: z.email(), password: z.string().min(8) }),
    handler: async () => ({ ok: true }),
    ...openToAll,
  });
  // Same abort path TenantDb uses (signal.throwIfAborted()), without a DB.
  r.queryHandler({
    name: "abort",
    ...noInput,
    handler: async (_query, ctx) => {
      await Promise.resolve();
      hangUp();
      ctx.lifecycle.signal?.throwIfAborted();
      return { ok: true };
    },
  });
  // Real statement runner (no DB): four parallel reads started after the client aborted.
  r.queryHandler({
    name: "abort-parallel-reads",
    ...noInput,
    handler: async (_query, ctx) => {
      await Promise.resolve();
      hangUp();
      const withDbSpan = createTenantDbStatementRunner({
        signal: ctx.lifecycle.signal,
        tenantId: TestUsers.admin.tenantId,
        mode: "tenant",
      });
      const select = () => withDbSpan("select", readsTable, async () => 1);
      const read = async () => {
        await Promise.resolve();
        return select();
      };
      return { results: await Promise.all([read(), read(), select(), select()]) };
    },
  });
  r.streamHandler({
    name: "abort",
    ...noInput,
    handler: async function* (_query, ctx) {
      ctx.lifecycle.signal?.throwIfAborted();
      yield { ok: true };
    },
  });
});

const { app, jwt } = buildServer({
  registry: createRegistry([boom]),
  context: {},
  jwtSecret: TEST_JWT_SECRET,
});
const adminToken = await jwt.sign(TestUsers.admin);

// Registered on the root app after buildServer: they sit behind the same /api/* middleware as
// real routes and throw instead of shaping a response.
app.get("/api/test-rethrow-abort", async (c) => {
  hangUp();
  c.req.raw.signal.throwIfAborted();
  return c.json({ ok: true });
});
app.get("/api/test-generic-throw", () => {
  throw new Error("disk on fire");
});
app.get("/api/test-http-exception", () => {
  throw new HTTPException(418, { message: "short and stout" });
});

const FAILED = "[api] handler failed";
const REJECTED = "[api] handler rejected";
const ABORTED = "[api] request aborted by client";

let warn: ReturnType<typeof spyOn<typeof console, "warn">>;
let error: ReturnType<typeof spyOn<typeof console, "error">>;

beforeEach(() => {
  warn = spyOn(console, "warn").mockImplementation(() => {});
  error = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  error.mockRestore();
  hangUp = () => {};
});

/** The data of every log line with this message; unrelated console output does not count. */
const logged = (spy: typeof warn | typeof error, message: string): unknown[] =>
  spy.mock.calls.filter(([line]) => String(line).includes(message)).map(([, data]) => data);

const get = (path: string, signal?: AbortSignal) =>
  app.request(new Request(`http://test.local${path}`, { headers: bearer(adminToken), signal }));

const send = (type: unknown, payload: unknown = {}, path = "/api/query", signal?: AbortSignal) =>
  app.request(
    new Request(`http://test.local${path}`, {
      method: "POST",
      headers: { ...bearer(adminToken), "Content-Type": "application/json" },
      body: JSON.stringify({ type, payload }),
      signal,
    }),
  );

function signalOfClientHangingUp(): AbortSignal {
  const controller = new AbortController();
  hangUp = () => controller.abort();
  return controller.signal;
}

describe("5xx faults reach the error log with their cause", () => {
  test.each([
    ["query", "boom:query:explode", "/api/query", "disk on fire"],
    ["write", "boom:write:explode", "/api/write", "disk on fire during write"],
  ])("a throwing %s", async (_kind, type, path, cause) => {
    expect((await send(type, {}, path)).status).toBe(500);
    expect(logged(error, FAILED)).toEqual([expect.objectContaining({ type, cause })]);
  });

  test("a handler that fails for another reason stays a 500 when the client is gone", async () => {
    const res = await send("boom:query:explode", {}, "/api/query", AbortSignal.abort());

    expect(res.status).toBe(500);
    expect(logged(error, FAILED)).toHaveLength(1);
  });
});

describe("a client abort answers 499 and warns, never an error line", () => {
  test.each<[string, string, string, () => AbortSignal]>([
    ["before the query starts", "boom:query:abort", "/api/query", () => AbortSignal.abort()],
    ["during a running query", "boom:query:abort", "/api/query", signalOfClientHangingUp],
    [
      "before a stream's first yield",
      "boom:stream:abort",
      "/api/stream",
      () => AbortSignal.abort(),
    ],
  ])("%s", async (_when, type, path, signal) => {
    expect((await send(type, {}, path, signal())).status).toBe(499);
    expect(logged(error, FAILED)).toStrictEqual([]);
    expect(logged(warn, ABORTED)).toEqual([expect.objectContaining({ status: 499, type })]);
  });

  test("with parallel reads in flight, no unhandledRejection, then 200", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const signal = signalOfClientHangingUp();
      const res = await send("boom:query:abort-parallel-reads", {}, "/api/query", signal);
      expect(res.status).toBe(499);
      expect(logged(error, FAILED)).toStrictEqual([]);
      expect(logged(warn, ABORTED)).toHaveLength(1);

      // unhandledRejection fires after the microtask queue drains.
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toHaveLength(0);

      const next = await send("boom:query:login", { email: "a@b.de", password: "12345678" });
      expect(next.status).toBe(200);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("4xx rejections leave one warn line and no error line", () => {
  withEnvForEachTest({ LOG_LEVEL: "info" });

  const invalidLogin = { email: "nope", password: "short" };
  test.each<[string, unknown, object, number, object]>([
    ["422", "boom:query:decode", {}, 422, { code: "unprocessable", type: "boom:query:decode" }],
    ["429", "boom:query:throttled", {}, 429, { code: "rate_limited" }],
    ["400 validation failure", "boom:query:login", invalidLogin, 400, { code: "validation_error" }],
    ["404 unknown handler", "nope:query:nothing", {}, 404, {}],
    ["400 for a type that is not a string", { name: "ghost:query:x" }, {}, 400, {}],
  ])("%s", async (_case, type, payload, status, line) => {
    expect((await send(type, payload)).status).toBe(status);
    expect(logged(warn, REJECTED)).toEqual([expect.objectContaining({ status, ...line })]);
    expect(logged(error, FAILED)).toStrictEqual([]);
  });

  test("the line truncates a client-supplied type", async () => {
    await send(`ghost:query:${"x".repeat(500)}`);

    const type = expect.stringMatching(/^ghost:query:.{0,108}$/);
    expect(logged(warn, REJECTED)).toEqual([expect.objectContaining({ type })]);
  });

  test("the line carries no submitted values, no message, no details, no stack", async () => {
    await send("boom:query:login", {
      email: "victim-at-example.com",
      password: "test-password-not-real",
      apiKey: "test-api-key-not-real",
    });

    // toEqual on the whole line: any further key, whatever it carries, fails here.
    expect(logged(warn, REJECTED)).toEqual([
      {
        code: "validation_error",
        durationMs: expect.any(Number),
        requestId: expect.any(String),
        status: 400,
        type: "boom:query:login",
      },
    ]);
  });

  test("the duration is not negative", async () => {
    await send("boom:query:decode");

    const [line] = z.array(z.object({ durationMs: z.number() })).parse(logged(warn, REJECTED));
    expect(line?.durationMs).toBeGreaterThanOrEqual(0);
  });

  test("LOG_LEVEL=error silences the 4xx lines but keeps 5xx", async () => {
    await withEnv({ LOG_LEVEL: "error" }, async () => {
      expect((await send("boom:query:decode")).status).toBe(422);
      expect(logged(warn, REJECTED)).toStrictEqual([]);

      expect((await send("boom:query:explode")).status).toBe(500);
      expect(logged(error, FAILED)).toHaveLength(1);
    });
  });
});

describe("root app.onError", () => {
  test("a rethrown client abort answers 499 with no body, warns, no console.error", async () => {
    const res = await get("/api/test-rethrow-abort", signalOfClientHangingUp());

    expect(res.status).toBe(499);
    expect(await res.text()).toBe("");
    expect(logged(warn, ABORTED)).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
  });

  // An abort that did not cause the failure does not turn it into a 499.
  test.each([
    ["a generic throw", undefined],
    ["a generic throw while the client is gone", AbortSignal.abort()],
  ])("%s is a 500 envelope plus the error line", async (_case, signal) => {
    const res = await get("/api/test-generic-throw", signal);

    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({
      error: { code: "internal_error", message: "internal error" },
    });
    expect(logged(error, FAILED)).toHaveLength(1);
    expect(JSON.stringify(error.mock.calls)).toContain("disk on fire");
  });

  test("an HTTPException passes through with its own response", async () => {
    const res = await get("/api/test-http-exception");

    expect(res.status).toBe(418);
    expect(await res.text()).toBe("short and stout");
    expect(error).not.toHaveBeenCalled();
  });

  test("a sub-app mounted with route() and no handler of its own inherits it", async () => {
    const parent = new Hono();
    parent.onError(handleUncaughtRouteError);
    const sub = new Hono();
    sub.get("/rethrow", (c) => {
      c.req.raw.signal.throwIfAborted();
      return c.json({ ok: true });
    });
    parent.route("/api", sub);

    const res = await parent.request(
      new Request("http://test.local/api/rethrow", { signal: AbortSignal.abort() }),
    );

    expect(res.status).toBe(499);
    expect(error).not.toHaveBeenCalled();
  });
});
