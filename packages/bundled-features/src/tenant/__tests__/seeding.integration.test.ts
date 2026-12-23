// The seed helpers other suites build their fixtures on: a seed that stopped writing its event but
// kept writing the row would let those suites pass on bogus state. Plus activeMemberTenantIds.

import { describe, expect, test } from "bun:test";
import { SYSTEM_USER_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStackForSuite,
  storedEvents,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { activeMemberTenantIds } from "../active-memberships.ts";
import { tenantTable } from "../schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../seeding.ts";
import { tenantStage } from "./tenant-suite.ts";

const stack = setupTestStackForSuite(() => ({ features: identityFeatures() }));
const { rowsOf, membershipsOf, newTenant, newMember, join } = tenantStage(stack);

const newId = (): TenantId => crypto.randomUUID();
const eventsOf = (aggregateId: unknown) => storedEvents(stack.db, { aggregateId });

describe("seedTenant", () => {
  test("writes the projection row with id, key and name", async () => {
    const tenant = { id: newId(), key: "row", name: "Tenant A" };
    expect((await seedTenant(stack.db, tenant)).id).toBe(tenant.id);
    expect(await rowsOf(tenantTable, { id: tenant.id })).toMatchObject([tenant]);
  });

  test("emits one tenant.created on the tenant's stream", async () => {
    const id = newId();
    const values = { key: "event", name: "Tenant A" };
    await seedTenant(stack.db, { id, ...values });
    // The id is the event's aggregateId, the payload carries the other fields.
    const created = { type: "tenant.created", aggregateId: id, payload: values };
    expect(await eventsOf(id)).toMatchObject([created]);
  });

  test("a second call for the same id changes nothing", async () => {
    const id = newId();
    await seedTenant(stack.db, { id, key: "twice", name: "Tenant A" });
    await seedTenant(stack.db, { id, key: "twice", name: "Tenant A v2" });
    expect(await rowsOf(tenantTable, { id })).toMatchObject([{ name: "Tenant A" }]);
    expect(await eventsOf(id)).toMatchObject([{ type: "tenant.created" }]);
  });

  test("two different tenants both land in the projection", async () => {
    const ids = [await newTenant(), await newTenant()];
    const rows = await rowsOf(tenantTable, { id: ids });
    expect(rows.map((row) => row["id"]).sort()).toEqual(ids.sort());
  });

  // The losing creates see stream version 0 at the pre-check and only learn about the winner via
  // version_conflict from create(); that must resolve to the id, not throw.
  test("parallel seeds of one id all resolve with it and write one tenant.created", async () => {
    for (let round = 0; round < 5; round++) {
      const id = newId();
      const seeds = Array.from({ length: 8 }, (_, racer) =>
        seedTenant(stack.db, { id, key: `race-${round}-${racer}`, name: `Race ${racer}` }),
      );
      expect((await Promise.all(seeds)).map((seeded) => seeded.id)).toEqual(Array(8).fill(id));
      expect(await rowsOf(tenantTable, { id })).toHaveLength(1);
      expect(await eventsOf(id)).toMatchObject([{ type: "tenant.created" }]);
    }
  });
});

describe("seedTenantMembership", () => {
  const newPair = () => ({ userId: newId(), tenantId: newId() });
  const rowsOfPair = ({ userId, tenantId }: ReturnType<typeof newPair>) =>
    membershipsOf({ id: userId, tenantId });

  test("writes the projection row with the given userId, tenantId and roles", async () => {
    const pair = newPair();
    await seedTenantMembership(stack.db, { ...pair, roles: ["Admin", "Billing"] });
    const row = { ...pair, roles: JSON.stringify(["Admin", "Billing"]) };
    expect(await rowsOfPair(pair)).toMatchObject([row]);
  });

  test("writes one tenant-membership.created with the seeded data", async () => {
    const pair = newPair();
    const { id } = await seedTenantMembership(stack.db, { ...pair, roles: ["User"] });
    const payload = { ...pair, roles: JSON.stringify(["User"]) };
    expect(await eventsOf(id)).toMatchObject([{ type: "tenant-membership.created", payload }]);
  });

  test("a second call for the same pair adds neither a row nor an event", async () => {
    const pair = newPair();
    const { id } = await seedTenantMembership(stack.db, { ...pair, roles: ["User"] });
    await seedTenantMembership(stack.db, { ...pair, roles: ["User"] });
    expect(await rowsOf(eventsTable, { tenantId: pair.tenantId })).toHaveLength(1);
    expect(await rowsOfPair(pair)).toMatchObject([{ id }]);
  });

  test("returns the id of the stored row, on create and on the no-op", async () => {
    const pair = newPair();
    const created = await seedTenantMembership(stack.db, { ...pair, roles: ["User"] });
    const again = await seedTenantMembership(stack.db, { ...pair, roles: ["User"] });
    expect(created.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(again.id).toBe(created.id);
    expect(await rowsOfPair(pair)).toMatchObject([{ id: created.id }]);
  });

  test("records the `by` user as insertedById, audit joins events to users over it", async () => {
    const pair = newPair();
    const by = createTestUser({ id: 99, tenantId: pair.tenantId });
    await seedTenantMembership(stack.db, { ...pair, roles: ["User"], by });
    expect(await rowsOfPair(pair)).toMatchObject([{ insertedById: by.id }]);
  });

  test("default `by` is the system user of the member's tenant", async () => {
    const pair = newPair();
    const { id } = await seedTenantMembership(stack.db, { ...pair, roles: ["User"] });
    expect(await rowsOfPair(pair)).toMatchObject([{ insertedById: SYSTEM_USER_ID }]);
    const created = { type: "tenant-membership.created", tenantId: pair.tenantId };
    expect(await eventsOf(id)).toMatchObject([created]);
  });
});

// A tenant row that cannot be read is no proof of an active tenant.
test("activeMemberTenantIds keeps only tenants whose row is enabled and active", async () => {
  const active = await newTenant();
  const disabled = await newTenant();
  const destroying = await newTenant();
  const user = await newMember(active);
  for (const tenantId of [disabled, destroying, newId()]) await join(user, tenantId);
  await updateRows(
    stack.db,
    tenantTable,
    { isEnabled: false },
    { id: disabled },
    { projectionOnly: "test disables the tenant without ending its memberships" },
  );
  await updateRows(
    stack.db,
    tenantTable,
    { status: "destroying" },
    { id: destroying },
    { projectionOnly: "test puts the tenant into destruction without ending its memberships" },
  );
  expect([...(await activeMemberTenantIds(stack.db, user.id))]).toEqual([active]);
});
