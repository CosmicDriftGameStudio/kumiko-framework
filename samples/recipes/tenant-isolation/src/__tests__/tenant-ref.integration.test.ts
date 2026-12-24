// Destroying a tenant removes the rows about it from read tables, by event, so a rebuild keeps
// them gone.

import { beforeAll, expect, test } from "bun:test";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle/testing";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStackForSuite,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { dealerLinkFeature, importedDealersTable, knownDealerEntity } from "../feature";

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createTenantFeature(),
    createComplianceProfilesFeature(),
    createUserFeature(),
    createTenantLifecycleFeature(),
    dealerLinkFeature,
  ],
  jobs: { consumerLane: "worker" },
}));
beforeAll(() => unsafePushTables(stack.db, { readSampleImportedDealers: importedDealersTable }));
const subjectKeys = subjectKeysForEachTest();

async function createDealer(key: string) {
  const { tenantId } = userOfNewTenant();
  const tenant = { id: tenantId, key, name: key };
  await stack.http.writeOk("tenant:write:create", tenant, TestUsers.systemAdmin);
  return {
    importedRows: () => selectMany(stack.db, importedDealersTable, { dealerTenantId: tenantId }),
    async destroy(): Promise<void> {
      await seedDestroyingTenant(stack, tenantId);
      expect(await driveDestructionToCompletion(stack, stack.db, tenantId)).toBe("destroyed");
    },
    tenantId,
  };
}

test("destroying a tenant deletes the rows that point at it, a rebuild keeps them gone, the others stay", async () => {
  const destroyed = await createDealer("dealer-one");
  const kept = await createDealer("dealer-two");
  expect(await destroyed.importedRows()).toHaveLength(1);

  await destroyed.destroy();
  expect(await destroyed.importedRows()).toEqual([]);
  expect(await kept.importedRows()).toHaveLength(1);

  const { db, registry } = stack;
  await rebuildProjection("dealer-links:projection:imported-dealers", { db, registry });
  expect(await destroyed.importedRows()).toEqual([]);
  expect(await kept.importedRows()).toHaveLength(1);
});

test("an entity row about the destroyed tenant is forgotten and its personal data is unreadable", async () => {
  const dealer = await createDealer("dealer-three");
  const operator = userOfNewTenant(["Admin"]);
  const knownDealers = buildEntityTable(knownDealerEntity);
  const entityName = "known-dealer";
  const created = await createEventStoreExecutor(knownDealers, knownDealerEntity, {
    entityName,
  }).create(
    { dealerTenantId: dealer.tenantId, email: "dealer@example.com" },
    operator,
    createTenantDb({
      db: stack.db,
      tenantId: operator.tenantId,
      mode: "system",
      reason: "test seeds an operator row about a dealer tenant",
    }),
  );
  if (!created.isSuccess) throw new Error("seeding the known dealer failed");
  const id = String(created.data.id);
  const subject = { kind: "record", entity: entityName, id } as const;
  expect(await subjectKeys.keyState(subject)).toBe("usable");

  await dealer.destroy();

  expect(await selectMany(stack.db, knownDealers, { id })).toEqual([]);
  expect(await subjectKeys.keyState(subject)).toBe("erased");
});
