import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { appendRaw } from "@cosmicdrift/kumiko-framework/event-store/admin-api";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createTenantDb,
  emptyStackBeforeEachTest,
  runJob,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createComplianceProfilesFeature } from "../../compliance-profiles/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { accessLogTable } from "../access-log.ts";
import {
  ESCAPE_HATCH_USE_AGGREGATE_TYPE,
  ESCAPE_HATCH_USED_EVENT,
} from "../escape-hatch-audit-sink.ts";
import { runEscapeHatchRetention } from "../run-escape-hatch-retention.ts";
import {
  DEFAULT_ESCAPE_HATCH_RETENTION_DAYS,
  ESCAPE_HATCH_RETENTION_DAYS_KEY,
} from "../web/constants.ts";
import { auditSuite } from "./audit-stage.ts";

type Seed = readonly [tenantId: TenantId, ageDays: number, targetTenantId?: TenantId];
type LogUnderRetention = {
  readonly job: string;
  readonly seed: (stack: TestStack, ...seed: Seed) => Promise<string>;
  readonly storedIds: (stack: TestStack) => Promise<readonly string[]>;
};

const daysAgo = (days: number) =>
  getTemporal()
    .Now.instant()
    .subtract({ hours: days * 24 });

const escapeHatchUses: LogUnderRetention = {
  job: "audit:job:escape-hatch-retention",
  async seed(stack, tenantId, ageDays, targetTenantId) {
    const aggregateId = generateId();
    await appendRaw(stack.db, {
      aggregateId,
      aggregateType: ESCAPE_HATCH_USE_AGGREGATE_TYPE,
      tenantId,
      expectedVersion: 0,
      type: ESCAPE_HATCH_USED_EVENT,
      payload: {
        handler: "seed",
        kind: targetTenantId ? "identity-switch" : "unsafe-raw",
        reason: "seed",
        actor: "system",
        ...(targetTenantId && { targetTenantId }),
      },
      metadata: { userId: "system" },
      createdAt: daysAgo(ageDays),
      createdBy: "system",
    });
    return aggregateId;
  },
  async storedIds(stack) {
    const where = { aggregateType: ESCAPE_HATCH_USE_AGGREGATE_TYPE };
    return (await storedEvents(stack.db, where)).map(({ aggregateId }) => aggregateId);
  },
};

const accessLog: LogUnderRetention = {
  job: "audit:job:access-log-retention",
  async seed(stack, tenantId, ageDays) {
    const id = generateId();
    await createTenantDb({
      db: stack.db,
      tenantId,
      mode: "system",
      reason: "test seeds access log rows",
    }).insertOne(accessLogTable, {
      id,
      tenantId,
      occurredAt: daysAgo(ageDays),
      actorId: "seed-actor",
      subjectType: "seed-doc",
      subjectId: "seed",
      action: "opened",
      details: {},
    });
    return id;
  },
  async storedIds(stack) {
    return (await selectMany<{ id: string }>(stack.db, accessLogTable)).map(({ id }) => id);
  },
};

/** Seeds named rows and returns a reader for the names of those still stored. */
async function seedRows(stack: TestStack, seeds: Record<string, Seed>, log = escapeHatchUses) {
  const names = new Map<string, string>();
  for (const [name, seed] of Object.entries(seeds)) {
    names.set(await log.seed(stack, ...seed), name);
  }
  // pruneEvents refuses to delete past the cursor of an active consumer.
  await drainEventConsumers(stack, ["system:consumer:sse-broadcast"]);
  return async () => {
    const stored = await log.storedIds(stack);
    return [...names].filter(([id]) => stored.includes(id)).map(([, name]) => name);
  };
}

const retentionOf = (days: number) =>
  createConfigResolver({ appOverrides: new Map([[ESCAPE_HATCH_RETENTION_DAYS_KEY, days]]) });

const prune = (
  { db, registry }: TestStack,
  options: Omit<Parameters<typeof runEscapeHatchRetention>[0], "db" | "registry" | "userId">,
) => runEscapeHatchRetention({ db, registry, userId: "system", ...options });

const jobs = { consumerLane: "worker", scheduleCronJobs: false } as const;

// eu-dsgvo keeps 24 months, a tenant without a profile falls back to 3 months.
describe("retention after the compliance profile of the tenant", () => {
  const { stack } = auditSuite({ features: [createComplianceProfilesFeature()], jobs });
  emptyStackBeforeEachTest(stack);

  async function newTenant(profile?: Record<string, string>) {
    const admin = userOfNewTenant();
    const { tenantId } = admin;
    const tenant = { id: tenantId, key: `retention-${generateId()}`, name: "Retention" };
    await stack.http.writeOk(TenantHandlers.create, tenant, TestUsers.systemAdmin);
    if (profile) {
      await stack.http.writeOk("compliance-profiles:write:set-profile", profile, admin);
    }
    return tenantId;
  }
  const dsgvo = { profileKey: "eu-dsgvo" };

  test.each([
    ["access log", accessLog],
    ["escape-hatch uses", escapeHatchUses],
  ])("%s: each tenant is pruned after its own profile", async (_case, log) => {
    const strict = await newTenant(dsgvo);
    const plain = await newTenant();
    const remaining = await seedRows(
      stack,
      {
        "dsgvo 100": [strict, 100],
        "dsgvo 800": [strict, 800],
        "plain 100": [plain, 100],
        "plain 800": [plain, 800],
      },
      log,
    );

    await runJob(stack, log.job);

    expect(await remaining()).toEqual(["dsgvo 100"]);
  });

  test("an override cannot shorten the retention of the profile", async () => {
    const override = JSON.stringify({ auditLog: { retention: { hours: 0 } } });
    const tenant = await newTenant({ ...dsgvo, override });
    const remaining = await seedRows(stack, { kept: [tenant, 100], expired: [tenant, 800] });

    await runJob(stack, escapeHatchUses.job);

    expect(await remaining()).toEqual(["kept"]);
  });

  test("a use recorded in the system tenant follows the profile of its target tenant", async () => {
    const target = await newTenant(dsgvo);
    const remaining = await seedRows(stack, {
      "targeted 100": [SYSTEM_TENANT_ID, 100, target],
      "untargeted 100": [SYSTEM_TENANT_ID, 100],
      "targeted 800": [SYSTEM_TENANT_ID, 800, target],
    });

    await runJob(stack, escapeHatchUses.job);

    expect(await remaining()).toEqual(["targeted 100"]);
  });

  test("the operator's config key is a floor for a profile that keeps less", async () => {
    const tenant = await newTenant();
    const remaining = await seedRows(stack, { kept: [tenant, 100], expired: [tenant, 400] });

    await prune(stack, { configResolver: retentionOf(365) });

    expect(await remaining()).toEqual(["kept"]);
  });

  test("a scan over several pages prunes every expired row and no other", async () => {
    const target = await newTenant(dsgvo);
    const seeds: Record<string, Seed> = {};
    for (let n = 0; n < 6; n++) {
      seeds[`expired ${n}`] = [SYSTEM_TENANT_ID, 800 + n];
      seeds[`kept ${n}`] = [SYSTEM_TENANT_ID, 100 + n, target];
    }
    seeds["expired in a tenant"] = [await newTenant(), 800];
    const remaining = await seedRows(stack, seeds);

    const { deletedCount } = await prune(stack, { configResolver: undefined, scanPageSize: 2 });

    expect(deletedCount).toBe(7);
    expect(await remaining()).toEqual([0, 1, 2, 3, 4, 5].map((n) => `kept ${n}`));
  });
});

describe("escape-hatch retention without compliance profiles", () => {
  const { stack } = auditSuite({
    jobs,
    extraContext: () => ({ configResolver: retentionOf(30) }),
  });
  emptyStackBeforeEachTest(stack);
  const { tenantId } = userOfNewTenant();

  test("defaults to 90 days", () => {
    const key = stack.registry.getConfigKey(ESCAPE_HATCH_RETENTION_DAYS_KEY);
    expect(key?.default).toBe(DEFAULT_ESCAPE_HATCH_RETENTION_DAYS);
  });

  test("the job prunes what is older than the configured period", async () => {
    const remaining = await seedRows(stack, {
      oldest: [tenantId, 200],
      old: [tenantId, 45],
      young: [tenantId, 10],
    });

    await runJob(stack, escapeHatchUses.job);

    expect(await remaining()).toEqual(["young"]);
  });

  test("a backlog larger than one batch is pruned completely", async () => {
    const seeds: Record<string, Seed> = { young: [tenantId, 10] };
    for (let n = 0; n < 5; n++) seeds[`old ${n}`] = [tenantId, 200];
    const remaining = await seedRows(stack, seeds);

    const { deletedCount } = await prune(stack, { configResolver: retentionOf(30), batchSize: 2 });

    expect(deletedCount).toBe(5);
    expect(await remaining()).toEqual(["young"]);
  });
});
