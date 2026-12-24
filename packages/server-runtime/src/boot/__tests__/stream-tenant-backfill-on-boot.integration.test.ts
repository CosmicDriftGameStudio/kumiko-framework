// Boot step that moves legacy tenant/membership/user streams: marker short-circuit, crash
// recovery through the derived-pending row, and the session lock between parallel boots.
// Legacy streams are written through the real executor over a tenant entity copy without
// systemStream/tenancy.

import { beforeAll, beforeEach, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { backfillAggregateStreamTenants } from "@cosmicdrift/kumiko-bundled-features/shared/stream-tenant-backfill";
import {
  createTenantFeature,
  TenantHandlers,
  tenantEntity,
  tenantMembershipEntity,
  tenantMembershipsTable,
  tenantTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature, userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { createEventStoreExecutor, insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEsOperationsTable, esOperationsTable } from "@cosmicdrift/kumiko-framework/es-ops";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { SEARCH_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetTestTables,
  setupTestStackForSuite,
  storedEvents,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import {
  runStreamTenantBackfillOnBoot,
  streamBackfillPendingId,
} from "../stream-tenant-backfill-on-boot";

const SESSION_TENANT = testTenantId(7);
const FIRST_TENANT = testTenantId(1);
const ALPHA = testTenantId(41);
const LATE = testTenantId(44);
const ORPHAN = testTenantId(45);
const DELTA = testTenantId(47);
const LEGACY_STREAMS = 5; // three tenants, two memberships
const THREE_ON_SYSTEM = Array(3).fill(SYSTEM_TENANT_ID);

const { systemStream: _systemStream, tenancy: _tenancy, ...legacyTenantEntity } = tenantEntity;
const legacyTenantExecutor = createEventStoreExecutor(tenantTable, legacyTenantEntity, {
  entityName: "tenant",
});
const membershipExecutor = createEventStoreExecutor(
  tenantMembershipsTable,
  tenantMembershipEntity,
  { entityName: "tenant-membership" },
);
const admin = { ...TestUsers.systemAdmin, tenantId: SESSION_TENANT };

const stack = setupTestStackForSuite(() => ({
  features: [createConfigFeature(), createUserFeature(), createTenantFeature()],
  searchConfig: {
    tenantId: SYSTEM_TENANT_ID,
    searchableFields: ["name"],
    rankingFields: ["name"],
  },
}));
subjectKeysForEachTest();

const warnings: string[] = [];
const log = createFallbackLogger("stream-backfill-test", {
  error: () => undefined,
  info: () => undefined,
  warn: (message: string) => void warnings.push(message),
});

beforeAll(() => createEsOperationsTable(stack.db));

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    tenantTable,
    eventsTable,
    esOperationsTable,
  ]);
  await stack.search.dropAllIndexes?.();
  warnings.length = 0;
});

type StepOptions = Partial<Parameters<typeof runStreamTenantBackfillOnBoot>[0]>;

const runStep = (options: StepOptions = {}) =>
  runStreamTenantBackfillOnBoot({
    db: stack.db,
    registry: stack.registry,
    extraContext: { searchAdapter: stack.search },
    processName: "stream-backfill-test",
    ...options,
  });

/** One boot; no run may leave an operation row behind. */
async function boot(options?: StepOptions) {
  const outcome = await runStep(options);
  expect(await selectMany(stack.db, esOperationsTable, {})).toEqual([]);
  return outcome;
}

const systemDb = (tenantId: TenantId) =>
  createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test writes a legacy stream on an explicitly named tenant",
  });

async function legacyTenant(actorTenant: TenantId, id: TenantId, key: string) {
  const payload = { id, key, name: `${key} Freight` };
  const actor = createSystemUser(actorTenant);
  const result = await legacyTenantExecutor.create(payload, actor, systemDb(actorTenant));
  expect(result.isSuccess).toBe(true);
}

async function legacyMembership(actorTenant: TenantId, tenantId: TenantId) {
  const payload = { userId: TestUsers.user.id, tenantId, roles: JSON.stringify(["Admin"]) };
  const actor = createSystemUser(actorTenant);
  const result = await membershipExecutor.create(payload, actor, systemDb(tenantId));
  expect(result.isSuccess).toBe(true);
}

async function legacyEstate() {
  await legacyTenant(SESSION_TENANT, ALPHA, "alpha");
  await legacyTenant(FIRST_TENANT, testTenantId(42), "beta");
  await legacyTenant(SESSION_TENANT, testTenantId(43), "gamma");
  await legacyMembership(SESSION_TENANT, testTenantId(31));
  await legacyMembership(FIRST_TENANT, testTenantId(32));
  await drainEventConsumers(stack, [SEARCH_CONSUMER_NAME]);
}

/** First event of a stream, appended past the projections: only a rebuild gives it a row. */
const appendUnprojected = (
  stream: { aggregateId: TenantId; aggregateType: string; tenantId: TenantId; type: string },
  payload: Record<string, unknown>,
) =>
  append(stack.db, {
    ...stream,
    expectedVersion: 0,
    payload,
    metadata: { userId: "test-legacy" },
  });

/** `tenant.created` without a read row, shaped like alpha's. */
async function unprojectedTenant(tenantId: TenantId, id: TenantId, key: string) {
  const alphaEvents = await storedEvents(stack.db, { aggregateId: ALPHA });
  const template = alphaEvents.find(({ type }) => type === "tenant.created");
  if (!template) throw new Error("template tenant.created event missing");
  await appendUnprojected(
    { aggregateId: id, aggregateType: "tenant", tenantId, type: "tenant.created" },
    { ...template.payload, id, key, name: `${key} Freight` },
  );
}

async function tenantsOf(table: typeof eventsTable | typeof tenantTable, where = {}) {
  const rows = await selectMany<{ tenantId: string }>(stack.db, table, where);
  return rows.map(({ tenantId }) => tenantId);
}
const streamTenants = (aggregateId: string) => tenantsOf(eventsTable, { aggregateId });
const tenantRowTenants = () => tenantsOf(tenantTable);

async function searchHits(bucket: TenantId, term: string) {
  const hits = await stack.search.search(bucket, term, { filterType: "tenant" });
  return hits.map(({ entityId }) => String(entityId));
}

test("moves everything, then streams an old pod writes later, then does nothing", async () => {
  await legacyEstate();
  expect(await boot()).toMatchObject({
    tenant: "completed",
    user: "completed",
    aggregatesMigrated: LEGACY_STREAMS,
  });
  expect(await tenantRowTenants()).toEqual(THREE_ON_SYSTEM);
  expect(await searchHits(SESSION_TENANT, "alpha")).toEqual([]);

  await legacyTenant(SESSION_TENANT, LATE, "canary");
  expect((await boot()).aggregatesMigrated).toBe(1);
  expect(await streamTenants(LATE)).toEqual([SYSTEM_TENANT_ID]);
  expect(await tenantRowTenants()).toHaveLength(4);

  // A rebuild would give this event a row.
  await unprojectedTenant(SYSTEM_TENANT_ID, ORPHAN, "late");
  expect((await boot()).aggregatesMigrated).toBe(0);
  expect(await tenantRowTenants()).toHaveLength(4);
});

test("a crash after the moves is repaired through the derived-pending row", async () => {
  await legacyEstate();
  expect(await searchHits(SESSION_TENANT, "alpha")).toEqual([ALPHA]);

  // Crashed run: search docs cleaned and streams moved, but no rebuild or reindex yet.
  const moved = await backfillAggregateStreamTenants(stack.db, {
    aggregateType: "tenant",
    target: { kind: "system" },
    beforeMove: async ({ sourceTenantIds, aggregateId }) => {
      for (const source of sourceTenantIds) {
        await stack.search.remove(source as TenantId, "tenant", aggregateId);
      }
    },
  });
  expect(moved.aggregatesMigrated).toBe(3);
  await insertOne(stack.db, esOperationsTable, {
    id: streamBackfillPendingId("tenant"),
    operationType: "stream-migration",
    durationMs: 0,
    appliedBy: "boot",
  });
  expect(await tenantRowTenants()).not.toEqual(THREE_ON_SYSTEM);
  expect(await searchHits(SYSTEM_TENANT_ID, "alpha")).toEqual([]);

  // Only the two memberships still had to move, the moved tenants are rebuilt and reindexed anyway.
  expect(await boot()).toMatchObject({ tenant: "completed", aggregatesMigrated: 2 });
  expect(await tenantRowTenants()).toEqual(THREE_ON_SYSTEM);
  expect(await searchHits(SYSTEM_TENANT_ID, "alpha")).toEqual([ALPHA]);
  expect(await searchHits(SESSION_TENANT, "alpha")).toEqual([]);
  expect(await searchHits(FIRST_TENANT, "beta")).toEqual([]);
});

test("the lock serializes two parallel boots, the second finds nothing left", async () => {
  await legacyEstate();
  const outcomes = await Promise.all([runStep(), runStep()]);

  const moves = outcomes.map(({ aggregatesMigrated }) => aggregatesMigrated);
  expect(moves.sort()).toEqual([0, LEGACY_STREAMS]);
  expect(outcomes.flatMap(({ tenant, user }) => [tenant, user])).not.toContain("failed");
  expect(await tenantRowTenants()).toEqual(THREE_ON_SYSTEM);
  expect(await selectMany(stack.db, esOperationsTable, {})).toEqual([]);
});

test("a legacy stream only its own event gives away is found", async () => {
  await legacyTenant(SESSION_TENANT, ALPHA, "alpha");
  await unprojectedTenant(testTenantId(99), ORPHAN, "orphan");
  expect(await tenantRowTenants()).toEqual([SESSION_TENANT]);
  expect(await streamTenants(ORPHAN)).toEqual([testTenantId(99)]);

  expect(await boot()).toMatchObject({ tenant: "completed", aggregatesMigrated: 2 });
  expect(await streamTenants(ORPHAN)).toEqual([SYSTEM_TENANT_ID]);
  expect(await tenantRowTenants()).toEqual([SYSTEM_TENANT_ID, SYSTEM_TENANT_ID]);
});

test("an aggregate that keeps failing does not rerun the derived steps on every boot", async () => {
  await legacyEstate();
  // A membership stream whose earliest event carries no payload tenantId can never move.
  await appendUnprojected(
    {
      aggregateId: testTenantId(77),
      aggregateType: "tenant-membership",
      tenantId: SESSION_TENANT,
      type: "tenant-membership.noted",
    },
    {},
  );
  expect((await boot()).tenant).toBe("failed");
  expect(await tenantRowTenants()).toEqual(THREE_ON_SYSTEM);

  // A rebuild would give this event a row.
  await unprojectedTenant(SYSTEM_TENANT_ID, LATE, "late");
  expect(await boot()).toMatchObject({ tenant: "failed", aggregatesMigrated: 0 });
  expect(await tenantRowTenants()).toHaveLength(3);
});

test("without a search adapter it warns only when there is work, and writes nothing", async () => {
  expect((await boot({ extraContext: {}, log })).tenant).toBe("completed");
  expect(warnings).toEqual([]);

  await legacyEstate();
  expect((await boot({ extraContext: {}, log })).tenant).toBe("no-search-adapter");
  expect(warnings).not.toEqual([]);
  expect(await streamTenants(ALPHA)).toEqual([SESSION_TENANT]);

  expect((await boot()).aggregatesMigrated).toBe(LEGACY_STREAMS);
});

test('search: "none" moves the streams without an adapter', async () => {
  await legacyEstate();
  const withoutSearch = { extraContext: {}, search: "none", log } as const;
  expect(await boot(withoutSearch)).toMatchObject({
    tenant: "completed",
    aggregatesMigrated: LEGACY_STREAMS,
  });
  expect(await streamTenants(ALPHA)).toEqual([SYSTEM_TENANT_ID]);
  expect(await tenantRowTenants()).toEqual(THREE_ON_SYSTEM);
  expect(warnings).toEqual([]);

  expect((await boot(withoutSearch)).aggregatesMigrated).toBe(0);
});

test('search: "none" together with a searchAdapter is a configuration error', async () => {
  await legacyEstate();
  await expect(boot({ search: "none" })).rejects.toThrow(/search: "none".*searchAdapter/);
  expect(await streamTenants(ALPHA)).toEqual([SESSION_TENANT]);
});

test("a stream split over session tenant and SYSTEM is merged in event order", async () => {
  await boot();
  await legacyTenant(SESSION_TENANT, DELTA, "delta");
  await drainEventConsumers(stack, [SEARCH_CONSUMER_NAME]);
  await stack.http.writeOk(TenantHandlers.disable, { id: DELTA }, admin);
  expect(new Set(await streamTenants(DELTA))).toEqual(new Set([SESSION_TENANT, SYSTEM_TENANT_ID]));
  expect(await searchHits(SESSION_TENANT, "delta")).toEqual([DELTA]);

  expect((await boot()).aggregatesMigrated).toBe(1);
  const versions = (await storedEvents(stack.db, { aggregateId: DELTA })).map(
    ({ version }) => version,
  );
  expect(versions).toEqual(versions.map((_version, index) => index + 1));
  expect(new Set(await streamTenants(DELTA))).toEqual(new Set([SYSTEM_TENANT_ID]));
  expect(
    await stack.http.queryOk<object>("tenant:query:tenant:detail", { id: DELTA }, admin),
  ).toMatchObject({ isEnabled: false, version: versions.length });
  expect(await searchHits(SESSION_TENANT, "delta")).toEqual([]);
});
