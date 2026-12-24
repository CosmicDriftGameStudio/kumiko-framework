// The run-tenant-destruction cron on an injected clock: when it has work, how it reports its escape
// hatch, and how a tenant with rows inside a blockDelete keepFor is parked in destroyHeld until the
// retention cleanup has removed the last of them.

import { beforeEach, describe, expect, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createEventStoreExecutor,
  type EntityTableMeta,
  type SchemaTable,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createImageField,
  createSystemUser,
  createTextField,
  createTimestampField,
  defineFeature,
  type EntityDefinition,
  type EscapeHatchUseEvent,
  EXT_TENANT_DATA,
  type Registry,
  type TenantDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  buildStorageKey,
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import {
  createNoopProvider,
  createPrometheusMeter,
} from "@cosmicdrift/kumiko-framework/observability";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createManualClock, deleteRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import {
  createDataRetentionFeature,
  holdBlockDeleteRowsForDestruction,
  runRetentionCleanup,
  tenantHasBlockDeleteRows,
  tenantRetentionOverrideTable,
} from "../../data-retention/index.ts";
import { resolveTenantRetentionPreset } from "../../data-retention/resolve-tenant-preset.ts";
import { createFilesTenantDataFeature } from "../../files-tenant-data/index.ts";
import { decryptStoredPii } from "../../shared/index.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { updateTenantViaEventStore } from "../../tenant/testing.ts";
import {
  TENANT_DESTRUCTION_FAILED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN,
  TENANT_DESTRUCTION_STARTED_EVENT_QN,
} from "../constants.ts";
import { TenantLifecycleHandlers } from "../index.ts";
import { runTenantDestructionSweep } from "../run-tenant-destroy.ts";
import {
  acmeId,
  destructionSuite,
  instantNow,
  SWEEP_JOB,
  tenantAdmin,
} from "./destruction-suite.ts";

const RETENTION_JOB = "data-retention:job:retention-cleanup";
const HOLDER_NAME = "Erika Mustermann";
const PAST_KEEP_FOR = { hours: 24 * 400 };

const businessText = () =>
  createTextField({ personal: false, reason: "is_business_data", required: true });
const ledgerEntity = createEntity({
  name: "ledger",
  table: "read_hold_ledger",
  softDelete: true,
  fields: {
    holder: createTextField({
      personal: "tenant",
      find: "none",
      default: "",
      anonymize: () => "[ANONYMIZED]",
    }),
    amount: businessText(),
    receipt: createImageField(),
  },
  retention: { keepFor: "1y", strategy: "blockDelete" },
});
const matterEntity = createEntity({
  name: "matter",
  table: "read_hold_matter",
  fields: { label: businessText(), closedAt: createTimestampField({}) },
  retention: { keepFor: "1y", strategy: "blockDelete", reference: "closedAt" },
});
const scratchEntity = createEntity({
  name: "scratch",
  table: "read_hold_scratch",
  fields: { label: businessText() },
});
// No retention and no destroy hook: held only through a per-tenant override.
const contractEntity = createEntity({
  name: "contract",
  table: "read_hold_contract",
  fields: { title: businessText() },
});
const ledgerTable = buildEntityTable(ledgerEntity);
const matterTable = buildEntityTable(matterEntity);
const scratchTable = buildEntityTable(scratchEntity);
const contractTable = buildEntityTable(contractEntity);

const forgetAllRows =
  (entityName: string, entity: EntityDefinition, table: SchemaTable) =>
  async ({ db, tenantId }: TenantDataHookCtx): Promise<void> => {
    const executor = createEventStoreExecutor(table, entity, { entityName });
    for (const { id } of await db.selectMany<{ id: string }>(table, { tenantId })) {
      await executor.forget({ id }, createSystemUser(tenantId), db);
    }
  };

const holdFixturesFeature = defineFeature("hold-fixtures", (r) => {
  r.requires({ features: ["tenant-lifecycle"] });
  r.entity(contractEntity);
  for (const [entity, table] of [
    [ledgerEntity, ledgerTable],
    [matterEntity, matterTable],
    [scratchEntity, scratchTable],
  ] as const) {
    r.entity(entity);
    const destroy = forgetAllRows(entity.name, entity, table);
    r.applyExtension({ name: EXT_TENANT_DATA, entity: entity.name, destroy });
  }
});

const clockStart = instantNow();
const clock = createManualClock(clockStart);
const provider = createInMemoryFileProvider();
const meter = createPrometheusMeter();
// Never emptied: a job runner audits each (handler, kind, tenant) once a day, so only the first
// test that causes a use sees its event. The meter counts every use.
const auditEvents: EscapeHatchUseEvent[] = [];

const suite = destructionSuite({
  features: [
    createDataRetentionFeature(),
    createFilesFeature(),
    createFilesTenantDataFeature(),
    holdFixturesFeature,
  ],
  extraContext: {
    clock,
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      auditEvents.push(event);
    },
  },
  files: { storageProvider: provider },
  observability: { ...createNoopProvider(), meter },
  jobs: { consumerLane: "worker", scheduleCronJobs: false },
});
const { stack, seedAcme, rowsOf, seedRow, statusOf, eventTypesOf, runJob } = suite;

beforeEach(() => {
  clock.set(clockStart);
  provider.clear();
});

describe("the cron run", () => {
  const auditedKinds = () =>
    auditEvents.filter(({ handler }) => handler === SWEEP_JOB).map(({ kind }) => kind);
  function meteredUses(kind: string): number {
    const slots = meter.snapshot().get("kumiko_escape_hatch_uses_total")?.slots ?? [];
    return slots
      .filter(({ labels }) => labels?.["handler"] === SWEEP_JOB && labels?.["kind"] === kind)
      .reduce((sum, slot) => sum + ("value" in slot ? slot.value : 0), 0);
  }
  const usesOf = (kind: string) => ({
    audited: auditedKinds().filter((audited) => audited === kind).length,
    metered: meteredUses(kind),
  });
  const requestedWithGraceEnd = (gracePeriodEnd: Temporal.Instant, id = acmeId) =>
    updateTenantViaEventStore(stack.db, id, { status: "destroyRequested", gracePeriodEnd });
  const ranAStage = async (id = acmeId) =>
    (await eventTypesOf(id)).some((type) => type.includes("destruction-stage"));

  test("destroys a tenant once the injected clock passes its grace period", async () => {
    await seedAcme();
    await suite.requestDestruction();
    await runJob(SWEEP_JOB);
    expect(await statusOf()).toBe("destroyRequested");

    clock.advance({ hours: 24 * 3650 });
    expect((await sweepUntilRest()).at(-1)).toBe("destroyed");
  });

  test("without a tenant probes through cross-tenant reads, never unsafe-raw", async () => {
    const unsafeRawBefore = usesOf("unsafe-raw");
    const readsBefore = meteredUses("cross-tenant-read");
    await runJob(SWEEP_JOB);
    expect(usesOf("unsafe-raw")).toEqual(unsafeRawBefore);
    expect(auditedKinds()).toContain("cross-tenant-read");
    expect(meteredUses("cross-tenant-read")).toBeGreaterThan(readsBefore);
  });

  test("leaves a tenant within its grace period alone and reports no unsafe-raw", async () => {
    await seedAcme();
    await requestedWithGraceEnd(clockStart.add({ hours: 24 }));
    const unsafeRawBefore = usesOf("unsafe-raw");
    await runJob(SWEEP_JOB);
    expect(usesOf("unsafe-raw")).toEqual(unsafeRawBefore);
    expect(await statusOf()).toBe("destroyRequested");
    expect(await ranAStage()).toBe(false);
  });

  test("sweeps a destroying tenant and reports unsafe-raw", async () => {
    await seedAcme();
    await updateTenantViaEventStore(stack.db, acmeId, { status: "destroying" });
    const usesBefore = meteredUses("unsafe-raw");
    await runJob(SWEEP_JOB);
    expect(auditedKinds()).toContain("unsafe-raw");
    expect(meteredUses("unsafe-raw")).toBeGreaterThan(usesBefore);
    expect(await ranAStage()).toBe(true);
  });

  test("starts and sweeps a destroyRequested tenant past its grace period", async () => {
    await seedAcme();
    await requestedWithGraceEnd(clockStart.subtract({ hours: 24 }));
    await runJob(SWEEP_JOB);
    expect(await statusOf()).toBe("destroying");
    expect(await eventTypesOf(acmeId)).toContain(TENANT_DESTRUCTION_STARTED_EVENT_QN);
    expect(await ranAStage()).toBe(true);
  });

  test("goes on with the others when one tenant throws on start", async () => {
    const dueTenants = [testTenantId(9102), testTenantId(9103)];
    for (const id of dueTenants) {
      await seedAcme(id, `due-${id}`);
      await requestedWithGraceEnd(clockStart.subtract({ hours: 24 }), id);
    }
    // Whichever tenant the sweep starts first is the broken one.
    let brokenTenant: string | undefined;
    const failingStart = {
      name: "test:projection:failing-start",
      source: "tenant",
      table: tenantTable,
      apply: {
        [TENANT_DESTRUCTION_STARTED_EVENT_QN]: async (event: { aggregateId: string }) => {
          brokenTenant ??= event.aggregateId;
          if (event.aggregateId === brokenTenant) throw new Error("start failed");
        },
      },
    };
    const registry: Registry = {
      ...stack.registry,
      getProjectionsForSource: (source) => [
        ...stack.registry.getProjectionsForSource(source),
        failingStart,
      ],
    };
    const logs: string[] = [];
    const log = (message: string) => logs.push(message);
    const result = await runTenantDestructionSweep({ db: stack.db, registry, log });

    expect(result.triggered).toBe(1);
    expect(logs.join("\n")).toContain(`unexpected error starting tenant ${brokenTenant}`);
    const [broken, healthy] =
      brokenTenant === dueTenants[0] ? dueTenants : [...dueTenants].reverse();
    expect(await ranAStage(healthy)).toBe(true);
    expect(await statusOf(broken)).toBe("destroyRequested");
    expect(await eventTypesOf(String(broken))).not.toContain(TENANT_DESTRUCTION_STARTED_EVENT_QN);
  });
});

/** Runs the sweep job until the tenant rests; returns every status seen on the way. */
async function sweepUntilRest(): Promise<readonly unknown[]> {
  const seen: unknown[] = [];
  for (let tick = 0; tick < 25; tick++) {
    await runJob(SWEEP_JOB);
    seen.push(await statusOf());
    if (["destroyed", "destroyHeld", "destroyFailed"].includes(String(seen.at(-1)))) break;
  }
  return seen;
}

async function destroyAfterGrace(): Promise<readonly unknown[]> {
  await suite.requestDestruction();
  clock.advance({ hours: 24 * 40 });
  return await sweepUntilRest();
}

async function runCleanupPastKeepFor(): Promise<void> {
  clock.advance(PAST_KEEP_FOR);
  await runJob(RETENTION_JOB);
}

const ofAcme = (table: EntityTableMeta) => rowsOf(table, { tenantId: acmeId });
const seedLedger = (values: Record<string, unknown> = {}) =>
  seedRow(ledgerTable, acmeId, { holder: HOLDER_NAME, amount: "100", ...values });
const holderText = (row: Record<string, unknown> | undefined) =>
  decryptStoredPii(String(row?.["holder"]), "holder", "test");

async function expectNoFailureEvent(): Promise<void> {
  const types = await eventTypesOf(acmeId);
  expect(types).not.toContain(TENANT_DESTRUCTION_FAILED_EVENT_QN);
  expect(types).not.toContain(TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN);
}

describe("a tenant with rows inside keepFor", () => {
  beforeEach(() => seedAcme());

  test("is parked in destroyHeld: row kept, person anonymized, account locked", async () => {
    await seedLedger();
    await seedRow(scratchTable, acmeId, { label: "temp" });
    const [before] = await ofAcme(ledgerTable);
    expect(await holderText(before)).toBe(HOLDER_NAME);

    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");
    const held = await ofAcme(ledgerTable);
    expect(held.map((row) => row["amount"])).toEqual(["100"]);
    expect(held[0]?.["holder"]).not.toBe(before?.["holder"]);
    // The anonymized holder was encrypted under the tenant key, which subject-keys then erased.
    expect(await holderText(held[0])).toBe(PII_ERASED_SENTINEL);
    expect(await ofAcme(scratchTable)).toEqual([]);
    expect((await suite.queryMe()).status).toBe(410);
    await expectNoFailureEvent();

    const cancel = { type: TenantLifecycleHandlers.cancelDestruction, payload: {} };
    const cancelled = await stack.http.batch([cancel], tenantAdmin);
    expect(await cancelled.json()).not.toMatchObject({ isSuccess: true });
    expect(await statusOf()).toBe("destroyHeld");
    await runJob(SWEEP_JOB);
    expect(await statusOf()).toBe("destroyHeld");
  });

  test("a soft-deleted held row is anonymized too and does not fail the destruction", async () => {
    const id = await seedLedger();
    const [before] = await ofAcme(ledgerTable);
    const target = { table: ledgerTable, entity: ledgerEntity, entityName: "ledger" };
    await deleteRowViaEventStore(stack.db, target, { id }, { tenantId: acmeId });

    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");
    const [after] = await ofAcme(ledgerTable);
    expect(after?.["holder"]).not.toBe(before?.["holder"]);
    expect(after).toMatchObject({ amount: "100", isDeleted: true });
    await expectNoFailureEvent();
  });

  test("is destroyed without a failure once the cleanup removed the expired row", async () => {
    await seedLedger();
    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");
    await runCleanupPastKeepFor();
    expect(await ofAcme(ledgerTable)).toEqual([]);
    expect((await sweepUntilRest()).at(-1)).toBe("destroyed");
    await expectNoFailureEvent();
  });

  test("is released by its own retention even under an override nobody can read", async () => {
    await seedRow(tenantRetentionOverrideTable, acmeId, {
      entityName: "ledger",
      config: "fifteen years",
      reason: "test unreadable override",
    });
    await seedLedger();
    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");
    await runCleanupPastKeepFor();
    expect(await ofAcme(ledgerTable)).toEqual([]);
    expect((await sweepUntilRest()).at(-1)).toBe("destroyed");
  });

  test("keeps its row and stays parked when the cleanup runs before keepFor ends", async () => {
    await seedLedger();
    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");
    await runJob(RETENTION_JOB);
    await runJob(SWEEP_JOB);
    expect(await ofAcme(ledgerTable)).toHaveLength(1);
    expect(await statusOf()).toBe("destroyHeld");
  });

  test("is no sweep work while parked: nothing is appended to its stream", async () => {
    await seedLedger();
    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");
    const typesWhileParked = await eventTypesOf(acmeId);
    for (const job of [SWEEP_JOB, RETENTION_JOB, SWEEP_JOB]) await runJob(job);
    expect(await eventTypesOf(acmeId)).toEqual(typesWhileParked);
    expect(await statusOf()).toBe("destroyHeld");
  });

  test("a held entity's row whose reference was never set is purged too", async () => {
    const closedAt = clock.now().toString();
    await seedRow(matterTable, acmeId, { label: "closed", closedAt });
    await seedRow(matterTable, acmeId, { label: "never closed" });
    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");
    expect(await ofAcme(matterTable)).toHaveLength(2);

    await runCleanupPastKeepFor();
    expect(await ofAcme(matterTable)).toEqual([]);
    expect((await sweepUntilRest()).at(-1)).toBe("destroyed");
    await expectNoFailureEvent();
  });

  test("without held rows is destroyed in one pass and never parked", async () => {
    await seedRow(scratchTable, acmeId, { label: "temp" });
    const seen = await destroyAfterGrace();
    expect(seen.at(-1)).toBe("destroyed");
    expect(seen).not.toContain("destroyHeld");
    expect(await ofAcme(scratchTable)).toEqual([]);
    await expectNoFailureEvent();
  });
});

describe("destroyHeld keeps what the held rows need", () => {
  beforeEach(() => seedAcme());

  async function seedFile(name: string): Promise<{ id: string; storageKey: string }> {
    const fileName = `${name}.jpg`;
    const storageKey = buildStorageKey(acmeId, "fileRef", 1, "receipt", fileName, name);
    await provider.write(storageKey, new Uint8Array([1, 2, 3]), "image/jpeg");
    const file = { storageKey, fileName, mimeType: "image/jpeg", size: 3 };
    return { id: await seedRow(fileRefsTable, acmeId, file), storageKey };
  }
  const fileRefIds = async () => (await ofAcme(fileRefsTable)).map((row) => row["id"]);

  test("their files (row and bytes) until keepFor ends, but no unreferenced file", async () => {
    const receipt = await seedFile("receipt");
    const loose = await seedFile("loose");
    await seedLedger({ receipt: receipt.id });

    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");
    expect(await fileRefIds()).toEqual([receipt.id]);
    expect(await provider.exists(receipt.storageKey)).toBe(true);
    expect(await provider.exists(loose.storageKey)).toBe(false);

    await runCleanupPastKeepFor();
    expect(await fileRefIds()).toStrictEqual([]);
    expect(await provider.exists(receipt.storageKey)).toBe(false);
    expect(await statusOf()).toBe("destroying");
    expect((await sweepUntilRest()).at(-1)).toBe("destroyed");
  });

  test("a cleanup without file storage still removes the held row and its fileRef", async () => {
    const receipt = await seedFile("receipt");
    await seedLedger({ receipt: receipt.id });
    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");

    const target = { db: stack.db, registry: stack.registry, tenantId: acmeId };
    const result = await runRetentionCleanup({
      ...target,
      preloadedTenantPreset: await resolveTenantRetentionPreset(target),
      now: clock.now().add(PAST_KEEP_FOR),
      purgeExpiredBlockDelete: true,
    });
    expect(result.skipped).toEqual([]);
    expect(await ofAcme(ledgerTable)).toEqual([]);
    expect(await fileRefIds()).toStrictEqual([]);
    expect(await provider.exists(receipt.storageKey)).toBe(true);
  });

  test("the holding override and the compliance profile, until the tombstone", async () => {
    await seedRow(tenantRetentionOverrideTable, acmeId, {
      entityName: "contract",
      config: JSON.stringify({ keepFor: "1y", strategy: "blockDelete" }),
      reason: "test legal hold",
    });
    await seedRow(contractTable, acmeId, { title: "Lease" });
    expect((await destroyAfterGrace()).at(-1)).toBe("destroyHeld");
    expect(await ofAcme(tenantRetentionOverrideTable)).toHaveLength(1);
    expect(await ofAcme(tenantComplianceProfileTable)).toHaveLength(1);
    expect(await ofAcme(contractTable)).toHaveLength(1);

    await runCleanupPastKeepFor();
    expect(await statusOf()).toBe("destroying");
    expect(await ofAcme(tenantRetentionOverrideTable)).toHaveLength(1);

    expect((await sweepUntilRest()).at(-1)).toBe("destroyed");
    expect(await ofAcme(tenantRetentionOverrideTable)).toEqual([]);
    expect(await ofAcme(tenantComplianceProfileTable)).toEqual([]);
  });
});

describe("holdBlockDeleteRowsForDestruction", () => {
  const holdArgs = (now = clock.now()) => ({
    db: stack.db,
    registry: stack.registry,
    tenantId: acmeId,
    now,
  });

  beforeEach(async () => {
    await seedAcme();
    await seedLedger();
  });

  test("anonymizes held rows once: a repeated call appends no further events", async () => {
    expect(await tenantHasBlockDeleteRows(holdArgs())).toBe(true);
    const held = await holdBlockDeleteRowsForDestruction(holdArgs());
    expect([...held.entityNames]).toEqual(["ledger"]);
    const [row] = await ofAcme(ledgerTable);
    expect(await holderText(row)).toBe("[ANONYMIZED]");

    const typesAfterFirst = await eventTypesOf(String(row?.["id"]));
    await holdBlockDeleteRowsForDestruction(holdArgs());
    expect(await eventTypesOf(String(row?.["id"]))).toEqual(typesAfterFirst);
  });

  test("reports nothing held once the row is past keepFor", async () => {
    const now = clock.now().add(PAST_KEEP_FOR);
    expect((await holdBlockDeleteRowsForDestruction(holdArgs(now))).entityNames.size).toBe(0);
  });
});
