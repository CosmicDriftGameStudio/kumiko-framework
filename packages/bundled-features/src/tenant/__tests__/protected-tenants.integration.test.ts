// protectedTenantIds: update and disable reject the listed tenants before any write; enable stays open.
// Without the option the handlers behave as before (covered by tenant.integration.test.ts).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../feature.ts";
import { tenantMembershipsTable } from "../membership-table.ts";
import { tenantEntity, tenantTable } from "../schema/tenant.ts";
import { TenantHandlers } from "../web/constants.ts";

// Hex letters, so an uppercase spelling differs from the configured id.
const protectedId = "abcdef00-0000-4000-8000-000000000041" as TenantId;
const otherId = testTenantId(42);

let stack: TestStack;

async function bootStack(protectedTenantIds: readonly TenantId[]): Promise<TestStack> {
  const booted = await setupTestStack({
    features: [createConfigFeature(), createTenantFeature({ protectedTenantIds })],
  });
  await unsafeCreateEntityTable(booted.db, tenantEntity);
  await unsafePushTables(booted.db, { configValuesTable, tenantMembershipsTable });
  return booted;
}

async function seedBoth(target: TestStack): Promise<void> {
  for (const [id, key] of [
    [protectedId, "protected-tenant"],
    [otherId, "other-tenant"],
  ] as const) {
    await target.http.writeOk(TenantHandlers.create, { id, key, name: key }, TestUsers.systemAdmin);
  }
}

async function eventCountOf(target: TestStack, aggregateId: string): Promise<number> {
  return (await selectMany<{ id: string }>(target.db, eventsTable, { aggregateId })).length;
}

async function tenantRow(target: TestStack, id: string) {
  const rows = await selectMany<{ name: string; isEnabled: boolean }>(target.db, tenantTable, {
    id,
  });
  return rows[0];
}

beforeAll(async () => {
  stack = await bootStack([protectedId]);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [tenantTable, eventsTable]);
  await seedBoth(stack);
});

describe("protectedTenantIds", () => {
  test("an uppercase spelling of the protected id is rejected too", async () => {
    const err = await stack.http.writeErr(
      TenantHandlers.disable,
      { id: protectedId.toUpperCase() },
      TestUsers.systemAdmin,
    );
    expectErrorIncludes(err, "tenant_protected");
    expect((await tenantRow(stack, protectedId))?.isEnabled).toBe(true);
  });

  test("SystemAdmin disable on a protected tenant is rejected, row and events unchanged", async () => {
    const eventsBefore = await eventCountOf(stack, protectedId);
    const err = await stack.http.writeErr(
      TenantHandlers.disable,
      { id: protectedId },
      TestUsers.systemAdmin,
    );
    expectErrorIncludes(err, "tenant_protected");
    expect((await tenantRow(stack, protectedId))?.isEnabled).toBe(true);
    expect(await eventCountOf(stack, protectedId)).toBe(eventsBefore);
  });

  test("SystemAdmin update on a protected tenant is rejected, row and events unchanged", async () => {
    const eventsBefore = await eventCountOf(stack, protectedId);
    const err = await stack.http.writeErr(
      TenantHandlers.update,
      { id: protectedId, changes: { name: "Renamed" }, version: 1 },
      TestUsers.systemAdmin,
    );
    expectErrorIncludes(err, "tenant_protected");
    expect((await tenantRow(stack, protectedId))?.name).toBe("protected-tenant");
    expect(await eventCountOf(stack, protectedId)).toBe(eventsBefore);
  });

  test("the entity-convention update of the edit screen is rejected for a protected tenant, too", async () => {
    const eventsBefore = await eventCountOf(stack, protectedId);
    const err = await stack.http.writeErr(
      "tenant:write:tenant:update",
      { id: protectedId, changes: { name: "Renamed", isEnabled: false }, version: 1 },
      TestUsers.systemAdmin,
    );
    expectErrorIncludes(err, "tenant_protected");
    const row = await tenantRow(stack, protectedId);
    expect(row?.name).toBe("protected-tenant");
    expect(row?.isEnabled).toBe(true);
    expect(await eventCountOf(stack, protectedId)).toBe(eventsBefore);
  });

  test("the entity-convention update still renames an unprotected tenant", async () => {
    await stack.http.writeOk(
      "tenant:write:tenant:update",
      { id: otherId, changes: { name: "Renamed" }, version: 1 },
      TestUsers.systemAdmin,
    );
    expect((await tenantRow(stack, otherId))?.name).toBe("Renamed");
  });

  test("other tenants can still be disabled, enabled and renamed", async () => {
    await stack.http.writeOk(TenantHandlers.disable, { id: otherId }, TestUsers.systemAdmin);
    expect((await tenantRow(stack, otherId))?.isEnabled).toBe(false);
    await stack.http.writeOk(TenantHandlers.enable, { id: otherId }, TestUsers.systemAdmin);
    expect((await tenantRow(stack, otherId))?.isEnabled).toBe(true);
    await stack.http.writeOk(
      TenantHandlers.update,
      { id: otherId, changes: { name: "Renamed" }, version: 3 },
      TestUsers.systemAdmin,
    );
    expect((await tenantRow(stack, otherId))?.name).toBe("Renamed");
  });

  test("a TenantAdmin of another tenant gets tenant_not_found for a protected id, not tenant_protected", async () => {
    const foreignAdmin = createTestUser({ id: 42, tenantId: otherId, roles: ["TenantAdmin"] });
    const err = await stack.http.writeErr(
      TenantHandlers.update,
      { id: protectedId, changes: { name: "Renamed" }, version: 1 },
      foreignAdmin,
    );
    expectErrorIncludes(err, "tenant_not_found");
    expect((await tenantRow(stack, protectedId))?.name).toBe("protected-tenant");
  });

  test("enable on a protected tenant stays allowed", async () => {
    await stack.http.writeOk(TenantHandlers.enable, { id: protectedId }, TestUsers.systemAdmin);
    expect((await tenantRow(stack, protectedId))?.isEnabled).toBe(true);
  });
});
