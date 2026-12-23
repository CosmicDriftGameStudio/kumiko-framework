import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as z from "zod";
import { table as pgTable, serial } from "../../db/dialect.ts";
import { createTenantDbStatementRunner } from "../../db/tenant-db-statement-runner.ts";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import { RateLimitError, UnprocessableError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { ensureTemporalPolyfill } from "../../time/index.ts";
import { buildServer } from "../server.ts";

// Self-ensure Temporal rather than rely on the suite-level preload: the check
// runs `bun test` from packages/framework where the root preload path doesn't
// resolve, so buildHandlerContext would otherwise throw before our handler runs
// and the logged cause would be the polyfill error, not the thrown one.
await ensureTemporalPolyfill();

const JWT_SECRET = "test-secret-at-least-32-chars-long!!";

const openToAll = {
  access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
} as const;
const noInput = { schema: z.object({}), ...openToAll };

let midRequestController = new AbortController();
let parallelReadsController = new AbortController();
const parallelReadsTable = pgTable("abort_parallel_reads", {
  id: serial("id").primaryKey(),
});

function throwing(createError: () => Error) {
  return async (): Promise<never> => {
    throw createError();
  };
}

const boomFeature = defineFeature("boom", (r) => {
  r.queryHandler({
    name: "explode",
    ...noInput,
    handler: throwing(() => new Error("disk on fire")),
  });
  r.writeHandler({
    name: "explode",
    ...noInput,
    handler: throwing(() => new Error("disk on fire during write")),
  });
  r.queryHandler({
    name: "decode",
    ...noInput,
    handler: throwing(
      () => new UnprocessableError("vin_not_decodable", { details: { vin: "WDB0000000SECRET" } }),
    ),
  });
  r.queryHandler({
    name: "throttled",
    ...noInput,
    handler: throwing(
      () =>
        new RateLimitError({
          bucket: "ip:203.0.113.7",
          limit: 1,
          windowSeconds: 60,
          remaining: 0,
          retryAfterSeconds: 60,
          resetAt: "2026-01-01T00:00:00.000Z",
        }),
    ),
  });
  r.queryHandler({
    name: "login",
    schema: z.object({ email: z.email(), password: z.string().min(8) }),
    handler: async () => ({ ok: true }),
    ...openToAll,
  });
  // Same abort path TenantDb uses (signal.throwIfAborted()), without a DB.
  r.queryHandler({
    name: "abort-probe",
    ...noInput,
    handler: async (_query, ctx) => {
      ctx.lifecycle.signal?.throwIfAborted();
      return { ok: true };
    },
  });
  r.queryHandler({
    name: "abort-mid-request",
    ...noInput,
    handler: async (_query, ctx) => {
      await Promise.resolve();
      midRequestController.abort();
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
      parallelReadsController.abort();
      const withDbSpan = createTenantDbStatementRunner({
        signal: ctx.lifecycle.signal,
        tenantId: TestUsers.admin.tenantId,
        mode: "tenant",
      });
      const select = () => withDbSpan("select", parallelReadsTable, async () => 1);
      const read = async () => {
        await Promise.resolve();
        return select();
      };
      return { results: await Promise.all([read(), read(), select(), select()]) };
    },
  });
  r.streamHandler({
    name: "abort-before-first-yield",
    ...noInput,
    handler: async function* (_query, ctx) {
      ctx.lifecycle.signal?.throwIfAborted();
      yield { ok: true };
    },
  });
});

const { app, jwt } = buildServer({
  registry: createRegistry([boomFeature]),
  context: {},
  jwtSecret: JWT_SECRET,
});

async function send(
  type: unknown,
  payload: unknown = {},
  { path = "/api/query", signal }: { path?: string; signal?: AbortSignal } = {},
) {
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  const warnSpy = spyOn(console, "warn").mockImplementation((...args) => {
    warnings.push(args);
  });
  const errorSpy = spyOn(console, "error").mockImplementation((...args) => {
    errors.push(args);
  });
  try {
    const token = await jwt.sign(TestUsers.admin);
    const res = await app.request(
      new Request(`http://test.local${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ type, payload }),
        signal,
      }),
    );
    return { status: res.status, warnings, errors };
  } finally {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  }
}

function abortedSignal(): AbortSignal {
  const controller = new AbortController();
  controller.abort();
  return controller.signal;
}

// Match on the namespaced message so unrelated console noise can't false-fire.
function logLine(calls: unknown[][], message: string): unknown[] | undefined {
  return calls.find((args) => typeof args[0] === "string" && args[0].includes(message));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function logData(calls: unknown[][], message: string): Record<string, unknown> | undefined {
  const data = logLine(calls, message)?.[1];
  return isRecord(data) ? data : undefined;
}

// logServerFault emits "handler failed" for 5xx and "handler rejected" (warn) for 4xx.
const faultLine = (errors: unknown[][]) => logLine(errors, "[api] handler failed");
const rejection = (warnings: unknown[][]) => logData(warnings, "[api] handler rejected");
const abortWarning = (warnings: unknown[][]) =>
  logLine(warnings, "[api] request aborted by client");

describe("HTTP layer logs unexpected 5xx faults", () => {
  test("a throwing query 500s AND the cause stack reaches the log", async () => {
    const { status, errors } = await send("boom:query:explode");
    expect(status).toBe(500);
    expect(faultLine(errors)).toBeDefined();
    const logged = JSON.stringify(faultLine(errors));
    expect(logged).toContain("boom:query:explode"); // which handler 500'd
    expect(logged).toContain("disk on fire"); // the cause — the line that was missing in prod
  });

  test("a throwing write 500s AND its cause reaches the log (reraise keeps the cause)", async () => {
    const { status, errors } = await send("boom:write:explode", {}, { path: "/api/write" });
    expect(status).toBe(500);
    expect(logData(errors, "[api] handler failed")).toMatchObject({
      type: "boom:write:explode",
      cause: "disk on fire during write",
    });
  });

  test("a 404 stays off the error level (client outcome, not a server fault)", async () => {
    const { status, errors } = await send("nope:query:nothing");
    expect(status).toBe(404);
    expect(faultLine(errors)).toBeUndefined();
  });

  test("a pre-aborted client signal 499s and logs a warn, not '[api] handler failed'", async () => {
    const signal = abortedSignal();
    const { status, warnings, errors } = await send("boom:query:abort-probe", {}, { signal });
    expect(status).toBe(499);
    expect(faultLine(errors)).toBeUndefined();
    expect(abortWarning(warnings)).toBeDefined();
    expect(logData(warnings, "[api] request aborted by client")).toMatchObject({
      status: 499,
      type: "boom:query:abort-probe",
    });
  });

  test("a client abort during a running query 499s with a warn and no error log", async () => {
    midRequestController = new AbortController();
    const { status, warnings, errors } = await send(
      "boom:query:abort-mid-request",
      {},
      { signal: midRequestController.signal },
    );
    expect(status).toBe(499);
    expect(faultLine(errors)).toBeUndefined();
    expect(abortWarning(warnings)).toBeDefined();
  });

  test("parallel reads after a client abort 499, no unhandledRejection, then 200", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown) => {
      unhandled.push(err);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      parallelReadsController = new AbortController();
      const { status, warnings, errors } = await send(
        "boom:query:abort-parallel-reads",
        {},
        { signal: parallelReadsController.signal },
      );
      expect(status).toBe(499);
      expect(faultLine(errors)).toBeUndefined();
      expect(abortWarning(warnings)).toBeDefined();

      // unhandledRejection fires after the microtask queue drains.
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toHaveLength(0);

      const next = await send("boom:query:login", { email: "a@b.de", password: "12345678" });
      expect(next.status).toBe(200);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("a pre-aborted signal on /api/stream 499s before the first yield, warn only", async () => {
    const { status, warnings, errors } = await send(
      "boom:stream:abort-before-first-yield",
      {},
      { path: "/api/stream", signal: abortedSignal() },
    );
    expect(status).toBe(499);
    expect(faultLine(errors)).toBeUndefined();
    expect(abortWarning(warnings)).toBeDefined();
  });

  test("a pre-aborted signal still 500s + logs when the handler fails for another reason", async () => {
    const { status, errors } = await send("boom:query:explode", {}, { signal: abortedSignal() });
    expect(status).toBe(500);
    expect(faultLine(errors)).toBeDefined();
  });
});

describe("HTTP layer logs 4xx client faults on warn", () => {
  let previousLogLevel: string | undefined;

  beforeEach(() => {
    previousLogLevel = process.env["LOG_LEVEL"];
    process.env["LOG_LEVEL"] = "info";
  });

  afterEach(() => {
    if (previousLogLevel === undefined) delete process.env["LOG_LEVEL"];
    else process.env["LOG_LEVEL"] = previousLogLevel;
  });

  test("a 422 leaves a log line with status, code and duration", async () => {
    const { status, warnings } = await send("boom:query:decode");
    expect(status).toBe(422);
    const logged = rejection(warnings);
    expect(logged).toMatchObject({ status: 422, code: "unprocessable", type: "boom:query:decode" });
    expect(logged?.["durationMs"]).toBeGreaterThanOrEqual(0);
  });

  const invalidLogin = { email: "nope", password: "short" };
  test.each([
    ["429", "boom:query:throttled", {}, 429, "rate_limited"],
    ["400 validation failure", "boom:query:login", invalidLogin, 400, "validation_error"],
  ])("a %s leaves a log line", async (_name, type, payload, expectedStatus, code) => {
    const { status, warnings } = await send(type, payload);
    expect(status).toBe(expectedStatus);
    expect(rejection(warnings)).toMatchObject({ status: expectedStatus, code });
  });

  test("a 404 leaves a log line and truncates the client-supplied type", async () => {
    const { status, warnings } = await send(`ghost:query:${"x".repeat(500)}`);
    expect(status).toBe(404);
    const loggedType = rejection(warnings)?.["type"];
    expect(typeof loggedType).toBe("string");
    expect(String(loggedType).length).toBeLessThanOrEqual(120);
  });

  test("a non-string type yields a clean 400 and no error-level log", async () => {
    const { status, errors } = await send({ name: "ghost:query:x" });
    expect(status).toBe(400);
    expect(faultLine(errors)).toBeUndefined();
  });

  test("the 4xx line carries no submitted values, no message, no details, no stack", async () => {
    const { warnings } = await send("boom:query:login", {
      email: "victim-at-example.com",
      password: "hunter2-super-secret",
      apiKey: "sk-live-0000000000",
    });
    const logged = rejection(warnings);
    expect(logged).toBeDefined();
    const keys = Object.keys(logged ?? {}).sort();
    expect(keys).toEqual(["code", "durationMs", "requestId", "status", "type"]);
    const serialized = JSON.stringify(logged);
    expect(serialized).not.toContain("victim-at-example.com");
    expect(serialized).not.toContain("hunter2-super-secret");
    expect(serialized).not.toContain("sk-live-0000000000");
  });

  test("a 422 does NOT reach the error level (5xx contract unchanged)", async () => {
    const { errors } = await send("boom:query:decode");
    expect(faultLine(errors)).toBeUndefined();
  });

  test("LOG_LEVEL=error silences the 4xx lines but keeps 5xx", async () => {
    process.env["LOG_LEVEL"] = "error";

    const rejected = await send("boom:query:decode");
    expect(rejected.status).toBe(422);
    expect(rejection(rejected.warnings)).toBeUndefined();

    const exploded = await send("boom:query:explode");
    expect(exploded.status).toBe(500);
    expect(faultLine(exploded.errors)).toBeDefined();
  });
});
