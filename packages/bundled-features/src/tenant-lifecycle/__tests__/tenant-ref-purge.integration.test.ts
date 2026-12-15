import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { insertOne, table as pgTable, selectMany, uuid } from "@cosmicdrift/kumiko-framework/db";
import { defineApply, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createUserFeature } from "../../user/index.ts";
import { createTenantLifecycleFeature } from "../index.ts";
import { driveDestructionToCompletion, seedDestroyingTenant } from "../testing.ts";

const dealerOne = testTenantId(61);
const dealerTwo = testTenantId(62);

const importedDealersTable = pgTable("read_ref_imported_dealers", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  dealerTenantId: uuid("dealer_tenant_id").notNull(),
});

const refFeature = defineFeature("refpurge", (r) => {
  r.projection({
    name: "imported-dealers",
    source: "tenant",
    table: importedDealersTable,
    tenantRef: "dealerTenantId",
    apply: {
      "tenant.created": defineApply(async (event, tx, table) => {
        await insertOne(tx, table, {
          id: crypto.randomUUID(),
          tenantId: event.tenantId,
          dealerTenantId: event.aggregateId,
        });
      }),
    },
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createUserFeature(),
      createTenantLifecycleFeature(),
      refFeature,
    ],
    jobs: { consumerLane: "worker" },
  });
  await unsafePushTables(stack.db, { readRefImportedDealers: importedDealersTable });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("tenantRef purge on tenant destroy", () => {
  test("rows of the global table that reference the destroyed tenant are gone, other tenants' rows stay", async () => {
    for (const [key, id] of [
      ["ref-one", dealerOne],
      ["ref-two", dealerTwo],
    ] as const) {
      await stack.http.writeOk(
        TenantHandlers.create,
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

  test("a tenantRef naming a column the table does not have fails at registration", () => {
    expect(() =>
      defineFeature("refbad", (r) => {
        r.projection({
          name: "bad-ref",
          source: "tenant",
          table: importedDealersTable,
          tenantRef: "noSuchColumn",
          apply: {},
        });
      }),
    ).toThrow(/tenantRef "noSuchColumn"/);
  });
});
