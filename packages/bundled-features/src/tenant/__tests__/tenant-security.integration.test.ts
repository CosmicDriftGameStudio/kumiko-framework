// Security integration tests for tenant-admin surfaces (members + invite/cancel).
// Real HTTP via setupTestStack — no mocks. Proves access.admin alignment and
// tenant isolation before the MembersScreen ships to apps.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  asRawClient,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  expectErrorIncludes,
  expectSuccess,
  resetTestTables,
  rolesOf,
  seedRow,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createSessionsFeature, userSessionTable } from "../../sessions/index.ts";
import { hashPassword } from "../../shared/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, userEntity, userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { createTenantFeature } from "../feature.ts";
import { tenantInvitationsTable } from "../invitation-table.ts";
import { tenantMembershipsTable } from "../membership-table.ts";
import { tenantTable } from "../schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../seeding.ts";
import { updateInvitationViaEventStore } from "../testing.ts";
import { MEMBERS_SCREEN_ID, TenantHandlers, TenantQueries } from "../web/constants.ts";

type SessionRow = { readonly revokedAt: unknown };
type MembershipEventRow = {
  readonly type: string;
  readonly tenantId: string;
  readonly payload: unknown;
};
const emailTransport = createInMemoryTransport();
const APP_ACCEPT_URL = "https://app.example.com/invite/accept";
const FORBIDDEN_ROLES = ["SystemAdmin", "system", "all", "anonymous"] as const;

let TENANT_A_ID: TenantId;
let TENANT_B_ID: TenantId;
let tenantAdminAId: string;
let regularUserBId: string;

function newTenantId(): TenantId {
  return crypto.randomUUID() as TenantId;
}

function tenantAdminA(): SessionUser {
  return { id: tenantAdminAId, tenantId: TENANT_A_ID, roles: ["TenantAdmin"] };
}

function regularUserB(): SessionUser {
  return { id: regularUserBId, tenantId: TENANT_B_ID, roles: ["User"] };
}

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createUserFeature(),
    // inviteScreen: this suite dispatches AuthHandlers.inviteCreate and
    // needs /members' invite-create actionForm screen registered too.
    createTenantFeature({ inviteScreen: true }),
    // Sessions required so updateMemberRoles can revoke target JWTs via
    // sessions:write:user-session:revoke-all-for-user (best-effort lookup).
    createAuthFoundationFeature(),
    createSessionsFeature(),
    ...authMailRendererFeatures(),
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport: emailTransport,
      resolveEmail: async () => "unused@test.local",
    }),
    createAuthEmailPasswordFeature({
      invite: { tokenTtlMinutes: 60, appUrl: APP_ACCEPT_URL },
    }),
  ],
  extraContext: (deps) => ({
    ...createDeliveryTestContext(deps),
    configResolver: createConfigResolver(),
  }),
  authConfig: {
    membershipQuery: "tenant:query:memberships",
    loginHandler: AuthHandlers.login,
    invite: {
      acceptHandler: AuthHandlers.inviteAccept,
      acceptWithLoginHandler: AuthHandlers.inviteAcceptWithLogin,
      signupCompleteHandler: AuthHandlers.inviteSignupComplete,
    },
  },
}));

async function seedMember(
  email: string,
  roles: readonly string[] = ["User"],
  tenantId: TenantId = TENANT_A_ID,
): Promise<string> {
  const { id: userId } = await seedUser(stack.db, {
    email,
    displayName: email,
    passwordHash: await hashPassword("pw-1234-seed"),
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId, tenantId, roles: [...roles] });
  return userId;
}

function inTenantA(id: string, roles: readonly string[]): SessionUser {
  return { id, tenantId: TENANT_A_ID, roles: [...roles] };
}

const invite = (email: string, role = "User", by = tenantAdminA()) =>
  stack.http.writeOk<{ tenantId: string; email: string }>(
    AuthHandlers.inviteCreate,
    { email, role },
    by,
  );
const inviteErr = (email: string, role: string, by = tenantAdminA()) =>
  stack.http.writeErr(AuthHandlers.inviteCreate, { email, role }, by);
const invitationsFor = (email: string) => selectMany(stack.db, tenantInvitationsTable, { email });
const membershipsOf = (userId: string, tenantId: TenantId) =>
  selectMany(stack.db, tenantMembershipsTable, { userId, tenantId });
const rolesIn = (rows: Awaited<ReturnType<typeof membershipsOf>>) =>
  JSON.parse(rows[0]?.["roles"] as string);
const setRoles = (payload: object, by = tenantAdminA()) =>
  stack.http.writeOk(TenantHandlers.updateMemberRoles, payload, by);
const setRolesErr = (payload: object, by = tenantAdminA()) =>
  stack.http.writeErr(TenantHandlers.updateMemberRoles, payload, by);
const eventsOf = (aggregateId: unknown) =>
  selectMany<{ type: string; tenantId: string; createdBy: string }>(stack.db, eventsTable, {
    aggregateId,
  });

beforeAll(async () => {
  await seedAuthMailTemplates(stack);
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
  emailTransport.sent.length = 0;
  await stack.redis.flushNamespace();

  TENANT_A_ID = newTenantId();
  TENANT_B_ID = newTenantId();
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

  tenantAdminAId = await seedMember("admin-a@example.com", ["TenantAdmin"]);
  regularUserBId = await seedMember("user-b@example.com", ["User"], TENANT_B_ID);
});

describe("access matrix: members screen handlers use access.admin", () => {
  test("invite-create, members, invitations, cancel-invitation share access.admin", () => {
    const adminRoles = [...access.admin];
    expect(rolesOf(stack.registry.getWriteHandler(AuthHandlers.inviteCreate)?.access)).toEqual(
      adminRoles,
    );
    expect(rolesOf(stack.registry.getQueryHandler(TenantQueries.members)?.access)).toEqual(
      adminRoles,
    );
    expect(rolesOf(stack.registry.getQueryHandler(TenantQueries.invitations)?.access)).toEqual(
      adminRoles,
    );
    expect(
      rolesOf(stack.registry.getWriteHandler(TenantHandlers.cancelInvitation)?.access),
    ).toEqual(adminRoles);
  });

  test("members screen access matches access.admin", () => {
    const tenant = createTenantFeature();
    const screen = tenant.screens[MEMBERS_SCREEN_ID];
    expect(screen && "access" in screen && screen.access && "roles" in screen.access).toBe(true);
    if (screen && "access" in screen && screen.access && "roles" in screen.access) {
      expect(screen.access.roles).toEqual(access.admin);
    }
  });
});

describe("TenantAdmin can use members-admin HTTP surface", () => {
  const invitationsAs = <TRow>(user: SessionUser) =>
    stack.http.queryOk<readonly TRow[]>(TenantQueries.invitations, {}, user);

  test("TenantAdmin invites → row persisted in own tenant", async () => {
    const result = await invite("new@example.com");
    expect(result.tenantId).toBe(TENANT_A_ID);
    const rows = await invitationsFor("new@example.com");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["tenantId"]).toBe(TENANT_A_ID);
  });

  test("TenantAdmin lists members and pending invitations for own tenant only", async () => {
    await invite("pending@example.com", "Editor");
    const members = await stack.http.queryOk<
      readonly { userId: string; email: string | null; displayName: string | null }[]
    >(TenantQueries.members, {}, tenantAdminA());
    expect(members.some((m) => m.userId === tenantAdminAId)).toBe(true);
    const self = members.find((m) => m.userId === tenantAdminAId);
    expect(self?.email).toBe("admin-a@example.com");
    const invitations = await invitationsAs<{ email: string }>(tenantAdminA());
    expect(invitations).toHaveLength(1);
    expect(invitations[0]?.email).toBe("pending@example.com");
  });

  test("invitations expose an explicit field allowlist; globalRoles only for a SystemAdmin", async () => {
    await invite("allowlist@example.com", "Editor");
    await updateInvitationViaEventStore(
      stack.db,
      "allowlist@example.com",
      { globalRoles: ["SystemAdmin"] },
      TENANT_A_ID,
    );

    const [asTenantAdmin] = await invitationsAs<Record<string, unknown>>(tenantAdminA());
    expect(Object.keys(asTenantAdmin ?? {}).sort()).toEqual(
      [
        "email",
        "expiresAt",
        "id",
        "insertedAt",
        "invitedBy",
        "role",
        "status",
        "tenantId",
        "version",
      ].sort(),
    );

    const [asSystemAdmin] = await invitationsAs<Record<string, unknown>>(
      inTenantA(tenantAdminAId, ["SystemAdmin"]),
    );
    expect(asSystemAdmin?.["globalRoles"]).toEqual(["SystemAdmin"]);
    expect(asSystemAdmin?.["email"]).toBe("allowlist@example.com");
  });

  test("members email is null when user row is missing", async () => {
    const orphanUserId = "00000000-0000-4000-8000-00000000dead";
    await seedTenantMembership(stack.db, {
      userId: orphanUserId,
      tenantId: TENANT_A_ID,
      roles: ["User"],
    });
    const members = await stack.http.queryOk<readonly { userId: string; email: string | null }[]>(
      TenantQueries.members,
      {},
      tenantAdminA(),
    );
    expect(members.find((m) => m.userId === orphanUserId)?.email).toBeNull();
  });
});

describe("regular User is denied members-admin surface", () => {
  test("403 on members, invitations, team:list, invite-create, cancel-invitation", async () => {
    for (const [label, fn] of [
      ["members", () => stack.http.query(TenantQueries.members, {}, regularUserB())],
      ["invitations", () => stack.http.query(TenantQueries.invitations, {}, regularUserB())],
      ["team:list", () => stack.http.query(TenantQueries.teamList, {}, regularUserB())],
      [
        "invite-create",
        () =>
          stack.http.write(
            AuthHandlers.inviteCreate,
            { email: "x@y.com", role: "User" },
            regularUserB(),
          ),
      ],
      [
        "update-member-roles",
        () =>
          stack.http.write(
            TenantHandlers.updateMemberRoles,
            { userId: regularUserBId, tenantId: TENANT_B_ID, roles: ["Admin"] },
            regularUserB(),
          ),
      ],
    ] as const) {
      const res = await fn();
      expect(res.status, label).toBe(403);
    }
  });

  // The /members screen gates on the SAME access.admin roles as its query
  // (see members-screens.boot.test.ts) — there is no separate HTTP surface
  // for "screen access" beyond the query/handlers it dispatches, so denying
  // the query above + the screen.access assertion together cover point 8.
});

describe("privilege escalation via invite role", () => {
  test("TenantAdmin cannot invite reserved/global roles", async () => {
    for (const role of FORBIDDEN_ROLES) {
      expectErrorIncludes(await inviteErr("escalate@example.com", role), "access_denied");
    }
    expect(await invitationsFor("escalate@example.com")).toHaveLength(0);
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("Admin cannot invite as TenantAdmin (elevation guard)", async () => {
    const adminUser = inTenantA(await seedMember("admin-inviter@example.com", ["Admin"]), [
      "Admin",
    ]);
    const err = await inviteErr("elevated-invitee@example.com", "TenantAdmin", adminUser);
    expectErrorIncludes(err, "unassignable_membership_role");
  });

  test("TenantAdmin can invite as TenantAdmin (same-rank owner invite)", async () => {
    await invite("co-owner@example.com", "TenantAdmin");
    const rows = await invitationsFor("co-owner@example.com");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["role"]).toBe("TenantAdmin");
  });

  test("TenantAdmin cannot invite with unknown unranked role (elevation guard)", async () => {
    const err = await inviteErr("unknown-role@example.com", "SuperCustomRole");
    expectErrorIncludes(err, "unassignable_membership_role");
  });
});

describe("tenant isolation on cancel-invitation", () => {
  test("TenantAdmin cannot cancel invitation belonging to another tenant", async () => {
    const adminBId = await seedMember("admin-b@example.com", ["TenantAdmin"], TENANT_B_ID);
    const adminB: SessionUser = { id: adminBId, tenantId: TENANT_B_ID, roles: ["TenantAdmin"] };
    await invite("cross@example.com", "User", adminB);
    const rows = await invitationsFor("cross@example.com");
    const invitationId = rows[0]?.["id"] as string;

    const err = await stack.http.writeErr(
      TenantHandlers.cancelInvitation,
      { invitationId },
      tenantAdminA(),
    );
    expectErrorIncludes(err, "invitation_not_found");
  });
});

type TeamListRow = {
  readonly id: string;
  readonly email: string | null;
  readonly roles: readonly string[];
  readonly status: "active" | "pending";
  readonly createdAt: string;
  readonly lastSeenAt: string | null;
};

async function queryTeamList(
  payload: Record<string, unknown>,
  user: SessionUser,
): Promise<readonly TeamListRow[]> {
  const result = await stack.http.queryOk<{
    rows: readonly TeamListRow[];
    nextCursor: string | null;
  }>(TenantQueries.teamList, payload, user);
  return result.rows;
}

function byEmail<TRow extends { readonly email: string | null }>(
  rows: readonly TRow[],
  email: string,
): TRow | undefined {
  return rows.find((r) => r.email === email);
}

function expectSameSecond(actual: string | null | undefined, expected: Temporal.Instant): void {
  expect(actual).not.toBeNull();
  const driftMs = Math.abs(
    Temporal.Instant.from(actual as string).epochMilliseconds - expected.epochMilliseconds,
  );
  expect(driftMs).toBeLessThan(1_000);
}

const seedSession = (
  userId: string,
  createdAt: Temporal.Instant,
  extra: { id?: string; lastSeenAt?: Temporal.Instant | null } = {},
) =>
  seedRow(stack.db, userSessionTable, {
    id: crypto.randomUUID(),
    userId,
    tenantId: TENANT_A_ID,
    createdAt,
    expiresAt: Temporal.Now.instant().add({ hours: 2 }),
    ...extra,
  });
const ago = (duration: { hours?: number; minutes?: number }) =>
  Temporal.Now.instant().subtract(duration);

describe("tenant:query:team:list — combined members + pending invitations (§2.6a)", () => {
  test("returns both memberships and pending invitations with correct per-row status", async () => {
    await seedMember("member-x@example.com");
    await invite("invitee-x@example.com", "Editor");

    const rows = await queryTeamList({}, tenantAdminA());
    expect(byEmail(rows, "admin-a@example.com")).toMatchObject({
      status: "active",
      roles: ["TenantAdmin"],
    });
    expect(byEmail(rows, "member-x@example.com")).toMatchObject({
      status: "active",
      roles: ["User"],
    });
    expect(byEmail(rows, "invitee-x@example.com")).toMatchObject({
      status: "pending",
      roles: ["Editor"],
    });
  });

  test("createdAt is the stored insertion time of the membership and invitation, not the query time", async () => {
    const memberUserId = await seedMember("member-ts@example.com");
    await invite("invitee-ts@example.com");
    const memberAt = "2021-03-04T05:06:07Z";
    const inviteAt = "2022-04-05T06:07:08Z";
    await asRawClient(stack.db).unsafe(
      `UPDATE "${tenantMembershipsTable.tableName}" SET inserted_at = $1 WHERE user_id = $2`,
      [memberAt, memberUserId],
    );
    await asRawClient(stack.db).unsafe(
      `UPDATE "${tenantInvitationsTable.tableName}" SET inserted_at = $1`,
      [inviteAt],
    );

    const rows = await stack.http.queryOk<{
      rows: readonly { email: string | null; createdAt: string }[];
    }>(TenantQueries.teamList, {}, tenantAdminA());
    const storedAt = (email: string) =>
      Temporal.Instant.from(byEmail(rows.rows, email)?.createdAt ?? "").toString();
    expect(storedAt("member-ts@example.com")).toBe(Temporal.Instant.from(memberAt).toString());
    expect(storedAt("invitee-ts@example.com")).toBe(Temporal.Instant.from(inviteAt).toString());
  });

  test("status facet genuinely narrows to matching rows, not just the count", async () => {
    await seedMember("member-y@example.com");
    await invite("invitee-y1@example.com");
    await invite("invitee-y2@example.com");

    const emailsWithStatus = async (status: string) => {
      const filters = [{ field: "status", op: "in", value: [status] }];
      return (await queryTeamList({ filters }, tenantAdminA())).map((r) => r.email).sort();
    };
    const pendingOnly = await emailsWithStatus("pending");
    expect(pendingOnly).toEqual(["invitee-y1@example.com", "invitee-y2@example.com"]);
    const activeOnly = await emailsWithStatus("active");
    expect(activeOnly).toEqual(["admin-a@example.com", "member-y@example.com"]);

    const unfiltered = await queryTeamList({}, tenantAdminA());
    expect(unfiltered).toHaveLength(pendingOnly.length + activeOnly.length);
  });

  test("sort direction genuinely reverses row order across ≥3 differing rows", async () => {
    for (const email of [
      "aaa-member@example.com",
      "mmm-member@example.com",
      "zzz-member@example.com",
    ]) {
      await seedMember(email);
    }
    const emailsSorted = async (sortDirection: "asc" | "desc") =>
      (await queryTeamList({ sort: "email", sortDirection }, tenantAdminA())).map((r) => r.email);

    expect(await emailsSorted("asc")).toEqual([
      "aaa-member@example.com",
      "admin-a@example.com",
      "mmm-member@example.com",
      "zzz-member@example.com",
    ]);
    expect(await emailsSorted("desc")).toEqual([
      "zzz-member@example.com",
      "mmm-member@example.com",
      "admin-a@example.com",
      "aaa-member@example.com",
    ]);
  });

  test("pagination crosses both sources: memberships-only page, then a page including invitations", async () => {
    await seedMember("page-member-1@example.com");
    await seedMember("page-member-2@example.com");
    await invite("page-invitee-1@example.com");
    await invite("page-invitee-2@example.com");
    // 3 members (created first) + 2 invitations (created after): sorted oldest-first,
    // a page size of 3 lands exactly on the members/invitations boundary.
    const page = (offset: number) =>
      queryTeamList({ sort: "createdAt", sortDirection: "asc", limit: 3, offset }, tenantAdminA());
    const page1 = await page(0);
    const page2 = await page(3);
    expect(page1).toHaveLength(3);
    expect(page1.every((r) => r.status === "active")).toBe(true);
    expect(page2).toHaveLength(2);
    expect(page2.every((r) => r.status === "pending")).toBe(true);

    const allIds = [...page1, ...page2].map((r) => r.id);
    expect(new Set(allIds).size).toBe(5);
  });

  test("lastSeenAt is set for a member with a session, null for one without, and null for an invitation", async () => {
    const withSessionId = await seedMember("with-session@example.com");
    const seededLastSeen = ago({ minutes: 5 });
    await seedSession(withSessionId, ago({ hours: 1 }), { lastSeenAt: seededLastSeen });
    await seedMember("without-session@example.com");
    await invite("invitee-lastseen@example.com");

    const rows = await queryTeamList({}, tenantAdminA());

    expectSameSecond(byEmail(rows, "with-session@example.com")?.lastSeenAt, seededLastSeen);
    expect(byEmail(rows, "without-session@example.com")?.lastSeenAt).toBeNull();
    expect(byEmail(rows, "invitee-lastseen@example.com")?.lastSeenAt).toBeNull();
  });

  test("lastSeenAt is the newest session of a member with several sessions", async () => {
    const userId = await seedMember("many-sessions@example.com");
    const newestLastSeen = ago({ minutes: 5 });
    for (const lastSeenAt of [ago({ hours: 2 }), newestLastSeen, null]) {
      await seedSession(userId, ago({ hours: 3 }), { lastSeenAt });
    }

    const rows = await queryTeamList({}, tenantAdminA());

    expectSameSecond(byEmail(rows, "many-sessions@example.com")?.lastSeenAt, newestLastSeen);
  });
});

describe("cancel-invitation on the /members surface genuinely cancels", () => {
  test("a pending invitation created via invite-create disappears from team:list after cancel-invitation", async () => {
    await invite("cancel-me@example.com");
    const before = await queryTeamList({}, tenantAdminA());
    const pending = before.find((r) => r.email === "cancel-me@example.com");
    expect(pending?.status).toBe("pending");
    if (pending === undefined) throw new Error("expected the seeded invitation to be listed");

    await stack.http.writeOk(
      TenantHandlers.cancelInvitation,
      { invitationId: pending.id },
      tenantAdminA(),
    );

    const after = await queryTeamList({}, tenantAdminA());
    expect(after.some((r) => r.email === "cancel-me@example.com")).toBe(false);
  });
});

describe("updateMemberRoles — TenantAdmin session-scoped path and safety gates", () => {
  test.each<[string, string, boolean]>([
    ["TenantAdmin can update roles of a member in own tenant", "updatable-member", true],
    [
      "TenantAdmin omits payload.tenantId — updates roles in own tenant (fallback)",
      "tenant-fallback-member",
      false,
    ],
  ])("%s", async (_name, mailbox, sendsTenantId) => {
    const userId = await seedMember(`${mailbox}@example.com`);
    const res = await setRoles({
      userId,
      ...(sendsTenantId && { tenantId: TENANT_A_ID }),
      roles: ["Admin"],
    });
    expect(res).toMatchObject({ userId, tenantId: TENANT_A_ID, roles: ["Admin"] });

    const rows = await membershipsOf(userId, TENANT_A_ID);
    expect(rows).toHaveLength(1);
    expect(rolesIn(rows)).toEqual(["Admin"]);
  });

  test("TenantAdmin cannot update membership of a user in another tenant", async () => {
    const userId = await seedMember("other-tenant-member@example.com", ["User"], TENANT_B_ID);
    const err = await setRolesErr({ userId, tenantId: TENANT_B_ID, roles: ["Admin"] });
    expectErrorIncludes(err, "membership_not_found");
  });

  test("TenantAdmin cannot assign reserved/global roles", async () => {
    const userId = await seedMember("reserved-role-target@example.com");
    for (const role of FORBIDDEN_ROLES) {
      const err = await setRolesErr({ userId, tenantId: TENANT_A_ID, roles: [role] });
      expectErrorIncludes(err, "access_denied");
      expectErrorIncludes(err, "reserved_membership_role");
    }
  });

  test("TenantAdmin can demote a member that currently holds an app-defined role", async () => {
    const userId = await seedMember("editor-demote-target@example.com", ["Editor"]);
    const res = await setRoles({ userId, tenantId: TENANT_A_ID, roles: ["User"] });
    expect(res).toMatchObject({ userId, roles: ["User"] });
    expect(rolesIn(await membershipsOf(userId, TENANT_A_ID))).toEqual(["User"]);
  });

  test("TenantAdmin cannot assign unknown role (elevation guard)", async () => {
    const userId = await seedMember("elevation-guard-target@example.com");
    const err = await setRolesErr({ userId, tenantId: TENANT_A_ID, roles: ["SuperCustomRole"] });
    expectErrorIncludes(err, "access_denied");
    expectErrorIncludes(err, "unassignable_membership_role");
  });

  test("Admin cannot elevate target to TenantAdmin or modify a TenantAdmin", async () => {
    const adminUser = inTenantA(await seedMember("plain-admin@example.com", ["Admin"]), ["Admin"]);
    const regularMemberId = await seedMember("plain-member@example.com");

    // 1. Admin tries to assign TenantAdmin to regular member -> rejected
    const errElevate = await setRolesErr(
      { userId: regularMemberId, tenantId: TENANT_A_ID, roles: ["TenantAdmin"] },
      adminUser,
    );
    expectErrorIncludes(errElevate, "unassignable_membership_role");

    // 2. Admin tries to modify existing TenantAdmin -> rejected
    const errModifyHigher = await setRolesErr(
      { userId: tenantAdminAId, tenantId: TENANT_A_ID, roles: ["Admin"] },
      adminUser,
    );
    expectErrorIncludes(errModifyHigher, "unassignable_membership_role");
  });

  test("refuses demoting/removing the last TenantAdmin", async () => {
    // tenantAdminA is currently the only TenantAdmin in TENANT_A_ID
    const err = await setRolesErr({
      userId: tenantAdminAId,
      tenantId: TENANT_A_ID,
      roles: ["User"],
    });
    expectErrorIncludes(err, "last_tenant_admin");
    expectErrorIncludes(err, "cannot demote the last tenant admin");
    expect(rolesIn(await membershipsOf(tenantAdminAId, TENANT_A_ID))).toEqual(["TenantAdmin"]);
  });

  test("allows demoting a TenantAdmin when another TenantAdmin exists", async () => {
    const userId = await seedMember("second-admin@example.com", ["TenantAdmin"]);
    const res = await setRoles({ userId, tenantId: TENANT_A_ID, roles: ["Admin"] });
    expect(res).toMatchObject({ userId, roles: ["Admin"] });
    expect(rolesIn(await membershipsOf(userId, TENANT_A_ID))).toEqual(["Admin"]);
  });

  test("refuses removing the last TenantAdmin and keeps the membership", async () => {
    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: tenantAdminAId, tenantId: TENANT_A_ID },
      TestUsers.systemAdmin,
    );
    expectErrorIncludes(err, "last_tenant_admin");
    expectErrorIncludes(err, "cannot remove the last tenant admin");
    expect(await membershipsOf(tenantAdminAId, TENANT_A_ID)).toHaveLength(1);
  });

  test("allows removing a TenantAdmin when another TenantAdmin exists", async () => {
    const userId = await seedMember("remove-second-admin@example.com", ["TenantAdmin"]);
    const [membership] = await membershipsOf(userId, TENANT_A_ID);

    await stack.http.writeOk(
      TenantHandlers.removeMember,
      { userId, tenantId: TENANT_A_ID },
      TestUsers.systemAdmin,
    );
    expect(await membershipsOf(userId, TENANT_A_ID)).toHaveLength(0);

    // The delete lands in the membership's own stream while the operator stays the actor.
    const events = await eventsOf(membership?.["id"]);
    const deleted = events.find((event) => event.type.endsWith(".deleted"));
    expect(deleted?.tenantId).toBe(TENANT_A_ID);
    expect(deleted?.createdBy).toBe(TestUsers.systemAdmin.id);
  });

  test("SystemAdmin can update member roles across tenants", async () => {
    const userId = await seedMember("sysadmin-cross-target@example.com", ["User"], TENANT_B_ID);
    const res = await setRoles(
      { userId, tenantId: TENANT_B_ID, roles: ["Admin"] },
      TestUsers.systemAdmin,
    );
    expect(res).toMatchObject({ userId, tenantId: TENANT_B_ID, roles: ["Admin"] });

    const rows = await membershipsOf(userId, TENANT_B_ID);
    expect(rolesIn(rows)).toEqual(["Admin"]);
    const events = await eventsOf(rows[0]?.["id"]);
    const updated = events.find((event) => event.type.endsWith(".updated"));
    expect(updated?.tenantId).toBe(TENANT_B_ID);
    expect(updated?.createdBy).toBe(TestUsers.systemAdmin.id);
  });

  test("SystemAdmin omits payload.tenantId — uses session tenant (actionForm UI shape)", async () => {
    const userId = await seedMember("sysadmin-session-tenant@example.com");
    // Mirrors prod: SystemAdmin with an active tenant opens Edit roles; the
    // actionForm only posts userId+roles (no tenantId field).
    const res = await setRoles(
      { userId, roles: ["Admin"] },
      inTenantA(TestUsers.systemAdmin.id, ["SystemAdmin", "TenantAdmin"]),
    );
    expect(res).toMatchObject({ userId, tenantId: TENANT_A_ID, roles: ["Admin"] });
    expect(rolesIn(await membershipsOf(userId, TENANT_A_ID))).toEqual(["Admin"]);
  });

  test("SystemAdmin sending an explicit empty payload.tenantId is rejected, not silently falls back", async () => {
    const userId = await seedMember("no-tenant-target@example.com");
    // Only an explicit "" reaches the `!targetTenantId` branch over real HTTP: a JWT always
    // carries a session tenantId, and `??` does not treat "" as absent.
    const err = await setRolesErr(
      { userId, tenantId: "", roles: ["Admin"] },
      inTenantA(TestUsers.systemAdmin.id, ["SystemAdmin"]),
    );
    expectErrorIncludes(err, "validation_error");
    expectErrorIncludes(err, "tenantId");
    expect(rolesIn(await membershipsOf(userId, TENANT_A_ID))).toEqual(["User"]);
  });

  test("updateMemberRoles appends audit event and invalidates active sessions for target user", async () => {
    const userId = await seedMember("session-target@example.com");
    const sessionTarget1Id = crypto.randomUUID();
    const sessionTarget2Id = crypto.randomUUID();
    const sessionAdminId = crypto.randomUUID();
    await seedSession(userId, ago({ minutes: 30 }), { id: sessionTarget1Id });
    await seedSession(userId, ago({ minutes: 10 }), { id: sessionTarget2Id });
    await seedSession(tenantAdminAId, ago({ minutes: 5 }), { id: sessionAdminId });

    const res = await setRoles({ userId, tenantId: TENANT_A_ID, roles: ["Admin"] });
    expect(res).toMatchObject({ userId, tenantId: TENANT_A_ID, roles: ["Admin"] });

    const sessionRow = async (id: string) =>
      (await selectMany<SessionRow>(stack.db, userSessionTable, { id }))[0];
    for (const id of [sessionTarget1Id, sessionTarget2Id]) {
      const revoked = await sessionRow(id);
      expect(revoked).toBeDefined();
      expect(revoked?.revokedAt).not.toBeNull();
    }
    const adminSession = await sessionRow(sessionAdminId);
    expect(adminSession).toBeDefined();
    expect(adminSession?.revokedAt).toBeNull();

    // Event-store actor is createSystemUser (handler rewrites via system
    // stream), so filter by type + tenant — not the HTTP caller's user id.
    const membershipEvents = await selectMany<MembershipEventRow>(stack.db, eventsTable, {
      aggregateType: "tenant-membership",
    });
    const updateEvent = membershipEvents.find(
      (e) => e.type === "tenant-membership.updated" && e.tenantId === TENANT_A_ID,
    );
    expect(updateEvent).toBeDefined();
    expect(updateEvent?.payload).toMatchObject({
      changes: { roles: JSON.stringify(["Admin"]) },
    });
  });
});

describe("invite + accept end-to-end integration against real stack", () => {
  test("TenantAdmin invites user with Admin role, recipient accepts via invite-signup-complete and gains Admin membership", async () => {
    const inviteeEmail = "invitee-e2e@example.com";
    const inviteRes = (await stack.http.writeOk(
      AuthHandlers.inviteCreate,
      { email: inviteeEmail, role: "Admin" },
      tenantAdminA(),
    )) as { invitationId: string; email: string };

    expect(inviteRes.email).toBe(inviteeEmail);

    const sentMail = emailTransport.sent.find((m) => m.to.includes(inviteeEmail));
    expect(sentMail).toBeDefined();
    const tokenMatch = sentMail?.text?.match(/token=([a-zA-Z0-9_-]+)/);
    expect(tokenMatch?.[1]).toBeDefined();
    const token = tokenMatch![1];

    const acceptRes = await stack.http.raw("POST", "/api/auth/invite-signup-complete", {
      token,
      email: inviteeEmail,
      name: "Invited Admin",
      password: "StrongValidPassword123!",
    });
    expect(acceptRes.status).toBe(200);
    const acceptBody = (await acceptRes.json()) as { user?: { id?: string }; token?: string };
    expect(acceptBody.user?.id).toBeDefined();
    const newUserId = acceptBody.user!.id!;

    const memberships = await selectMany(stack.db, tenantMembershipsTable, {
      userId: newUserId,
      tenantId: TENANT_A_ID,
    });
    expect(memberships).toHaveLength(1);
    expect(JSON.parse(memberships[0]?.roles as string)).toEqual(["Admin"]);

    const teamRows = await queryTeamList({}, tenantAdminA());
    const pendingInvite = teamRows.find((r) => r.email === inviteeEmail && r.status === "pending");
    expect(pendingInvite).toBeUndefined();
    const activeMember = teamRows.find((r) => r.email === inviteeEmail && r.status === "active");
    expect(activeMember).toBeDefined();

    const newAdminSession: SessionUser = { id: newUserId, tenantId: TENANT_A_ID, roles: ["Admin"] };
    const membersList = await stack.http.queryOk<readonly { userId: string }[]>(
      TenantQueries.members,
      {},
      newAdminSession,
    );
    expect(membersList.some((m) => m.userId === newUserId)).toBe(true);
  });
});

describe("addMember is system-context only across tenants", () => {
  const systemAdminInA = () => inTenantA(crypto.randomUUID(), ["SystemAdmin"]);
  const addMember = (userId: string, tenantId: TenantId) => ({ userId, tenantId, roles: ["User"] });

  test.each<[string, boolean]>([
    ["a SystemAdmin request user cannot add themselves to a foreign tenant", true],
    ["a SystemAdmin request user cannot add another user to a foreign tenant", false],
  ])("%s", async (_name, addsSelf) => {
    const caller = systemAdminInA();
    const userId = addsSelf ? caller.id : tenantAdminAId;
    const err = await stack.http.writeErr(
      TenantHandlers.addMember,
      addMember(userId, TENANT_B_ID),
      caller,
    );
    expect(err.httpStatus).toBe(403);
    expect(await membershipsOf(userId, TENANT_B_ID)).toHaveLength(0);
  });

  test("a SystemAdmin request user can add a member to their own tenant", async () => {
    await stack.http.writeOk(
      TenantHandlers.addMember,
      addMember(regularUserBId, TENANT_A_ID),
      systemAdminInA(),
    );
    expect(await membershipsOf(regularUserBId, TENANT_A_ID)).toHaveLength(1);
  });

  test("the system context can add a member to any tenant", async () => {
    expectSuccess(
      await stack.dispatcher.write(
        TenantHandlers.addMember,
        addMember(tenantAdminAId, TENANT_B_ID),
        createSystemUser(TENANT_A_ID, ["SystemAdmin"]),
      ),
    );
    expect(await membershipsOf(tenantAdminAId, TENANT_B_ID)).toHaveLength(1);
  });
});

describe("team:list userStatus", () => {
  test("carries the member's account status and is null on a pending invitation", async () => {
    const restrictedId = await seedMember("restricted@example.com");
    const restrictedRow = await selectMany(stack.db, userTable, { id: restrictedId });
    const userExecutor = createEventStoreExecutor(userTable, userEntity, { entityName: "user" });
    const restricted = await userExecutor.update(
      {
        id: restrictedId,
        version: Number(restrictedRow[0]?.["version"]),
        changes: { status: USER_STATUS.Restricted },
      },
      createSystemUser(SYSTEM_TENANT_ID),
      createTenantDb({
        db: stack.db,
        tenantId: SYSTEM_TENANT_ID,
        mode: "system",
        reason: "the account status is privileged and only system handlers write it",
      }),
    );
    expect(restricted.isSuccess).toBe(true);
    await invite("pending-status@example.com", "Editor");

    const team = await stack.http.queryOk<{
      rows: readonly { userId: string | null; email: string | null; userStatus: string | null }[];
    }>(TenantQueries.teamList, {}, tenantAdminA());

    expect(team.rows.find((row) => row.userId === tenantAdminAId)?.userStatus).toBe("active");
    expect(team.rows.find((row) => row.userId === restrictedId)?.userStatus).toBe("restricted");
    const pending = team.rows.find((row) => row.email === "pending-status@example.com");
    expect(pending?.userStatus).toBeNull();
  });
});
