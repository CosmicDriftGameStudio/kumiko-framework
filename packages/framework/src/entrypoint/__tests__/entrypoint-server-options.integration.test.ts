// runProdApp spreads errorDocs and instanceId into ApiEntrypointOptions. A spread skips the
// excess-property check, so a field missing from that type is dropped without a compile error.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { type BunTestDb, createTestDb } from "../../db/__tests__/query/bun-test-db.ts";
import { createRegistry, defineFeature, validateBoot } from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { createLifecycle } from "../../lifecycle/index.ts";
import { SHARED_INSTANCE_SENTINEL } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createApiEntrypoint, createWorkerEntrypoint } from "../index.ts";

const APP_REASON = "order_locked";
const DOCS_BASE_URL = "https://docs.acme.example";
const JWT = "server-options-test-secret-must-be-32-chars!";

const failingFeature = defineFeature("docsdemo", (r) => {
  r.writeHandler({
    name: "fail",
    schema: z.object({}),
    handler: async () => writeFailure(new UnprocessableError(APP_REASON)),
    access: { roles: ["Admin"] },
  });
});

let testDb: BunTestDb;
let testRedis: TestRedis;

beforeAll(async () => {
  [testDb, testRedis] = await Promise.all([createTestDb(), createTestRedis()]);
});

afterAll(async () => {
  await Promise.all([testDb.cleanup(), testRedis.cleanup()]);
});

describe("r.startCheck", () => {
  const needsCredential = defineFeature("needscredential", (r) => {
    r.startCheck(() => {
      throw new Error("needscredential: missing apiKey");
    });
  });

  test("boot validation passes, the start of a process without a job runner does not", async () => {
    expect(() => validateBoot([needsCredential])).not.toThrow();
    const api = createApiEntrypoint({
      rowLevelSecurity: "off",
      registry: createRegistry([needsCredential]),
      context: { db: testDb.db, redis: testRedis.redis },
      jwtSecret: JWT,
    });
    try {
      await expect(api.start()).rejects.toThrow("needscredential: missing apiKey");
    } finally {
      await api.stop();
    }
  });
});

describe("createApiEntrypoint server options", () => {
  test("errorDocs reaches the server: an app reason links to the app docs", async () => {
    const api = createApiEntrypoint({
      rowLevelSecurity: "off",
      registry: createRegistry([failingFeature]),
      context: { db: testDb.db, redis: testRedis.redis },
      jwtSecret: JWT,
      errorDocs: { baseUrl: DOCS_BASE_URL, reasons: [APP_REASON] },
    });
    try {
      const token = await api.jwt.sign(TestUsers.admin);
      const res = await api.app.request("/api/write", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ type: "docsdemo:write:fail", payload: {} }),
      });
      expect(await res.json()).toMatchObject({
        error: { docsUrl: `${DOCS_BASE_URL}/errors/${APP_REASON}` },
      });
    } finally {
      await api.stop();
    }
  });

  test("instanceId reaches the server: the reserved sentinel is rejected at boot", () => {
    expect(() =>
      createApiEntrypoint({
        rowLevelSecurity: "off",
        registry: createRegistry([failingFeature]),
        context: { db: testDb.db, redis: testRedis.redis },
        jwtSecret: JWT,
        instanceId: SHARED_INSTANCE_SENTINEL,
      }),
    ).toThrow(/cannot equal the reserved sentinel/);
  });
});

describe("createWorkerEntrypoint server options", () => {
  test("instanceId reaches the worker server: the reserved sentinel is rejected at boot", async () => {
    // The job runner is built before the server; drain its hook after the throw.
    const lifecycle = createLifecycle({ startReady: true });
    const { host, port, db } = testRedis.redis.options;
    try {
      expect(() =>
        createWorkerEntrypoint({
          rowLevelSecurity: "off",
          registry: createRegistry([failingFeature]),
          context: { db: testDb.db, redis: testRedis.redis },
          jwtSecret: JWT,
          redisUrl: `redis://${host}:${port}/${db}`,
          lifecycle,
          instanceId: SHARED_INSTANCE_SENTINEL,
        }),
      ).toThrow(/cannot equal the reserved sentinel/);
    } finally {
      await lifecycle.drain();
    }
  });
});
