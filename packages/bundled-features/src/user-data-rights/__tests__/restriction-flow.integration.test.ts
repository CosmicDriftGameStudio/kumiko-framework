// GDPR Art. 18 account freeze: end-to-end test across three
// features (sessions + auth-email-password + user-data-rights):
//
//   - restrict-account changes the status and revokes all sessions across features
//   - lift-restriction changes it back
//   - The login path blocks Restricted with its own error code and collapses
//     DeletionRequested/Deleted to invalid_credentials (anti-enumeration)
//   - Existing JWTs for a restricted user are rejected by sessionChecker
//     because session revocation takes effect
//   - State-transition matrix: Active↔Restricted; other transitions fail
//     with clear error codes

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createLateBoundHolder,
  createTestEnvelopeCipher,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthErrors, AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { SessionHandlers } from "../../sessions/constants.ts";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import {
  SESSION_REVOKED_EVENT_QN,
  sessionRevokedSchema,
} from "../../sessions/session-revoked-event.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../../sessions/testing.ts";
import { hashPassword } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { UserHandlers } from "../../user/web/constants.ts";

const RESTRICT = "user-data-rights:write:restrict-account";
const LIFT = "user-data-rights:write:lift-restriction";

const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
const encryptionKey = randomBytes(32).toString("base64");
const TENANT: TenantId = testTenantId(1);

const ALICE_EMAIL = "alice.restrict@example.com";
const ALICE_PW = "alice-pw-long-enough";

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher(encryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });
  const bound = sessionCallbacksFromLateBound(callbacks);

  return {
    features: [
      ...identityFeatures(),
      ...userDataRightsFeatures(),
      createAuthEmailPasswordFeature(),
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      ...bound.asAuthConfig(),
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
  };
});

beforeAll(() => {
  callbacks.set(createSessionCallbacks({ db: stack.db }));
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userSessionTable,
    userTable,
    tenantMembershipsTable,
    tenantComplianceProfileTable,
    eventsTable,
  ]);
});

async function seedAliceWithMembership(
  status: string = USER_STATUS.Active,
  membershipRoles: string[] = ["Member"],
): Promise<{ userId: string }> {
  const hash = await hashPassword(ALICE_PW);
  const actor = await mintActor(TestUsers.systemAdmin);
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email: ALICE_EMAIL, passwordHash: hash, displayName: "Alice" },
    actor,
  );
  if (status !== USER_STATUS.Active) {
    await updateUserViaEventStore(stack.db, created.id, { status });
  }
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT,
    roles: membershipRoles,
  });
  return { userId: created.id };
}

async function login(email: string, password: string): Promise<{ status: number; body: unknown }> {
  const res = await stack.http.raw("POST", "/api/auth/login", { email, password });
  return { status: res.status, body: await res.json() };
}

type Actor = { id: string; tenantId: TenantId; roles: readonly string[] };

// Any actor hitting a write handler needs a live sid once sessionChecker is wired.
function mintActor(user: Actor) {
  return withMintedSession((u, meta) => callbacks.get().sessionCreator(u, meta), user);
}

function reasonOf(err: { details?: unknown }): string | undefined {
  return (err.details as { reason?: string } | undefined)?.reason;
}

const OTHER_TENANT: TenantId = testTenantId(2);

async function statusOf(userId: string): Promise<string | undefined> {
  const rows = await selectMany(stack.db, userTable, { id: userId });
  return rows[0]?.status;
}

const sessionsOf = (userId: string) =>
  selectMany<{ id: string; revokedAt: unknown }>(stack.db, userSessionTable, { userId });

const randomActor = (tenantId: TenantId, role: string): Actor => ({
  id: crypto.randomUUID(),
  tenantId,
  roles: [role],
});
const outsiderMember = randomActor(TENANT, "Member");
const systemAdminHere = randomActor(TENANT, "SystemAdmin");
const systemAdminElsewhere = randomActor(OTHER_TENANT, "SystemAdmin");
const revokeOperator: Actor = {
  id: "00000000-0000-4000-8000-000000000000",
  tenantId: TENANT,
  roles: ["SystemAdmin"],
};

type Arrange = (userId: string) => Promise<unknown>;
const asSeeded: Arrange = async () => {};
const alsoMemberElsewhere: Arrange = (userId) =>
  seedTenantMembership(stack.db, { userId, tenantId: OTHER_TENANT, roles: ["Member"] });
const globalSystemAdmin: Arrange = (userId) =>
  updateUserViaEventStore(stack.db, userId, { roles: ["SystemAdmin"] });

type DeniedCase = [string, Actor, string[], Arrange, string];
const otherTenantDenied: DeniedCase = [
  "Admin from another tenant",
  TestUsers.otherTenant,
  ["Member"],
  asSeeded,
  "target_user_not_in_admin_tenant",
];
const severalTenantsDenied: DeniedCase = [
  "TenantAdmin on a user who is also a member of another tenant",
  TestUsers.admin,
  ["Member"],
  alsoMemberElsewhere,
  "target_user_in_other_tenants",
];
const tenantRoleOutranksDenied: DeniedCase = [
  "TenantAdmin on a user who outranks them",
  TestUsers.admin,
  ["TenantAdmin"],
  asSeeded,
  "target_user_outranks_actor",
];

// The user lookup is not tenant-filtered (status is global), so these guards are the only fence.
describe("S2.U6 :: restrict/lift refused with 403, status unchanged", () => {
  test.each<[string, string, ...DeniedCase]>([
    [
      RESTRICT,
      USER_STATUS.Active,
      "non-admin targets another user's account",
      outsiderMember,
      ["Member"],
      asSeeded,
      "admin_required_for_other_user",
    ],
    [RESTRICT, USER_STATUS.Active, ...otherTenantDenied],
    [RESTRICT, USER_STATUS.Active, ...severalTenantsDenied],
    [RESTRICT, USER_STATUS.Active, ...tenantRoleOutranksDenied],
    [
      RESTRICT,
      USER_STATUS.Active,
      "TenantAdmin on a user with a global SystemAdmin role",
      TestUsers.admin,
      ["Member"],
      globalSystemAdmin,
      "target_user_outranks_actor",
    ],
    [LIFT, USER_STATUS.Restricted, ...otherTenantDenied],
    [LIFT, USER_STATUS.Restricted, ...severalTenantsDenied],
    [LIFT, USER_STATUS.Restricted, ...tenantRoleOutranksDenied],
  ])("%s [%s] %s", async (handler, status, _case, actor, roles, arrange, reason) => {
    const { userId } = await seedAliceWithMembership(status, roles);
    await arrange(userId);

    const err = await stack.http.writeErr(handler, { userId }, await mintActor(actor));

    expect(err.httpStatus).toBe(403);
    expect(reasonOf(err)).toBe(reason);
    expect(await statusOf(userId)).toBe(status);
  });
});

describe("S2.U6 :: restrict/lift allowed operators", () => {
  test.each<[string, string, Actor, Arrange]>([
    ["TenantAdmin, user of own tenant only", RESTRICT, TestUsers.admin, asSeeded],
    ["SystemAdmin, user in several tenants", RESTRICT, systemAdminHere, alsoMemberElsewhere],
    ["SystemAdmin across tenants", RESTRICT, systemAdminElsewhere, asSeeded],
    ["Restricted → Active by TenantAdmin", LIFT, TestUsers.admin, asSeeded],
    ["SystemAdmin, user in several tenants", LIFT, systemAdminHere, alsoMemberElsewhere],
    ["SystemAdmin across tenants", LIFT, systemAdminElsewhere, asSeeded],
  ])("%s: %s succeeds", async (_case, handler, actor, arrange) => {
    const before = handler === LIFT ? USER_STATUS.Restricted : USER_STATUS.Active;
    const after = handler === LIFT ? USER_STATUS.Active : USER_STATUS.Restricted;
    const { userId } = await seedAliceWithMembership(before);
    await arrange(userId);

    const result = await stack.http.writeOk<{ status: string }>(
      handler,
      { userId },
      await mintActor(actor),
    );

    expect(result.status).toBe(after);
    expect(await statusOf(userId)).toBe(after);
  });
});

describe("S2.U6 :: restrict-account state-transitions", () => {
  test("Active → Restricted: status flippt + alle Sessions revoked", async () => {
    const { userId } = await seedAliceWithMembership();
    const loginRes = await login(ALICE_EMAIL, ALICE_PW);
    expect(loginRes.status).toBe(200);
    const sessionsBefore = await sessionsOf(userId);
    expect(sessionsBefore.length).toBeGreaterThanOrEqual(1);
    expect(sessionsBefore.every((s) => s.revokedAt === null)).toBe(true);

    const result = await stack.http.writeOk<{ userId: string; status: string }>(
      RESTRICT,
      {},
      await mintActor({ id: userId, tenantId: TENANT, roles: ["Member"] }),
    );

    expect(result.status).toBe(USER_STATUS.Restricted);
    expect(result.userId).toBe(userId);
    expect(await statusOf(userId)).toBe(USER_STATUS.Restricted);
    expect((await sessionsOf(userId)).every((s) => s.revokedAt !== null)).toBe(true);
  });

  test("Restricted → Restricted (Idempotenz-Guard): 422 already_restricted", async () => {
    const { userId } = await seedAliceWithMembership(USER_STATUS.Restricted);
    // Alice's own session is blocked while Restricted, so an admin targets her account.
    const admin = await mintActor(TestUsers.admin);

    const err = await stack.http.writeErr(RESTRICT, { userId }, admin);

    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err)).toBe("already_restricted");
  });

  test("DeletionRequested → restrict-account: 422 user_not_in_active_state", async () => {
    const { userId } = await seedAliceWithMembership(USER_STATUS.DeletionRequested);
    const aliceUser = await mintActor({ id: userId, tenantId: TENANT, roles: ["Member"] });

    const err = await stack.http.writeErr(RESTRICT, {}, aliceUser);

    expect(reasonOf(err)).toBe("user_not_in_active_state");
  });

  test("SystemAdmin can restrict across tenants (platform-wide operator) + revoked sessions", async () => {
    const { userId } = await seedAliceWithMembership();
    const loginRes = await login(ALICE_EMAIL, ALICE_PW);
    expect(loginRes.status).toBe(200);

    const result = await stack.http.writeOk<{ userId: string; status: string }>(
      RESTRICT,
      { userId },
      await mintActor(systemAdminElsewhere),
    );

    expect(result.status).toBe(USER_STATUS.Restricted);
    const sessionsAfter = await sessionsOf(userId);
    expect(sessionsAfter.length).toBeGreaterThanOrEqual(1);
    expect(sessionsAfter.every((s) => s.revokedAt !== null)).toBe(true);
  });
});

describe("S2.U6 :: lift-restriction state-transitions", () => {
  test.each<[string]>([[USER_STATUS.Active], [USER_STATUS.DeletionRequested]])(
    "%s → lift-restriction: not_restricted",
    async (status) => {
      const { userId } = await seedAliceWithMembership(status);
      const admin = await mintActor(TestUsers.admin);

      const err = await stack.http.writeErr(LIFT, { userId }, admin);

      expect(reasonOf(err)).toBe("not_restricted");
    },
  );
});

describe("Login block for Restricted/DeletionRequested/Deleted", () => {
  test("Active user login: 200 (regression check)", async () => {
    await seedAliceWithMembership(USER_STATUS.Active);
    const res = await login(ALICE_EMAIL, ALICE_PW);
    expect(res.status).toBe(200);
  });

  // The status is checked only after password-verify: a wrong password must never reveal
  // account_restricted, and deletion states collapse to invalid_credentials (anti-enumeration).
  test.each<[string, string, string, string]>([
    ["Restricted (own code)", USER_STATUS.Restricted, ALICE_PW, AuthErrors.accountRestricted],
    ["DeletionRequested", USER_STATUS.DeletionRequested, ALICE_PW, AuthErrors.invalidCredentials],
    ["Deleted", USER_STATUS.Deleted, ALICE_PW, AuthErrors.invalidCredentials],
    [
      "Restricted with wrong password",
      USER_STATUS.Restricted,
      "wrong-password-here",
      AuthErrors.invalidCredentials,
    ],
  ])("%s login: 422", async (_case, status, password, reason) => {
    await seedAliceWithMembership(status);

    const res = await login(ALICE_EMAIL, password);

    expect(res.status).toBe(422);
    const body = res.body as { error?: { details?: { reason?: string } } };
    expect(body.error?.details?.reason).toBe(reason);
  });
});

describe("S2.U6 :: Cross-Feature sessions.revokeAllForUser direct", () => {
  test("Privileged revoke-all-for-user with no live sessions emits no event", async () => {
    const { userId } = await seedAliceWithMembership();
    const systemUser = await mintActor(revokeOperator);

    const result = await stack.http.writeOk<{ count: number; userId: string }>(
      SessionHandlers.revokeAllForUser,
      { userId },
      systemUser,
    );
    expect(result.count).toBe(0);
    expect(result.userId).toBe(userId);

    const events = await selectMany(stack.db, eventsTable, { type: SESSION_REVOKED_EVENT_QN });
    expect(events).toHaveLength(0);
  });

  test("Privileged-Caller revoked alle live sessions eines Users", async () => {
    const { userId } = await seedAliceWithMembership();
    const a = await login(ALICE_EMAIL, ALICE_PW);
    const b = await login(ALICE_EMAIL, ALICE_PW);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const liveBefore = await sessionsOf(userId);
    expect(liveBefore.length).toBe(2);

    const systemUser = await mintActor(revokeOperator);
    const result = await stack.http.writeOk<{ count: number; userId: string }>(
      SessionHandlers.revokeAllForUser,
      { userId },
      systemUser,
    );
    expect(result.count).toBe(2);
    expect(result.userId).toBe(userId);

    const revoked = await sessionsOf(userId);
    expect(revoked.every((s) => s.revokedAt !== null)).toBe(true);

    // Cross-tenant privileged revoke uses the low-level append(),
    // not ctx.events.unsafeAppend (see revoke-all-for-user.write.ts for why:
    // the SystemAdmin caller's own tenantId has no relationship to the
    // target user's session tenant). One event, both sids listed.
    const events = await selectMany(stack.db, eventsTable, { type: SESSION_REVOKED_EVENT_QN });
    expect(events).toHaveLength(1);
    const payload = sessionRevokedSchema.parse(events[0]?.["payload"]);
    expect(payload.userId).toBe(userId);
    expect(new Set(payload.sessionIds)).toEqual(new Set(liveBefore.map((s) => s.id)));
  });
});
