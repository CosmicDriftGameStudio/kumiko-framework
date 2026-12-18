// A membership counts only while its tenant row says the tenant is enabled and active; a tenant row
// that cannot be read is no proof of an active tenant.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { activeMemberTenantIds } from "../active-memberships.ts";
import { createTenantFeature } from "../feature.ts";
import { tenantEntity, tenantTable } from "../schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../seeding.ts";

const activeTenant = testTenantId(41);
const disabledTenant = testTenantId(42);
const destroyingTenant = testTenantId(43);
const orphanTenant = testTenantId(44);

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createConfigFeature(), createUserFeature(), createTenantFeature()],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("activeMemberTenantIds", () => {
  test("keeps only memberships whose tenant row is enabled and active", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "active-memberships@example.com",
      displayName: "Member",
      emailVerified: true,
    });
    for (const [id, key] of [
      [activeTenant, "am-active"],
      [disabledTenant, "am-disabled"],
      [destroyingTenant, "am-destroying"],
    ] as const) {
      await seedTenant(stack.db, { id, key, name: key });
    }
    for (const tenantId of [activeTenant, disabledTenant, destroyingTenant, orphanTenant]) {
      await seedTenantMembership(stack.db, { userId, tenantId, roles: ["User"] });
    }
    await updateRows(
      stack.db,
      tenantTable,
      { isEnabled: false },
      { id: disabledTenant },
      { projectionOnly: "test disables the tenant without ending its memberships" },
    );
    await updateRows(
      stack.db,
      tenantTable,
      { status: "destroying" },
      { id: destroyingTenant },
      { projectionOnly: "test puts the tenant into destruction without ending its memberships" },
    );

    const active = await activeMemberTenantIds(stack.db, userId);

    expect([...active]).toEqual([activeTenant]);
  });
});
