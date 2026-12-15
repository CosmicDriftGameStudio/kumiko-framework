// tenantRef: destroying a tenant also deletes the rows of a global read table that point at it.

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
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { dealerLinkFeature, importedDealersTable } from "../feature";

const dealerOne = testTenantId(61);
const dealerTwo = testTenantId(62);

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
  await stack.cleanup();
});

describe("tenantRef", () => {
  test("destroying a tenant deletes the rows that point at it and keeps the others", async () => {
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
  });
});
