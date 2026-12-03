// removeMember through the session-scoped TenantAdmin path: an admin acts on their own tenant only,
// never on themselves, and never on a member who holds a role above their own.
// Real HTTP via setupTestStack, no mocks.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { configValuesTable } from "../../config/table.ts";
import {
  createSessionsFeature,
  userSessionEntity,
  userSessionTable,
} from "../../sessions/index.ts";
import { hashPassword } from "../../shared/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { createTenantFeature } from "../feature.ts";
import { tenantInvitationEntity, tenantInvitationsTable } from "../invitation-table.ts";
import { tenantMembershipsTable } from "../membership-table.ts";
import { tenantEntity, tenantTable } from "../schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../seeding.ts";
import { TenantHandlers } from "../web/constants.ts";

let stack: TestStack;
let TENANT_A_ID: TenantId;
let TENANT_B_ID: TenantId;
let tenantAdminAId: string;
let regularUserBId: string;

function tenantAdminA(): SessionUser {
  return { id: tenantAdminAId, tenantId: TENANT_A_ID, roles: ["TenantAdmin"] };
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
    ],
  });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantInvitationEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    tenantInvitationsTable,
    userSessionTable,
    tenantTable,
    eventsTable,
  ]);
  await stack.redis.flushNamespace();

  TENANT_A_ID = crypto.randomUUID() as TenantId;
  TENANT_B_ID = crypto.randomUUID() as TenantId;
  await seedTenant(stack.db, {
    id: TENANT_A_ID,
    key: `tenant-a-${TENANT_A_ID.slice(0, 8)}`,
    name: "Tenant A",
  });
  await seedTenant(stack.db, {
    id: TENANT_B_ID,
    key: `tenant-b-${TENANT_B_ID.slice(0, 8)}`,
    name: "Tenant B",
  });

  ({ id: tenantAdminAId } = await seedUser(stack.db, {
    email: "admin-a@example.com",
    displayName: "Admin A",
    passwordHash: await hashPassword("pw-a-1234"),
    emailVerified: true,
  }));
  await seedTenantMembership(stack.db, {
    userId: tenantAdminAId,
    tenantId: TENANT_A_ID,
    roles: ["TenantAdmin"],
  });

  ({ id: regularUserBId } = await seedUser(stack.db, {
    email: "user-b@example.com",
    displayName: "User B",
    passwordHash: await hashPassword("pw-b-1234"),
    emailVerified: true,
  }));
  await seedTenantMembership(stack.db, {
    userId: regularUserBId,
    tenantId: TENANT_B_ID,
    roles: ["User"],
  });
});

describe("removeMember — TenantAdmin session-scoped path", () => {
  async function seedMember(email: string, tenantId: TenantId, roles: readonly string[]) {
    const { id } = await seedUser(stack.db, {
      email,
      displayName: email,
      passwordHash: await hashPassword("pw-rm-scoped-1234"),
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId: id, tenantId, roles });
    return id;
  }

  async function membershipRows(userId: string, tenantId: TenantId) {
    return selectMany(stack.db, tenantMembershipsTable, { userId, tenantId });
  }

  test("an admin removes a member of their own tenant, no tenantId in the payload", async () => {
    const memberId = await seedMember("rm-scoped-member@example.com", TENANT_A_ID, ["User"]);

    await stack.http.writeOk(TenantHandlers.removeMember, { userId: memberId }, tenantAdminA());

    expect(await membershipRows(memberId, TENANT_A_ID)).toHaveLength(0);
    const events = await selectMany<{ type: string; createdBy: string }>(stack.db, eventsTable, {
      tenantId: TENANT_A_ID,
    });
    const deleted = events.find((event) => event.type.endsWith(".deleted"));
    expect(deleted?.createdBy).toBe(tenantAdminAId);
  });

  test("an admin cannot name another tenant, and its member stays", async () => {
    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: regularUserBId, tenantId: TENANT_B_ID },
      tenantAdminA(),
    );
    expectErrorIncludes(err, "foreign_tenant");
    expect(await membershipRows(regularUserBId, TENANT_B_ID)).toHaveLength(1);
  });

  test("a user who is no member of the admin's tenant is not found", async () => {
    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: regularUserBId },
      tenantAdminA(),
    );
    expectErrorIncludes(err, "membership_not_found");
    expect(await membershipRows(regularUserBId, TENANT_B_ID)).toHaveLength(1);
  });

  test("an Admin cannot remove a TenantAdmin (role above their own)", async () => {
    const secondAdminId = await seedMember("rm-scoped-admin2@example.com", TENANT_A_ID, [
      "TenantAdmin",
    ]);
    const adminId = await seedMember("rm-scoped-plain-admin@example.com", TENANT_A_ID, ["Admin"]);

    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: secondAdminId },
      { id: adminId, tenantId: TENANT_A_ID, roles: ["Admin"] },
    );
    expectErrorIncludes(err, "unassignable_membership_role");
    expect(await membershipRows(secondAdminId, TENANT_A_ID)).toHaveLength(1);
  });

  test("a TenantAdmin cannot remove a member who holds a higher global role", async () => {
    const { id: operatorId } = await seedUser(stack.db, {
      email: "rm-scoped-operator@example.com",
      displayName: "Operator",
      passwordHash: await hashPassword("pw-rm-scoped-1234"),
      emailVerified: true,
      roles: ["SystemAdmin"],
    });
    await seedTenantMembership(stack.db, {
      userId: operatorId,
      tenantId: TENANT_A_ID,
      roles: ["User"],
    });

    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: operatorId },
      tenantAdminA(),
    );
    expectErrorIncludes(err, "unassignable_membership_role");
    expect(await membershipRows(operatorId, TENANT_A_ID)).toHaveLength(1);
  });

  test("a TenantAdmin cannot remove a DataProtectionOfficer member (unranked platform role)", async () => {
    const dpoId = await seedMember("rm-scoped-dpo@example.com", TENANT_A_ID, [
      "DataProtectionOfficer",
    ]);

    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: dpoId },
      tenantAdminA(),
    );
    expectErrorIncludes(err, "unassignable_membership_role");
    expect(await membershipRows(dpoId, TENANT_A_ID)).toHaveLength(1);
  });

  test("an admin cannot remove themselves", async () => {
    await seedMember("rm-scoped-admin3@example.com", TENANT_A_ID, ["TenantAdmin"]);

    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: tenantAdminAId },
      tenantAdminA(),
    );
    expectErrorIncludes(err, "cannot_remove_self");
    expect(await membershipRows(tenantAdminAId, TENANT_A_ID)).toHaveLength(1);
  });

  test("the last TenantAdmin cannot be removed by another admin of the tenant", async () => {
    const adminId = await seedMember("rm-scoped-admin4@example.com", TENANT_A_ID, ["Admin"]);
    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: tenantAdminAId },
      { id: adminId, tenantId: TENANT_A_ID, roles: ["TenantAdmin"] },
    );
    expectErrorIncludes(err, "last_tenant_admin");
    expect(await membershipRows(tenantAdminAId, TENANT_A_ID)).toHaveLength(1);
  });

  test("a regular User is denied", async () => {
    const memberId = await seedMember("rm-scoped-member2@example.com", TENANT_A_ID, ["User"]);

    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: memberId },
      { id: regularUserBId, tenantId: TENANT_A_ID, roles: ["User"] },
    );
    expectErrorIncludes(err, "access_denied");
    expect(await membershipRows(memberId, TENANT_A_ID)).toHaveLength(1);
  });

  test("a SystemAdmin still needs tenantId", async () => {
    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: regularUserBId },
      TestUsers.systemAdmin,
    );
    expectErrorIncludes(err, "validation_error");
    expect(await membershipRows(regularUserBId, TENANT_B_ID)).toHaveLength(1);
  });
});
