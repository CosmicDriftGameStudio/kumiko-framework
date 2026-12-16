import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  type TestRedis,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import type { ConfigAccessor, ConfigAccessorFactory } from "@cosmicdrift/kumiko-types/config";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import { type BunTestDb, createTestDb } from "../../db/__tests__/query/bun-test-db.ts";
import { createRegistry, defineFeature, type Registry } from "../../engine/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { createJobRunner, type JobRunner } from "../job-runner.ts";

const ownTenant = testTenantId(1);
const otherTenant = testTenantId(2);

// The stub answers with the tenant the accessor was built for, so the assertion proves which
// tenant's config a job reads without a config table.
const configAccessorFactory: ConfigAccessorFactory = (deps) =>
  (async () => `config-of-${deps.user.tenantId}`) as ConfigAccessor;

const auditEvents: EscapeHatchUseEvent[] = [];
let built = 0;
const seen: Array<{ kind: "system" | "tenant"; own: unknown; other: unknown }> = [];

const systemFeature = defineFeature("jobtenantscfg-system", (r) => {
  r.systemScope();
  r.job({
    name: "read",
    trigger: { manual: true },
    handler: async (_payload, ctx) => {
      const configFor = ctx.tenants?.config;
      if (!configFor) throw new Error("ctx.tenants.config missing in a r.systemScope() job");
      seen.push({
        kind: "system",
        own: await ctx.config?.("any:key"),
        other: await configFor(otherTenant)("any:key"),
      });
    },
  });
  r.job({
    name: "build-only",
    trigger: { manual: true },
    handler: async (_payload, ctx) => {
      ctx.tenants?.config?.(otherTenant);
      built += 1;
    },
  });
});

const tenantFeature = defineFeature("jobtenantscfg-tenant", (r) => {
  r.job({
    name: "read",
    trigger: { manual: true },
    handler: async (_payload, ctx) => {
      seen.push({ kind: "tenant", own: await ctx.config?.("any:key"), other: ctx.tenants });
    },
  });
});

let testDb: BunTestDb;
let testRedis: TestRedis;
let registry: Registry;
let jobRunner: JobRunner;

beforeAll(async () => {
  testDb = await createTestDb();
  testRedis = await createTestRedis();
  registry = createRegistry([systemFeature, tenantFeature]);
  const redisUrl = `redis://${testRedis.redis.options.host}:${testRedis.redis.options.port}/${testRedis.redis.options.db}`;
  jobRunner = createJobRunner({
    registry,
    context: {
      db: testDb.db,
      configAccessorFactory,
      _escapeHatchAuditSink: async (event) => {
        auditEvents.push(event);
      },
    },
    redisUrl,
    consumerLane: "worker",
    queueNamePrefix: testRunQueueNamePrefix("kumiko-job-tenants-config-test"),
    getActiveTenantIds: async () => [ownTenant],
  });
  await jobRunner.start();
});

afterAll(async () => {
  await jobRunner.stop();
  await testDb.cleanup();
  await testRedis.cleanup();
});

describe("job ctx.config and ctx.tenants.config", () => {
  test("a r.systemScope() job reads its own tenant's config and another tenant's", async () => {
    seen.length = 0;
    auditEvents.length = 0;
    await jobRunner.dispatch("jobtenantscfg-system:job:read", { tenantId: ownTenant });
    await waitFor(() => {
      const entry = seen.find((s) => s.kind === "system");
      expect(entry?.own).toBe(`config-of-${ownTenant}`);
      expect(entry?.other).toBe(`config-of-${otherTenant}`);
      expect(auditEvents.filter((e) => e.kind === "cross-tenant-read")).toHaveLength(1);
    });
  });

  test("building another tenant's accessor without reading a key reports nothing", async () => {
    built = 0;
    auditEvents.length = 0;
    await jobRunner.dispatch("jobtenantscfg-system:job:build-only", { tenantId: ownTenant });
    await waitFor(() => expect(built).toBe(1));
    expect(auditEvents.filter((e) => e.kind === "cross-tenant-read")).toHaveLength(0);
  });

  test("a job outside r.systemScope() has ctx.config but no cross-tenant access", async () => {
    seen.length = 0;
    await jobRunner.dispatch("jobtenantscfg-tenant:job:read", { tenantId: ownTenant });
    await waitFor(() => {
      const entry = seen.find((s) => s.kind === "tenant");
      expect(entry?.own).toBe(`config-of-${ownTenant}`);
      expect(entry?.other).toBeUndefined();
    });
  });
});
