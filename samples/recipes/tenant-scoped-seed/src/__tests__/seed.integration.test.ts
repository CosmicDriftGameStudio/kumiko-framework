// Creating a tenant fills that tenant, and only that one, with the starter incidents.

import { expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature, TenantHandlers } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { incidentsFeature, incidentTable } from "../feature";

const operator = createTestUser({ id: 1, roles: ["SystemAdmin"], tenantId: testTenantId(1) });

const stack = setupTestStackForSuite(() => ({
  features: [createConfigFeature(), createUserFeature(), createTenantFeature(), incidentsFeature],
}));

test("a new tenant starts with the sample incidents", async () => {
  const id = testTenantId(2);
  await stack.http.writeOk(TenantHandlers.create, { id, key: "acme", name: "Acme" }, operator);

  const seeded = await selectMany<{ title: string }>(stack.db, incidentTable, { tenantId: id });
  expect(seeded.map((incident) => incident.title).sort()).toEqual([
    "Sample: high-severity example",
    "Welcome, your first incident",
  ]);
  expect(await selectMany(stack.db, incidentTable, { tenantId: operator.tenantId })).toEqual([]);
});
