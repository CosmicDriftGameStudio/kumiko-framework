// signOutMember ends a member's sessions in the caller's session tenant and nothing else: the membership,
// the member's sessions in another tenant and their access tokens stay. Real HTTP via setupTestStack.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { expectErrorIncludes, resetTestTables, seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createAuditFeature } from "../../audit/feature.ts";
import { AuditQueries } from "../../audit/web/constants.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { configValuesTable } from "../../config/table.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenEntity, apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { PatHandlers, PatQueries } from "../../personal-access-tokens/web/constants.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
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

const PASSWORD = "pw-sign-out-1234"; // gitleaks:allow fake login password for the seeded test user

let stack: TestStack;
let TENANT_A: TenantId;
let TENANT_B: TenantId;
let admin: SessionUser;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createAuditFeature(),
      createPersonalAccessTokensFeature({
        scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
      }),
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantInvitationEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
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
    apiTokenTable,
  ]);
  await stack.redis.flushNamespace();

  TENANT_A = crypto.randomUUID() as TenantId;
  TENANT_B = crypto.randomUUID() as TenantId;
  await seedTenant(stack.db, { id: TENANT_A, key: `so-a-${TENANT_A.slice(0, 8)}`, name: "A" });
  await seedTenant(stack.db, { id: TENANT_B, key: `so-b-${TENANT_B.slice(0, 8)}`, name: "B" });

  const adminId = await seedMember("so-admin@example.com", TENANT_A, ["TenantAdmin"]);
  admin = { id: adminId, tenantId: TENANT_A, roles: ["TenantAdmin"] };
});

async function seedMember(
  email: string,
  tenantId: TenantId,
  roles: readonly string[],
): Promise<string> {
  const { id } = await seedUser(stack.db, {
    email,
    displayName: email,
    passwordHash: await hashPassword(PASSWORD),
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles });
  return id;
}

async function seedSession(userId: string, tenantId: TenantId): Promise<string> {
  const id = crypto.randomUUID();
  await seedRow(stack.db, userSessionTable, {
    id,
    userId,
    tenantId,
    createdAt: Temporal.Now.instant().subtract({ hours: 1 }),
    expiresAt: Temporal.Now.instant().add({ hours: 1 }),
    lastSeenAt: Temporal.Now.instant().subtract({ minutes: 5 }),
  });
  return id;
}

async function revokedAtOf(sessionId: string): Promise<unknown> {
  const rows = await selectMany<{ revokedAt: unknown }>(stack.db, userSessionTable, {
    id: sessionId,
  });
  return rows[0]?.revokedAt ?? null;
}

async function membershipCount(userId: string, tenantId: TenantId): Promise<number> {
  return (await selectMany(stack.db, tenantMembershipsTable, { userId, tenantId })).length;
}

describe("signOutMember", () => {
  test("ends the member's sessions in this tenant, leaves other tenant, tokens and membership", async () => {
    const memberId = await seedMember("so-member@example.com", TENANT_A, ["User"]);
    await seedTenantMembership(stack.db, { userId: memberId, tenantId: TENANT_B, roles: ["User"] });
    const sessionsA = [
      await seedSession(memberId, TENANT_A),
      await seedSession(memberId, TENANT_A),
    ];
    const sessionB = await seedSession(memberId, TENANT_B);
    for (const tenantId of [TENANT_A, TENANT_B]) {
      await stack.http.writeOk(
        PatHandlers.create,
        { name: "ci", scopes: ["tokens:read"] },
        { id: memberId, tenantId, roles: ["User"], signedInAt: Math.floor(Date.now() / 1000) },
      );
    }

    await stack.http.writeOk(TenantHandlers.signOutMember, { userId: memberId }, admin);

    for (const sessionId of sessionsA) expect(await revokedAtOf(sessionId)).not.toBeNull();
    expect(await revokedAtOf(sessionB)).toBeNull();
    const tokens = await selectMany<{ revokedAt: string | null }>(stack.db, apiTokenTable, {
      userId: memberId,
    });
    expect(tokens).toHaveLength(2);
    expect(tokens.every((token) => token.revokedAt === null)).toBe(true);
    expect(await membershipCount(memberId, TENANT_A)).toBe(1);
  });

  test("the tenant audit log names the admin as actor and the member as subject", async () => {
    const memberId = await seedMember("so-audited@example.com", TENANT_A, ["User"]);
    await seedSession(memberId, TENANT_A);

    await stack.http.writeOk(TenantHandlers.signOutMember, { userId: memberId }, admin);

    const res = await stack.http.queryOk<{
      rows: readonly {
        type: string;
        createdBy: string;
        payload: { userId?: string } | null;
      }[];
    }>(AuditQueries.list, {}, admin);
    const entry = res.rows.find((row) => row.type === "tenant:event:member-signed-out");
    expect(entry?.createdBy).toBe(admin.id);
    expect(entry?.payload?.userId).toBe(memberId);
  });

  test("a SystemAdmin signs out a member of the session tenant; the audit entry is keyed by the person", async () => {
    const memberId = await seedMember("so-sys-member@example.com", TENANT_A, ["User"]);
    const sessionId = await seedSession(memberId, TENANT_A);
    const systemAdmin: SessionUser = {
      id: crypto.randomUUID(),
      tenantId: TENANT_A,
      roles: ["SystemAdmin"],
    };

    await stack.http.writeOk(TenantHandlers.signOutMember, { userId: memberId }, systemAdmin);

    expect(await revokedAtOf(sessionId)).not.toBeNull();
    const res = await stack.http.queryOk<{
      rows: readonly { type: string; aggregateId: string; createdBy: string }[];
    }>(AuditQueries.list, {}, admin);
    const entry = res.rows.find((row) => row.type === "tenant:event:member-signed-out");
    expect(entry?.aggregateId).toBe(memberId);
    expect(entry?.createdBy).toBe(systemAdmin.id);
  });

  test("a SystemAdmin cannot sign themselves out", async () => {
    const systemAdmin: SessionUser = {
      id: await seedMember("so-sys-self@example.com", TENANT_A, ["User"]),
      tenantId: TENANT_A,
      roles: ["SystemAdmin"],
    };

    const err = await stack.http.writeErr(
      TenantHandlers.signOutMember,
      { userId: systemAdmin.id },
      systemAdmin,
    );

    expectErrorIncludes(err, "cannot_sign_out_self");
  });

  test("a foreign tenantId in the payload does not reach another tenant", async () => {
    const memberId = await seedMember("so-both@example.com", TENANT_A, ["User"]);
    await seedTenantMembership(stack.db, { userId: memberId, tenantId: TENANT_B, roles: ["User"] });
    const sessionA = await seedSession(memberId, TENANT_A);
    const sessionB = await seedSession(memberId, TENANT_B);
    const systemAdmin: SessionUser = {
      id: crypto.randomUUID(),
      tenantId: TENANT_A,
      roles: ["SystemAdmin"],
    };

    await stack.http.writeOk(
      TenantHandlers.signOutMember,
      { userId: memberId, tenantId: TENANT_B },
      systemAdmin,
    );

    expect(await revokedAtOf(sessionA)).not.toBeNull();
    expect(await revokedAtOf(sessionB)).toBeNull();
  });

  test("signing the same person out twice succeeds both times", async () => {
    const memberId = await seedMember("so-twice@example.com", TENANT_A, ["User"]);
    await seedSession(memberId, TENANT_A);

    await stack.http.writeOk(TenantHandlers.signOutMember, { userId: memberId }, admin);
    await stack.http.writeOk(TenantHandlers.signOutMember, { userId: memberId }, admin);

    const res = await stack.http.queryOk<{ rows: readonly { type: string }[] }>(
      AuditQueries.list,
      {},
      admin,
    );
    expect(res.rows.filter((row) => row.type === "tenant:event:member-signed-out")).toHaveLength(2);
  });

  test("a user who is no member of the admin's tenant is not found", async () => {
    const otherId = await seedMember("so-other2@example.com", TENANT_B, ["User"]);
    const sessionId = await seedSession(otherId, TENANT_B);

    const err = await stack.http.writeErr(TenantHandlers.signOutMember, { userId: otherId }, admin);

    expectErrorIncludes(err, "membership_not_found");
    expect(await revokedAtOf(sessionId)).toBeNull();
  });

  test("an Admin cannot sign out a TenantAdmin (role above their own)", async () => {
    const secondAdminId = await seedMember("so-admin2@example.com", TENANT_A, ["TenantAdmin"]);
    const plainAdminId = await seedMember("so-plain-admin@example.com", TENANT_A, ["Admin"]);
    const sessionId = await seedSession(secondAdminId, TENANT_A);

    const err = await stack.http.writeErr(
      TenantHandlers.signOutMember,
      { userId: secondAdminId },
      { id: plainAdminId, tenantId: TENANT_A, roles: ["Admin"] },
    );

    expectErrorIncludes(err, "unassignable_membership_role");
    expect(await revokedAtOf(sessionId)).toBeNull();
  });

  test("an admin cannot sign themselves out", async () => {
    const sessionId = await seedSession(admin.id, TENANT_A);

    const err = await stack.http.writeErr(
      TenantHandlers.signOutMember,
      { userId: admin.id },
      admin,
    );

    expectErrorIncludes(err, "cannot_sign_out_self");
    expect(await revokedAtOf(sessionId)).toBeNull();
  });

  test("a regular User is denied", async () => {
    const memberId = await seedMember("so-member2@example.com", TENANT_A, ["User"]);
    const otherUserId = await seedMember("so-user@example.com", TENANT_A, ["User"]);
    const sessionId = await seedSession(memberId, TENANT_A);

    const err = await stack.http.writeErr(
      TenantHandlers.signOutMember,
      { userId: memberId },
      { id: otherUserId, tenantId: TENANT_A, roles: ["User"] },
    );

    expectErrorIncludes(err, "access_denied");
    expect(await revokedAtOf(sessionId)).toBeNull();
  });
});

describe("signOutMember without the sessions feature", () => {
  let bareStack: TestStack;

  beforeAll(async () => {
    bareStack = await setupTestStack({
      features: [
        createConfigFeature(),
        createUserFeature(),
        createTenantFeature(),
        createAuthFoundationFeature(),
        createAuditFeature(),
      ],
    });
  });

  afterAll(async () => {
    await bareStack.cleanup();
  });

  test("fails with 422 sessions_not_mounted and writes no audit event", async () => {
    const tenantId = crypto.randomUUID() as TenantId;
    await seedTenant(bareStack.db, {
      id: tenantId,
      key: `so-bare-${tenantId.slice(0, 8)}`,
      name: "Bare",
    });
    const { id: memberId } = await seedUser(bareStack.db, {
      email: "so-bare-member@example.com",
      displayName: "Bare",
      passwordHash: await hashPassword(PASSWORD),
      emailVerified: true,
    });
    await seedTenantMembership(bareStack.db, { userId: memberId, tenantId, roles: ["User"] });
    const bareAdmin: SessionUser = { id: crypto.randomUUID(), tenantId, roles: ["TenantAdmin"] };

    const err = await bareStack.http.writeErr(
      TenantHandlers.signOutMember,
      { userId: memberId },
      bareAdmin,
    );

    expect(err.httpStatus).toBe(422);
    expectErrorIncludes(err, "sessions_not_mounted");
    const events = await selectMany(bareStack.db, eventsTable, {
      type: "tenant:event:member-signed-out",
    });
    expect(events).toHaveLength(0);
  });
});
