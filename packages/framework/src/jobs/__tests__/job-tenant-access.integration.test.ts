// Whose rows and config a job reaches: its own tenant's, or every tenant's with a declared and
// audited grant. createTestDb() has no row-level policies, so the filtering seen is ctx's own.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import type { ConfigAccessor, ConfigAccessorFactory } from "@cosmicdrift/kumiko-types/config";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import { type BunTestDb, createTestDb } from "../../db/__tests__/query/bun-test-db.ts";
import type { DbRunner } from "../../db/connection.ts";
import { table, text, uuid } from "../../db/dialect.ts";
import { insertOne, selectMany } from "../../db/query.ts";
import { unscopedRunnerOf } from "../../db/row-level-security-scope.ts";
import { tenantDbRunner } from "../../db/tenant-db-runner.ts";
import { defineFeature, type JobContext, type JobDefinition } from "../../engine/index.ts";
import { SYSTEM_TENANT_ID } from "../../engine/types/index.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { flushEscapeHatchAudits } from "../../observability/escape-hatch-report.ts";
import { createPrometheusMeter } from "../../observability/index.ts";
import { registerStandardMetrics } from "../../observability/standard-metrics.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { jobFeature, jobRunnerStage, manual } from "./job-runner-stage.ts";

const PROBE = "access:job:probe";
const ownTenant = testTenantId(1);
const foreignTenant = testTenantId(2);
const RAW_REASON = "fw#2914 integration test — job counts items of every tenant";
const READS_REASON = "cross-tenant-reads test — probe items of every tenant";

const itemsTable = table("job_access_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label").notNull(),
});
type Item = { readonly label: string };
const labelsOf = (rows: readonly Item[]) => rows.map(({ label }) => label).sort();

// Answers with the tenant the accessor was built for: that is whose config the job reads.
const configAccessorFactory: ConfigAccessorFactory = (deps) =>
  (async () => `config-of-${deps.user.tenantId}`) as ConfigAccessor;

const stage = jobRunnerStage();
const meter = createPrometheusMeter();
const audits: EscapeHatchUseEvent[] = [];
let testDb: BunTestDb;

beforeAll(async () => {
  registerStandardMetrics(meter);
  testDb = await createTestDb();
  await unsafePushTables(testDb.db, { job_access_items: itemsTable });
  await insertOne(testDb.db, itemsTable, { tenantId: ownTenant, label: "own" });
  await insertOne(testDb.db, itemsTable, { tenantId: foreignTenant, label: "foreign" });
});
beforeEach(() => {
  audits.length = 0;
});
afterAll(() => testDb.cleanup());

type ProbeJob = Partial<JobDefinition> & { readonly systemScope?: true };

async function startProbe(
  probe: (ctx: JobContext) => unknown,
  { systemScope, ...definition }: ProbeJob = {},
) {
  const seen: unknown[] = [];
  const handler: JobDefinition["handler"] = async (_payload, ctx) => {
    seen.push(await probe(ctx));
  };
  const feature = defineFeature("access", (r) => {
    if (systemScope) r.systemScope();
    r.job({ name: "probe", trigger: manual, handler, ...definition });
  });
  const run = await stage.startRunner(feature, {
    context: {
      db: testDb.db,
      meter,
      configAccessorFactory,
      _escapeHatchAuditSink: async (event) => {
        audits.push(event);
      },
    },
    getActiveTenantIds: async () => [ownTenant],
  });
  return { run, seen };
}

async function seenByJob(probe: (ctx: JobContext) => unknown, job?: ProbeJob) {
  const { run, seen } = await startProbe(probe, job);
  await run.dispatch(PROBE, job?.perTenant ? {} : { tenantId: ownTenant });
  await run.drained();
  await flushEscapeHatchAudits();
  expect([run.errors(), seen.length]).toEqual([[], 1]);
  return seen[0];
}

const auditedAs = (kind: EscapeHatchUseEvent["kind"]) =>
  audits
    .filter((audit) => audit.kind === kind)
    .map(({ handler, reason, tenantId }) => ({ handler, reason, tenantId }));

function refusalOf(attempt: () => unknown) {
  try {
    attempt();
    return "not refused";
  } catch (error) {
    if (error instanceof AccessDeniedError) return error.message;
    throw error;
  }
}

describe("ctx.db", () => {
  test("only sees the job's tenant, also when asked for another one", async () => {
    const seen = await seenByJob(async ({ db }) => ({
      bound: [db.mode, db.tenantId],
      all: labelsOf(await selectMany<Item>(db, itemsTable)),
      askedForeign: labelsOf(await selectMany<Item>(db, itemsTable, { tenantId: foreignTenant })),
      raw: refusalOf(() => db.unsafeRawAllTenants()),
    }));
    expect(seen).toEqual({
      bound: ["tenant", ownTenant],
      all: ["own"],
      askedForeign: ["own"],
      raw:
        "ctx.db.unsafeRawAllTenants(): rejected — declare `escapeHatch: " +
        '{ reason: "...", grants: ["unsafeRaw"] }` on the handler or hook to allow unsafeRaw.',
    });
    expect(audits).toEqual([]);
  });

  test("an unsafeRaw grant opens every tenant and is audited once", async () => {
    const labels = await seenByJob(
      async ({ db }) => labelsOf(await selectMany<Item>(db.unsafeRawAllTenants(), itemsTable)),
      { escapeHatch: { reason: RAW_REASON, grants: ["unsafeRaw"] } },
    );
    expect(labels).toEqual(["foreign", "own"]);
    expect(audits).toHaveLength(1);
    const audit = { handler: PROBE, reason: RAW_REASON, tenantId: ownTenant };
    expect(auditedAs("unsafe-raw")).toEqual([audit]);
  });

  test("a grant with an empty reason is rejected at registration", () => {
    const escapeHatch = { reason: "   ", grants: ["unsafeRaw"] } as const;
    expect(() => jobFeature("access", { bad: { escapeHatch } })).toThrow(
      /r\.job\("bad"\) declares an invalid escapeHatch — .*non-empty/,
    );
  });

  test("is not assignable to a raw DbRunner", () => {
    const acceptsRunner = (runner: DbRunner): DbRunner => runner;
    const ctx = { db: undefined } as unknown as JobContext;
    // @ts-expect-error — JobContext.db is a TenantDb, not a raw DbRunner
    const leaked = () => acceptsRunner(ctx.db);
    expect(typeof leaked).toBe("function");
  });
});

describe("ctx.crossTenantReads", () => {
  const escapeHatch = { reason: READS_REASON, grants: ["crossTenantReads"] } as const;
  const readAll = async ({ crossTenantReads: reads }: JobContext) => {
    const foreign = await reads?.fetchOne<Item>(itemsTable, { tenantId: foreignTenant });
    return {
      labels: labelsOf((await reads?.selectMany<Item>(itemsTable)) ?? []),
      foreign: foreign?.label,
      count: await reads?.count(itemsTable),
    };
  };
  const everyTenant = { labels: ["foreign", "own"], foreign: "foreign", count: 2 };

  test("is missing without the grant", async () => {
    expect(await seenByJob((ctx) => ctx.crossTenantReads)).toBeUndefined();
  });

  test("reads every tenant's rows and is audited once for all reads", async () => {
    expect(await seenByJob(readAll, { escapeHatch })).toEqual(everyTenant);
    const audit = { handler: PROBE, reason: READS_REASON, tenantId: ownTenant };
    expect(auditedAs("cross-tenant-read")).toEqual([audit]);
  });

  test("a system cron is audited once per process, the metric counts every use", async () => {
    const trigger = { cron: "0 0 1 1 *" };
    const { run, seen } = await startProbe(readAll, { name: "sysCron", trigger, escapeHatch });
    const handler = "access:job:sys-cron";
    await run.dispatch(handler);
    await run.drained();
    await run.dispatch(handler);
    await run.drained();
    await flushEscapeHatchAudits();
    expect(seen).toEqual([everyTenant, everyTenant]);
    expect(auditedAs("cross-tenant-read")).toEqual([
      { handler, reason: READS_REASON, tenantId: SYSTEM_TENANT_ID },
    ]);
    const slots = meter.snapshot().get("kumiko_escape_hatch_uses_total")?.slots ?? [];
    const cronSlots = slots.filter(({ labels }) => labels?.["handler"] === handler);
    expect(cronSlots).toMatchObject([{ labels: { kind: "cross-tenant-read" }, value: 6 }]);
  });
});

describe("ctx.systemDb", () => {
  test("in r.systemScope() is bound to the job's db and refuses a foreign tenant", async () => {
    const probe = ({ systemDb, db }: JobContext) => {
      if (!systemDb) return "missing";
      const own = unscopedRunnerOf(tenantDbRunner(systemDb.assertTenantMatch(ownTenant)));
      return {
        sameConnection: own === unscopedRunnerOf(tenantDbRunner(db)),
        foreign: refusalOf(() => systemDb.assertTenantMatch(foreignTenant)),
      };
    };
    expect(await seenByJob(probe, { systemScope: true })).toEqual({
      sameConnection: true,
      foreign:
        "systemScope() tenant self-check failed: " +
        `expected "${ownTenant}", got "${foreignTenant}"`,
    });
  });

  // The fan-out re-enqueues each child under the bare job name, which the scope check has to see.
  test.each([
    ["is missing outside r.systemScope()", {}, false],
    ["is there in the per-tenant child of a job", { systemScope: true, perTenant: true }, true],
  ] as const)("%s", async (_title, job, present) => {
    expect(await seenByJob((ctx) => ctx.systemDb !== undefined, job)).toBe(present);
  });
});

describe("ctx.config and ctx.tenants.config", () => {
  test("in r.systemScope() reads the own and, audited, another tenant's config", async () => {
    const probe = async ({ config, tenants }: JobContext) => [
      await config?.("any:key"),
      await tenants?.config?.(foreignTenant)("any:key"),
    ];
    const seen = await seenByJob(probe, { systemScope: true });
    expect(seen).toEqual([`config-of-${ownTenant}`, `config-of-${foreignTenant}`]);
    expect(auditedAs("cross-tenant-read")).toHaveLength(1);
  });

  test("building another tenant's accessor without reading a key is not audited", async () => {
    const probe = ({ tenants }: JobContext) => typeof tenants?.config?.(foreignTenant);
    expect(await seenByJob(probe, { systemScope: true })).toBe("function");
    expect(auditedAs("cross-tenant-read")).toEqual([]);
  });

  test("outside r.systemScope() there is only the own tenant's config", async () => {
    const seen = await seenByJob(async (ctx) => [await ctx.config?.("any:key"), ctx.tenants]);
    expect(seen).toEqual([`config-of-${ownTenant}`, undefined]);
  });
});
