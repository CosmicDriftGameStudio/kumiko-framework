// runProdApp moves legacy tenant and membership streams onto their new tenant before the boot
// seeds. There is no completion marker: every boot scans again and moves late legacy streams (a
// stream planted between the boots is moved too); a pending row exists only during an unfinished
// run, so a clean boot writes nothing. A file of its own because it reads whole tables.
// Legacy streams come from the real executor over a tenant entity copy without
// systemStream/tenancy.

import { expect, test } from "bun:test";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createTenantFeature,
  tenantEntity,
  tenantMembershipEntity,
  tenantMembershipsTable,
  tenantTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature, userEntity } from "@cosmicdrift/kumiko-bundled-features/user";
import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { esOperationsTable } from "@cosmicdrift/kumiko-framework/es-ops";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createInMemorySearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { bootSuite } from "./boot-stage.ts";

const suite = bootSuite({
  entities: [userEntity, tenantEntity],
  tables: { configValuesTable, tenantMembershipsTable },
});

const SESSION_TENANT = testTenantId(7);
const MEMBER_TENANT = testTenantId(31);
const TENANT_ALPHA = testTenantId(41);
const TENANT_CANARY = testTenantId(44);
const TENANT_LATE = testTenantId(46);

const { systemStream: _systemStream, tenancy: _tenancy, ...legacyTenantEntity } = tenantEntity;
const legacyTenantExecutor = createEventStoreExecutor(tenantTable, legacyTenantEntity, {
  entityName: "tenant",
});
const membershipExecutor = createEventStoreExecutor(
  tenantMembershipsTable,
  tenantMembershipEntity,
  { entityName: "tenant-membership" },
);

const legacySystemDb = (tenantId: TenantId) =>
  createTenantDb({
    db: suite.db,
    tenantId,
    mode: "system",
    reason: "test writes a legacy stream on a tenant today's handlers would refuse",
  });

async function legacyCreateTenant(id: TenantId, key: string, name: string): Promise<void> {
  const result = await legacyTenantExecutor.create(
    { id, key, name },
    createSystemUser(SESSION_TENANT),
    legacySystemDb(SESSION_TENANT),
  );
  expect(result.isSuccess).toBe(true);
}

const eventsOf = (aggregateId: string) =>
  selectMany<{ tenantId: string; type: string; payload: Record<string, unknown> }>(
    suite.db,
    eventsTable,
    { aggregateId },
  );
const streamTenants = async (aggregateId: string) =>
  (await eventsOf(aggregateId)).map((row) => row.tenantId);

const boot = () =>
  suite.bootProd({
    features: [createConfigFeature(), createUserFeature(), createTenantFeature()],
    allowPlaintextPii: "stream backfill boot test",
    extraContext: { searchAdapter: createInMemorySearchAdapter() },
  });

test("every boot moves the legacy streams it finds, a clean boot writes nothing", async () => {
  await legacyCreateTenant(TENANT_ALPHA, "alpha", "Alpha Freight");
  const membership = await membershipExecutor.create(
    { userId: "legacy-user", tenantId: MEMBER_TENANT, roles: JSON.stringify(["Admin"]) },
    createSystemUser(SESSION_TENANT),
    legacySystemDb(MEMBER_TENANT),
  );
  expect(membership.isSuccess).toBe(true);
  expect(await streamTenants(TENANT_ALPHA)).toEqual([SESSION_TENANT]);

  await suite.stopNow(await boot());

  expect(await streamTenants(TENANT_ALPHA)).toEqual([SYSTEM_TENANT_ID]);
  const tenants = await selectMany<{ tenantId: string }>(suite.db, tenantTable, {});
  expect(tenants.map((row) => row.tenantId)).toEqual([SYSTEM_TENANT_ID]);
  const memberships = await selectMany<{ id: string; tenantId: string }>(
    suite.db,
    tenantMembershipsTable,
    {},
  );
  expect(memberships.map((row) => row.tenantId)).toEqual([MEMBER_TENANT]);
  expect(await streamTenants(memberships[0]?.id ?? "")).toEqual([MEMBER_TENANT]);

  // An old pod writes a legacy stream after the first boot: the next boot moves it.
  await legacyCreateTenant(TENANT_CANARY, "canary", "Canary Freight");
  await suite.stopNow(await boot());
  expect(await streamTenants(TENANT_CANARY)).toEqual([SYSTEM_TENANT_ID]);

  // Boot 3 has nothing to move and does not rebuild: a SYSTEM-stream event stays unprojected.
  const created = (await eventsOf(TENANT_ALPHA)).find((row) => row.type === "tenant.created");
  if (!created) throw new Error("template tenant.created event missing");
  await append(suite.db, {
    aggregateId: TENANT_LATE,
    aggregateType: "tenant",
    tenantId: SYSTEM_TENANT_ID,
    expectedVersion: 0,
    type: "tenant.created",
    payload: { ...created.payload, key: "late", name: "Late Freight" },
    metadata: { userId: "test-legacy" },
  });
  const before = await selectMany(suite.db, tenantTable, {});
  await boot();
  expect(await selectMany(suite.db, tenantTable, {})).toHaveLength(before.length);
  // No pending row is left, and none was ever needed. Only the backfill's own rows count: the
  // search reindex of every boot writes its completion marker whenever it finishes.
  expect(
    await selectMany(suite.db, esOperationsTable, { operationType: "stream-migration" }),
  ).toEqual([]);
});
