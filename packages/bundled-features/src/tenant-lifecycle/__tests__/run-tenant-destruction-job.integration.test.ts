// The minute cron only takes ctx.db.unsafeRaw() when a tenant is due: the idle probe runs
// through ctx.crossTenantReads and reports a cross-tenant-read instead of an unsafe-raw.
import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type EscapeHatchUseEvent,
  type Registry,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable, loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createNoopProvider,
  createPrometheusMeter,
} from "@cosmicdrift/kumiko-framework/observability";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  createTestEnvelopeCipher,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { updateTenantViaEventStore } from "../../tenant/testing.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { TENANT_DESTRUCTION_STARTED_EVENT_QN } from "../constants.ts";
import { runTenantDestructionSweep } from "../run-tenant-destroy.ts";

const JOB = "tenant-lifecycle:job:run-tenant-destruction";
const DUE_TENANT = testTenantId(9101) as TenantId;

const meter = createPrometheusMeter();
const auditEvents: EscapeHatchUseEvent[] = [];

function auditedKinds(): string[] {
  return auditEvents.filter((e) => e.handler === JOB).map((e) => e.kind);
}

function meteredUses(kind: string): number {
  const slots = meter.snapshot().get("kumiko_escape_hatch_uses_total")?.slots ?? [];
  return slots
    .filter((s) => s.labels?.["handler"] === JOB && s.labels?.["kind"] === kind)
    .reduce((sum, s) => sum + ("value" in s ? s.value : 0), 0);
}

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));

  return {
    features: tenantLifecycleFeatures(),
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
      _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
        auditEvents.push(event);
      },
    },
    observability: { ...createNoopProvider(), meter },
    jobs: { consumerLane: "worker" },
  };
});

beforeEach(async () => {
  auditEvents.length = 0;
  await resetTestTables(stack.db, [tenantTable, eventsTable]);
});

async function runJob(): Promise<void> {
  await stack.jobRunner?.dispatch(JOB, {});
  await stack.drainJobs();
}

describe("run-tenant-destruction cron", () => {
  test("without a due tenant it reports no unsafe-raw", async () => {
    const usesBefore = meteredUses("unsafe-raw");

    await runJob();

    expect(auditedKinds()).not.toContain("unsafe-raw");
    expect(meteredUses("unsafe-raw")).toBe(usesBefore);
    expect(auditedKinds()).toContain("cross-tenant-read");
    expect(meteredUses("cross-tenant-read")).toBeGreaterThan(0);
  });

  test("with a destroying tenant the sweep runs and reports unsafe-raw", async () => {
    await stack.http.writeOk(
      TenantHandlers.create,
      { id: DUE_TENANT, key: "due-acme", name: "ACME Corp" },
      TestUsers.systemAdmin,
    );
    await updateTenantViaEventStore(stack.db, DUE_TENANT, { status: "destroying" });
    const usesBefore = meteredUses("unsafe-raw");

    await runJob();

    expect(auditedKinds()).toContain("unsafe-raw");
    expect(meteredUses("unsafe-raw")).toBeGreaterThan(usesBefore);
    const events = await loadAggregate(stack.db, DUE_TENANT, SYSTEM_TENANT_ID);
    expect(events.some((e) => e.type.includes("destruction-stage"))).toBe(true);
  });

  test("a destroyRequested tenant past its grace period is started and swept", async () => {
    await stack.http.writeOk(
      TenantHandlers.create,
      { id: DUE_TENANT, key: "due-acme", name: "ACME Corp" },
      TestUsers.systemAdmin,
    );
    await updateTenantViaEventStore(stack.db, DUE_TENANT, {
      status: "destroyRequested",
      gracePeriodEnd: getTemporal().Now.instant().subtract({ hours: 24 }),
    });

    await runJob();

    const [row] = await selectMany(stack.db, tenantTable, { id: DUE_TENANT });
    expect(row?.["status"]).toBe("destroying");
    const events = await loadAggregate(stack.db, DUE_TENANT, SYSTEM_TENANT_ID);
    expect(events.some((e) => e.type.includes("tenant-destruction-started"))).toBe(true);
    expect(events.some((e) => e.type.includes("destruction-stage"))).toBe(true);
  });

  test("a tenant that throws on start does not stop the others", async () => {
    const dueTenants = [testTenantId(9102) as TenantId, testTenantId(9103) as TenantId];
    await Promise.all(
      dueTenants.map(async (id) => {
        await stack.http.writeOk(
          TenantHandlers.create,
          { id, key: `due-${id}`, name: "ACME Corp" },
          TestUsers.systemAdmin,
        );
        await updateTenantViaEventStore(stack.db, id, {
          status: "destroyRequested",
          gracePeriodEnd: getTemporal().Now.instant().subtract({ hours: 24 }),
        });
      }),
    );
    // Whichever tenant the sweep starts first is the broken one.
    let brokenTenant: string | undefined;
    const registry: Registry = {
      ...stack.registry,
      getProjectionsForSource: (source) => [
        ...stack.registry.getProjectionsForSource(source),
        {
          name: "test:projection:failing-start",
          source: "tenant",
          table: tenantTable,
          apply: {
            [TENANT_DESTRUCTION_STARTED_EVENT_QN]: async (event) => {
              brokenTenant ??= event.aggregateId;
              if (event.aggregateId === brokenTenant) throw new Error("start failed");
            },
          },
        },
      ],
    };
    const logs: string[] = [];

    const result = await runTenantDestructionSweep({
      db: stack.db,
      registry,
      log: (message) => logs.push(message),
    });

    expect(result.triggered).toBe(1);
    expect(logs.join("\n")).toContain(`unexpected error starting tenant ${brokenTenant}`);
    const healthy = dueTenants.find((id) => id !== brokenTenant) ?? DUE_TENANT;
    const events = await loadAggregate(stack.db, healthy, SYSTEM_TENANT_ID);
    expect(events.some((e) => e.type.includes("destruction-stage"))).toBe(true);
    const broken = dueTenants.find((id) => id === brokenTenant) ?? DUE_TENANT;
    const brokenRows = await selectMany<{ status: string }>(stack.db, tenantTable, { id: broken });
    expect(brokenRows.map((row) => row.status)).toEqual(["destroyRequested"]);
    const brokenEvents = await loadAggregate(stack.db, broken, SYSTEM_TENANT_ID);
    expect(brokenEvents.map((e) => e.type)).not.toContain(TENANT_DESTRUCTION_STARTED_EVENT_QN);
  });

  test("a destroyRequested tenant still within its grace period reports no unsafe-raw", async () => {
    await stack.http.writeOk(
      TenantHandlers.create,
      { id: DUE_TENANT, key: "due-acme", name: "ACME Corp" },
      TestUsers.systemAdmin,
    );
    await updateTenantViaEventStore(stack.db, DUE_TENANT, {
      status: "destroyRequested",
      gracePeriodEnd: getTemporal().Now.instant().add({ hours: 24 }),
    });
    const usesBefore = meteredUses("unsafe-raw");

    await runJob();

    expect(auditedKinds()).not.toContain("unsafe-raw");
    expect(meteredUses("unsafe-raw")).toBe(usesBefore);
    const [row] = await selectMany(stack.db, tenantTable, { id: DUE_TENANT });
    expect(row?.["status"]).toBe("destroyRequested");
    const events = await loadAggregate(stack.db, DUE_TENANT, SYSTEM_TENANT_ID);
    expect(events.some((e) => e.type.includes("destruction-stage"))).toBe(false);
  });
});
