// Destroying a tenant removes the rows about it from read tables, by event, so a rebuild keeps them gone.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  KeyErasedError,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { dealerLinkFeature, importedDealersTable, knownDealerEntity } from "../feature";

const knownDealerTable = buildEntityTable(knownDealerEntity);

const dealerOne = testTenantId(61);
const dealerTwo = testTenantId(62);
const dealerThree = testTenantId(63);

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createUserFeature(),
      createTenantLifecycleFeature(),
      dealerLinkFeature,
    ],
    jobs: { consumerLane: "worker" },
  });
  await unsafePushTables(stack.db, { readSampleImportedDealers: importedDealersTable });
});

afterAll(async () => {
  resetPiiSubjectKmsForTests();
  await stack.cleanup();
});

describe("rows about a destroyed tenant", () => {
  test("destroying a tenant deletes the rows that point at it, a rebuild keeps them gone, the others stay", async () => {
    for (const [key, id] of [
      ["dealer-one", dealerOne],
      ["dealer-two", dealerTwo],
    ] as const) {
      await stack.http.writeOk(
        "tenant:write:create",
        { id, key, name: key },
        TestUsers.systemAdmin,
      );
    }
    expect(
      await selectMany(stack.db, importedDealersTable, { dealerTenantId: dealerOne }),
    ).toHaveLength(1);

    await seedDestroyingTenant(stack, dealerOne);
    expect(await driveDestructionToCompletion(stack, stack.db, dealerOne)).toBe("destroyed");

    expect(
      await selectMany(stack.db, importedDealersTable, { dealerTenantId: dealerOne }),
    ).toHaveLength(0);
    expect(
      await selectMany(stack.db, importedDealersTable, { dealerTenantId: dealerTwo }),
    ).toHaveLength(1);

    await rebuildProjection("dealer-links:projection:imported-dealers", {
      db: stack.db,
      registry: stack.registry,
    });
    expect(
      await selectMany(stack.db, importedDealersTable, { dealerTenantId: dealerOne }),
    ).toHaveLength(0);
    expect(
      await selectMany(stack.db, importedDealersTable, { dealerTenantId: dealerTwo }),
    ).toHaveLength(1);
  });

  test("an entity row about the destroyed tenant is forgotten and its personal data is unreadable", async () => {
    const kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
    const operator = testTenantId(60);
    await stack.http.writeOk(
      "tenant:write:create",
      { id: operator, key: "operator", name: "operator" },
      TestUsers.systemAdmin,
    );
    const db = createTenantDb({
      db: stack.db,
      tenantId: operator,
      mode: "system",
      reason: "test seeds an operator row about a dealer tenant",
    });
    const created = await createEventStoreExecutor(knownDealerTable, knownDealerEntity, {
      entityName: "known-dealer",
    }).create(
      { dealerTenantId: dealerThree, email: "dealer@example.com" },
      { id: crypto.randomUUID(), tenantId: operator, roles: ["Admin"] },
      db,
    );
    if (!created.isSuccess) throw new Error("seeding the known dealer failed");
    const rowId = String(created.data.id);

    await stack.http.writeOk(
      "tenant:write:create",
      { id: dealerThree, key: "dealer-three", name: "dealer-three" },
      TestUsers.systemAdmin,
    );
    await seedDestroyingTenant(stack, dealerThree);
    expect(await driveDestructionToCompletion(stack, stack.db, dealerThree)).toBe("destroyed");

    expect(await selectMany(stack.db, knownDealerTable, { id: rowId })).toHaveLength(0);
    await expect(
      kms.getKey({ kind: "record", entity: "known-dealer", id: rowId }),
    ).rejects.toBeInstanceOf(KeyErasedError);
  });
});
