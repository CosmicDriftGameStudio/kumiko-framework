import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createDbConnection, tableExists } from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  NotFoundError,
  UnprocessableError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { databaseExists } from "@cosmicdrift/kumiko-framework/internal/stack-support";
import {
  createNoopProvider,
  resolveObservabilityWiring,
} from "@cosmicdrift/kumiko-framework/observability";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { createManualClock } from "../../helpers/manual-clock.ts";
import { setupTestStackForSuite } from "../../helpers/test-stack-for-suite.ts";
import { adminUrlOf, requireEnv } from "../db.ts";
import { setupTestStack, type TestStack } from "../test-stack.ts";

const { admin } = TestUsers;
const METRICS_TOKEN = "setup-test-stack-metrics-token-minimum-32-chars!!";

const entityNamed = (name: string) =>
  createEntity({
    name,
    table: `stage_${name}`,
    fields: { label: createTextField({ personal: false, reason: "test_fixture", required: true }) },
  });

const oneEntityFeature = defineFeature("one-entity", (r) => {
  r.entity(entityNamed("widget"));
});

const stageFeature = defineFeature("stage", (r) => {
  r.entity(entityNamed("gadget"));
  r.entity(entityNamed("box"));
  r.writeHandler({
    name: "echo",
    schema: z.object({ note: z.string().min(1) }),
    access: { roles: ["Admin"] },
    handler: async ({ payload, user }) => ({
      isSuccess: true,
      data: { note: payload.note, userId: user.id },
    }),
  });
  r.writeHandler({
    name: "boom",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async () =>
      writeFailure(new UnprocessableError("stage-boom", { i18nKey: "errors.unprocessable" })),
  });
  r.writeHandler({
    name: "read-now",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async (_event, ctx) => ({ isSuccess: true, data: ctx.tz.now().toString() }),
  });
  r.queryHandler({
    name: "lookup",
    schema: z.object({ id: z.string().min(1) }),
    access: { roles: ["Admin"] },
    handler: async ({ payload: { id } }) => {
      if (id === "missing") throw new NotFoundError("thing", id, { i18nKey: "errors.notFound" });
      return { id, ok: true };
    },
  });
  r.queryHandler({
    name: "twice-a-minute",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    rateLimit: { per: "user", limit: 2, windowSeconds: 60 },
    handler: async () => ({ ok: true }),
  });
});

const features = [oneEntityFeature, stageFeature];
const nowOf = (stack: TestStack) => stack.http.writeOk<string>("stage:write:read-now", {}, admin);
const scrape = (stack: TestStack, path: string, token?: string) =>
  stack.app.request(path, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);

function metricsWiring() {
  const wiring = resolveObservabilityWiring(METRICS_TOKEN);
  if (!("metrics" in wiring)) throw new Error("resolveObservabilityWiring did not wire metrics");
  return wiring;
}

describe("setupTestStack", () => {
  const plain = setupTestStackForSuite(() => ({ features }));
  const pinned = setupTestStackForSuite(() => ({
    features,
    ...metricsWiring(),
    now: "2031-05-06T07:08:09Z",
  }));

  test("creates the table of every r.entity()", async () => {
    const existing = await Promise.all(
      ["widget", "gadget", "box", "never_declared"].map((name) =>
        tableExists(plain.db, `public.stage_${name}`),
      ),
    );
    expect(existing).toEqual([true, true, true, false]);
  });

  test("without options there is no manual clock and no /metrics", async () => {
    expect(plain.clock).toBeUndefined();
    expect((await scrape(plain, "/metrics", METRICS_TOKEN)).status).toBe(404);
  });

  test("metrics are wired as in prod: behind the token, with the requests so far", async () => {
    // kumiko_http_requests_total is only recorded by the http middleware, after a real request.
    await pinned.http.command("stage:write:echo", { note: "counted" }, admin);

    expect((await scrape(pinned, "/metrics")).status).toBe(401);
    expect((await scrape(pinned, "/metrics", "wrong-token")).status).toBe(401);
    const scraped = await scrape(pinned, "/metrics", METRICS_TOKEN);
    expect(scraped.status).toBe(200);
    expect(scraped.headers.get("Content-Type")).toMatch(/openmetrics-text/);
    expect(await scraped.text()).toMatch(
      /kumiko_http_requests_total\{[^}]*route="\/api\/command"[^}]*\} 1/,
    );
  });

  test("now pins ctx.tz.now() and x-kumiko-now, stack.clock moves it", async () => {
    expect(await nowOf(pinned)).toBe("2031-05-06T07:08:09Z");
    const answer = await pinned.http.query("stage:query:lookup", { id: "abc" }, admin);
    expect(answer.headers.get("x-kumiko-now")).toBe("2031-05-06T07:08:09.000Z");

    pinned.clock?.advance({ hours: 1 });
    expect(await nowOf(pinned)).toBe("2031-05-06T08:08:09Z");
  });

  describe("with an Instant as now and another metrics path", () => {
    const stack = setupTestStackForSuite(() => {
      const { metrics, observability } = metricsWiring();
      return {
        features,
        observability,
        metrics: { ...metrics, path: "/internal/metrics" },
        now: Temporal.Instant.from("2032-01-02T03:04:05Z"),
      };
    });

    test("the clock stands at the Instant", async () => {
      expect(await nowOf(stack)).toBe("2032-01-02T03:04:05Z");
    });

    test("metrics are served at that path only", async () => {
      expect((await scrape(stack, "/metrics", METRICS_TOKEN)).status).toBe(404);
      const scraped = await scrape(stack, "/internal/metrics", METRICS_TOKEN);
      expect(scraped.status).toBe(200);
      expect(scraped.headers.get("Content-Type")).toMatch(/openmetrics-text/);
    });
  });

  // A describe of its own: the borrower has to be cleaned up before the owner of the Redis.
  describe("with sharedRedisWith and a clock in extraContext", () => {
    const borrower = setupTestStackForSuite(() => ({
      features,
      sharedRedisWith: plain,
      now: "2031-05-06T07:08:09Z",
      extraContext: { clock: createManualClock(Temporal.Instant.from("2040-09-09T09:09:09Z")) },
    }));

    test("extraContext.clock wins over now", async () => {
      expect(await nowOf(borrower)).toBe("2040-09-09T09:09:09Z");
      expect(borrower.clock?.now().toString()).toBe("2040-09-09T09:09:09Z");
    });

    test("shares the namespace of the owner on a connection of its own", () => {
      expect(borrower.redis.keyPrefix).toBe(plain.redis.keyPrefix);
      expect(borrower.redis.redis).not.toBe(plain.redis.redis);
    });

    test("a rate limit used up on the owner blocks the borrower, no other stack", async () => {
      const statuses: number[] = [];
      for (const stack of [plain, plain, borrower, pinned]) {
        const response = await stack.http.query("stage:query:twice-a-minute", {}, admin);
        statuses.push(response.status);
      }
      expect(statuses).toEqual([200, 200, 429, 200]);
    });
  });

  describe("stack.http", () => {
    const correlated = { "X-Correlation-ID": "corr-42" };

    test("writeOk and queryOk return what the handler returns", async () => {
      expect(
        await plain.http.writeOk<unknown>("stage:write:echo", { note: "hello" }, admin),
      ).toEqual({ note: "hello", userId: admin.id });
      expect(await plain.http.queryOk("stage:query:lookup", { id: "abc" }, admin)).toEqual({
        id: "abc",
        ok: true,
      });
    });

    test("writeErr and queryErr return the error with its status", async () => {
      expect(await plain.http.writeErr("stage:write:boom", {}, admin)).toMatchObject({
        code: "unprocessable",
        httpStatus: 422,
        i18nKey: "errors.unprocessable",
      });
      expect(
        await plain.http.queryErr("stage:query:lookup", { id: "missing" }, admin),
      ).toMatchObject({ code: "not_found", httpStatus: 404 });
    });

    test("writeOk throws when the write fails, so no suite can miss it", async () => {
      await expect(plain.http.writeOk("stage:write:boom", {}, admin)).rejects.toThrow(
        /stage:write:boom/,
      );
    });

    test("batch returns one result per command", async () => {
      const response = await plain.http.batch(
        ["a", "b"].map((note) => ({ type: "stage:write:echo", payload: { note } })),
        admin,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        isSuccess: true,
        results: [{ data: { note: "a" } }, { data: { note: "b" } }],
      });
    });

    test("writeWithHeaders and queryWithHeaders send extra headers next to the login", async () => {
      const { http } = plain;
      const written = await http.writeWithHeaders(
        "stage:write:echo",
        { note: "hdr" },
        admin,
        correlated,
      );
      const queried = await http.queryWithHeaders(
        "stage:query:lookup",
        { id: "abc" },
        admin,
        correlated,
      );
      for (const response of [written, queried]) {
        expect(response.status).toBe(200);
        expect(response.headers.get("X-Correlation-ID")).toBe("corr-42");
      }
      expect(await written.json()).toMatchObject({ isSuccess: true, data: { note: "hdr" } });
      expect(await queried.json()).toMatchObject({ data: { id: "abc", ok: true } });
    });
  });
});

describe("a setupTestStack that fails", () => {
  test("names the option when now is no date", async () => {
    await expect(setupTestStack({ features, now: "not-a-date" })).rejects.toThrow(
      /option "now" must be an ISO instant/,
    );
  });

  // The caller never gets a stack back, so setupTestStack itself has to drop what already exists.
  test("drops its database when the extraContext factory throws", async () => {
    const dbName = `kumiko_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const adminDb = createDbConnection({
      url: adminUrlOf(requireEnv("TEST_DATABASE_URL")),
      maxConnections: 1,
      rowLevelSecurity: "off",
    });
    try {
      await expect(
        setupTestStack({
          features: [],
          dbName,
          extraContext: () => {
            throw new Error("extraContext exploded");
          },
        }),
      ).rejects.toThrow(/extraContext exploded/);
      expect(await databaseExists(adminDb.db, dbName)).toBe(false);
    } finally {
      await adminDb.close();
    }
  });

  test("shuts observability down once when a boot gate of the job runner fails", async () => {
    let shutdowns = 0;
    const failingGateFeature = defineFeature("failinggate", (r) => {
      r.job({
        name: "gate",
        trigger: { manual: true },
        bootGate: true,
        handler: async () => {
          throw new Error("boot gate refused");
        },
      });
    });

    await expect(
      setupTestStack({
        features: [failingGateFeature],
        jobs: { consumerLane: "worker" },
        observability: {
          ...createNoopProvider(),
          shutdown: async () => {
            shutdowns++;
          },
        },
      }),
    ).rejects.toThrow(/boot gate refused/);
    expect(shutdowns).toBe(1);
  });
});

test("after cleanup() reading a field names it, and a second cleanup() is harmless", async () => {
  const stack = await setupTestStack({ features: [] });
  await stack.cleanup();

  expect(() => stack.db).toThrow('TestStack: "db" was read after cleanup()');
  expect(() => stack.registry).toThrow('TestStack: "registry" was read after cleanup()');
  await stack.cleanup();
  expect(Object.keys(stack)).toContain("cleanup");
});
