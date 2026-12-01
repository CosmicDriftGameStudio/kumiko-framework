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

let midRequestController = new AbortController();
let parallelReadsController = new AbortController();
const parallelReadsTable = pgTable("abort_parallel_reads", {
  id: serial("id").primaryKey(),
});

const boomFeature = defineFeature("boom", (r) => {
  r.queryHandler({
    name: "explode",
    schema: z.object({}),
    handler: async () => {
      throw new Error("disk on fire");
    },
    ...openToAll,
  });
  r.writeHandler({
    name: "explode",
    schema: z.object({}),
    handler: async () => {
      throw new Error("disk on fire during write");
    },
    ...openToAll,
  });
  r.queryHandler({
    name: "decode",
    schema: z.object({}),
    handler: async () => {
      throw new UnprocessableError("vin_not_decodable", {
        details: { vin: "WDB0000000SECRET" },
      });
    },
    ...openToAll,
  });
  r.queryHandler({
    name: "throttled",
    schema: z.object({}),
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
    ...openToAll,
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
    schema: z.object({}),
    handler: async (_query, ctx) => {
      ctx.lifecycle.signal?.throwIfAborted();
      return { ok: true };
    },
    ...openToAll,
  });
  r.queryHandler({
    name: "abort-mid-request",
    schema: z.object({}),
    handler: async (_query, ctx) => {
      await Promise.resolve();
      midRequestController.abort();
      ctx.lifecycle.signal?.throwIfAborted();
      return { ok: true };
    },
    ...openToAll,
  });
  // Real statement runner (no DB): four parallel reads started after the client aborted.
  r.queryHandler({
    name: "abort-parallel-reads",
    schema: z.object({}),
    handler: async (_query, ctx) => {
      await Promise.resolve();
      parallelReadsController.abort();
      const withDbSpan = createTenantDbStatementRunner({
        signal: ctx.lifecycle.signal,
        tenantId: TestUsers.admin.tenantId,
        mode: "tenant",
      });
      const read = async () => {
        await Promise.resolve();
        return withDbSpan("select", parallelReadsTable, async () => 1);
      };
      const results = await Promise.all([
        read(),
        read(),
        withDbSpan("select", parallelReadsTable, async () => 1),
        withDbSpan("select", parallelReadsTable, async () => 1),
      ]);
      return { results };
    },
    ...openToAll,
  });
  r.streamHandler({
    name: "abort-before-first-yield",
    schema: z.object({}),
    handler: async function* (_query, ctx) {
      ctx.lifecycle.signal?.throwIfAborted();
      yield { ok: true };
    },
    ...openToAll,
  });
});

const { app, jwt } = buildServer({
  registry: createRegistry([boomFeature]),
  context: {},
  jwtSecret: JWT_SECRET,
});

async function auth(): Promise<Record<string, string>> {
  const token = await jwt.sign(TestUsers.admin);
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

// Find the `[api] handler failed` line our logServerFault emits (createFallback
// Logger console-falls-back to `console.error("[api] handler failed", data)`).
// Match on the namespaced message so unrelated console noise can't false-fire.
function apiFaultLog(calls: unknown[][]): string | undefined {
  const hit = calls.find(
    (args) => typeof args[0] === "string" && args[0].includes("[api] handler failed"),
  );
  return hit ? JSON.stringify(hit) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// The `[api] handler rejected` warn line logServerFault emits for 4xx.
function apiRejectionLog(calls: unknown[][]): Record<string, unknown> | undefined {
  const hit = calls.find(
    (args) => typeof args[0] === "string" && args[0].includes("[api] handler rejected"),
  );
  return isRecord(hit?.[1]) ? hit[1] : undefined;
}

async function queryWithCapturedWarnings(
  type: string,
  payload: unknown,
): Promise<{ status: number; warnings: unknown[][]; errors: unknown[][] }> {
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  const warnSpy = spyOn(console, "warn").mockImplementation((...args) => {
    warnings.push(args);
  });
  const errorSpy = spyOn(console, "error").mockImplementation((...args) => {
    errors.push(args);
  });
  try {
    const res = await app.request("/api/query", {
      method: "POST",
      headers: await auth(),
      body: JSON.stringify({ type, payload }),
    });
    return { status: res.status, warnings, errors };
  } finally {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  }
}

function apiAbortWarning(warnings: unknown[][]): unknown[] | undefined {
  return warnings.find(
    (args) => typeof args[0] === "string" && args[0].includes("[api] request aborted by client"),
  );
}

async function requestWithAbortSignal(
  path: string,
  type: string,
  signal: AbortSignal,
): Promise<{ status: number; warnings: unknown[][]; errors: unknown[][] }> {
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  const warnSpy = spyOn(console, "warn").mockImplementation((...args) => {
    warnings.push(args);
  });
  const errorSpy = spyOn(console, "error").mockImplementation((...args) => {
    errors.push(args);
  });
  try {
    const res = await app.request(
      new Request(`http://test.local${path}`, {
        method: "POST",
        headers: await auth(),
        body: JSON.stringify({ type, payload: {} }),
        signal,
      }),
    );
    return { status: res.status, warnings, errors };
  } finally {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  }
}

describe("HTTP layer logs unexpected 5xx faults", () => {
  test("a throwing query 500s AND the cause stack reaches the log", async () => {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "error").mockImplementation((...args) => {
      calls.push(args);
    });
    try {
      const res = await app.request("/api/query", {
        method: "POST",
        headers: await auth(),
        body: JSON.stringify({ type: "boom:query:explode", payload: {} }),
      });
      expect(res.status).toBe(500);
      const logged = apiFaultLog(calls);
      expect(logged).toBeDefined();
      expect(logged).toContain("boom:query:explode"); // which handler 500'd
      expect(logged).toContain("disk on fire"); // the cause — the line that was missing in prod
    } finally {
      spy.mockRestore();
    }
  });

  test("a throwing write 500s AND its cause reaches the log (reraise keeps the cause)", async () => {
    const calls: unknown[][] = [];
    const spy = spyOn(console, "error").mockImplementation((...args) => {
      calls.push(args);
    });
    try {
      const res = await app.request("/api/write", {
        method: "POST",
        headers: await auth(),
        body: JSON.stringify({ type: "boom:write:explode", payload: {} }),
      });
      expect(res.status).toBe(500);
      const hit = calls.find(
        (args) => typeof args[0] === "string" && args[0].includes("[api] handler failed"),
      );
      const data = hit?.[1];
      expect(isRecord(data)).toBe(true);
      if (!isRecord(data)) return;
      expect(data["type"]).toBe("boom:write:explode");
      expect(data["cause"]).toBe("disk on fire during write");
    } finally {
      spy.mockRestore();
    }
  });

  test("a 404 stays off the error level (it is a client outcome, not a server fault)", async () => {
    const { status, errors } = await queryWithCapturedWarnings("nope:query:nothing", {});
    expect(status).toBe(404);
    expect(apiFaultLog(errors)).toBeUndefined();
  });

  test("a pre-aborted client signal 499s and logs a warn, not '[api] handler failed'", async () => {
    const controller = new AbortController();
    controller.abort();
    const warnings: unknown[][] = [];
    const errors: unknown[][] = [];
    const warnSpy = spyOn(console, "warn").mockImplementation((...args) => {
      warnings.push(args);
    });
    const errorSpy = spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args);
    });
    try {
      const res = await app.request(
        new Request("http://test.local/api/query", {
          method: "POST",
          headers: await auth(),
          body: JSON.stringify({ type: "boom:query:abort-probe", payload: {} }),
          signal: controller.signal,
        }),
      );
      expect(res.status).toBe(499);
      expect(apiFaultLog(errors)).toBeUndefined();
      const hit = warnings.find(
        (args) =>
          typeof args[0] === "string" && args[0].includes("[api] request aborted by client"),
      );
      expect(hit).toBeDefined();
      const data = hit?.[1];
      expect(isRecord(data)).toBe(true);
      if (!isRecord(data)) return;
      expect(data["status"]).toBe(499);
      expect(data["type"]).toBe("boom:query:abort-probe");
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  test("a client abort during a running query 499s with a warn and no error log", async () => {
    midRequestController = new AbortController();
    const { status, warnings, errors } = await requestWithAbortSignal(
      "/api/query",
      "boom:query:abort-mid-request",
      midRequestController.signal,
    );
    expect(status).toBe(499);
    expect(apiFaultLog(errors)).toBeUndefined();
    expect(apiAbortWarning(warnings)).toBeDefined();
  });

  test("parallel reads after a client abort 499 without unhandledRejection and the next request is 200", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown) => {
      unhandled.push(err);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      parallelReadsController = new AbortController();
      const { status, warnings, errors } = await requestWithAbortSignal(
        "/api/query",
        "boom:query:abort-parallel-reads",
        parallelReadsController.signal,
      );
      expect(status).toBe(499);
      expect(apiFaultLog(errors)).toBeUndefined();
      expect(apiAbortWarning(warnings)).toBeDefined();

      // unhandledRejection fires after the microtask queue drains.
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toHaveLength(0);

      const next = await app.request("/api/query", {
        method: "POST",
        headers: await auth(),
        body: JSON.stringify({
          type: "boom:query:login",
          payload: { email: "a@b.de", password: "12345678" },
        }),
      });
      expect(next.status).toBe(200);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("a pre-aborted client signal on /api/stream 499s before the first yield with a warn, no error log", async () => {
    const controller = new AbortController();
    controller.abort();
    const { status, warnings, errors } = await requestWithAbortSignal(
      "/api/stream",
      "boom:stream:abort-before-first-yield",
      controller.signal,
    );
    expect(status).toBe(499);
    expect(apiFaultLog(errors)).toBeUndefined();
    expect(apiAbortWarning(warnings)).toBeDefined();
  });

  test("a pre-aborted client signal still 500s + logs when the handler fails for an unrelated reason", async () => {
    const controller = new AbortController();
    controller.abort();
    const calls: unknown[][] = [];
    const spy = spyOn(console, "error").mockImplementation((...args) => {
      calls.push(args);
    });
    try {
      const res = await app.request(
        new Request("http://test.local/api/query", {
          method: "POST",
          headers: await auth(),
          body: JSON.stringify({ type: "boom:query:explode", payload: {} }),
          signal: controller.signal,
        }),
      );
      expect(res.status).toBe(500);
      expect(apiFaultLog(calls)).toBeDefined();
    } finally {
      spy.mockRestore();
    }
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
    const { status, warnings } = await queryWithCapturedWarnings("boom:query:decode", {});
    expect(status).toBe(422);
    const logged = apiRejectionLog(warnings);
    expect(logged).toBeDefined();
    expect(logged?.["status"]).toBe(422);
    expect(logged?.["code"]).toBe("unprocessable");
    expect(logged?.["type"]).toBe("boom:query:decode");
    expect(typeof logged?.["durationMs"]).toBe("number");
    expect(logged?.["durationMs"]).toBeGreaterThanOrEqual(0);
  });

  test("a 429 leaves a log line", async () => {
    const { status, warnings } = await queryWithCapturedWarnings("boom:query:throttled", {});
    expect(status).toBe(429);
    expect(apiRejectionLog(warnings)?.["status"]).toBe(429);
    expect(apiRejectionLog(warnings)?.["code"]).toBe("rate_limited");
  });

  test("a 400 validation failure leaves a log line", async () => {
    const { status, warnings } = await queryWithCapturedWarnings("boom:query:login", {
      email: "nope",
      password: "short",
    });
    expect(status).toBe(400);
    expect(apiRejectionLog(warnings)?.["status"]).toBe(400);
    expect(apiRejectionLog(warnings)?.["code"]).toBe("validation_error");
  });

  test("a 404 leaves a log line and truncates the client-supplied type", async () => {
    const longType = `ghost:query:${"x".repeat(500)}`;
    const { status, warnings } = await queryWithCapturedWarnings(longType, {});
    expect(status).toBe(404);
    const loggedType = apiRejectionLog(warnings)?.["type"];
    expect(typeof loggedType).toBe("string");
    expect(String(loggedType).length).toBeLessThanOrEqual(120);
  });

  test("a non-string type yields a clean 400 and no error-level log", async () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    const errors: unknown[][] = [];
    const errorSpy = spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args);
    });
    try {
      const res = await app.request("/api/query", {
        method: "POST",
        headers: await auth(),
        body: JSON.stringify({ type: { name: "ghost:query:x" }, payload: {} }),
      });
      expect(res.status).toBe(400);
      expect(apiFaultLog(errors)).toBeUndefined();
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  test("the 4xx line carries no submitted values, no message, no details, no stack", async () => {
    const { warnings } = await queryWithCapturedWarnings("boom:query:login", {
      email: "victim-at-example.com",
      password: "hunter2-super-secret",
      apiKey: "sk-live-0000000000",
    });
    const logged = apiRejectionLog(warnings);
    expect(logged).toBeDefined();
    expect(Object.keys(logged ?? {}).sort()).toEqual([
      "code",
      "durationMs",
      "requestId",
      "status",
      "type",
    ]);
    const serialized = JSON.stringify(logged);
    expect(serialized).not.toContain("victim-at-example.com");
    expect(serialized).not.toContain("hunter2-super-secret");
    expect(serialized).not.toContain("sk-live-0000000000");
  });

  test("a 422 does NOT reach the error level (5xx contract unchanged)", async () => {
    const { errors } = await queryWithCapturedWarnings("boom:query:decode", {});
    expect(apiFaultLog(errors)).toBeUndefined();
  });

  test("LOG_LEVEL=error silences the 4xx lines but keeps 5xx", async () => {
    process.env["LOG_LEVEL"] = "error";

    const rejected = await queryWithCapturedWarnings("boom:query:decode", {});
    expect(rejected.status).toBe(422);
    expect(apiRejectionLog(rejected.warnings)).toBeUndefined();

    const exploded = await queryWithCapturedWarnings("boom:query:explode", {});
    expect(exploded.status).toBe(500);
    expect(apiFaultLog(exploded.errors)).toBeDefined();
  });
});
