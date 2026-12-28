// Accepting an invitation: signed in, with a login, or by registering. Each way refuses the same.

import { describe, expect, test } from "bun:test";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import {
  type Account,
  type AccountOptions,
  PASSWORD,
  storedAccount,
} from "../../__tests__/account-stage.ts";
import {
  confirmationOf,
  MFA_OPTIONS,
  secretOf,
  type TotpStart,
} from "../../auth-mfa/__tests__/mfa-stage.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { mfaStatusCheckerFromFeature } from "../../auth-mfa/feature-exports.ts";
import { currentTotpCode } from "../../auth-mfa/totp.ts";
import { AuthMfaHandlers } from "../../auth-mfa/web/constants.ts";
import { hashPassword } from "../../shared/index.ts";
import { TenantErrors, TenantHandlers } from "../../tenant/index.ts";
import { INVITATION_STATUS, tenantInvitationsTable } from "../../tenant/invitation-table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { USER_STATUS } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { softDeleteUserViaEventStore, updateUserViaEventStore } from "../../user/testing.ts";
import { storeInviteToken } from "../invite-token-store.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import { answerOf, answersInTurn, authStackForSuite, INVITE, unusedEmail } from "./auth-stage.ts";

const NEW_PASSWORD = "carol-new-pw-1234";
const INVALID_TOKEN = `422 ${AuthErrors.invalidInviteToken}`;
const INVALID_CREDENTIALS = `422 ${AuthErrors.invalidCredentials}`;
const SUPERSEDED = `409 ${TenantErrors.invitationSuperseded}`;

// The claim echoes the tenant of the new session: the hook has to see the invited one.
const claimsProbe = defineFeature("claims-probe", (r) => {
  r.authClaims(async (user) => ({ tenant: user.tenantId }));
});
const mfaFeature = createAuthMfaFeature(MFA_OPTIONS);

const { stack, post, login, inviteToken, acceptInvitation, accountInNewTenant } = authStackForSuite(
  {
    mails: true,
    features: [claimsProbe, mfaFeature],
    auth: { invite: INVITE, mfaStatusChecker: mfaStatusCheckerFromFeature(mfaFeature) },
    authConfig: {
      mfaVerifyHandler: AuthMfaHandlers.verify,
      switchTenantMfaGateHandler: AuthHandlers.switchTenantMfaGate,
    },
  },
);

/** An admin, and a member of another tenant who is going to be invited. */
const adminAndInvitee = async (options?: AccountOptions) => ({
  admin: await accountInNewTenant({ roles: ["Admin"] }),
  invitee: await accountInNewTenant(options),
});

const acceptAs = (user: SessionUser, token: string) =>
  stack.http.writeOk(AuthHandlers.inviteAccept, { token }, user);
const acceptWithLogin = ({ email }: Pick<Account, "email">, token: string, password = PASSWORD) =>
  post("invite-accept-with-login", { token, email, password });
const register = (token: string, password = NEW_PASSWORD) =>
  post("invite-signup-complete", { token, password });

const usersWith = (email: string) => selectMany(stack.db, userTable, { email });
const membershipsOf = ({ id: userId }: Account) =>
  selectMany(stack.db, tenantMembershipsTable, { userId });
async function membershipIn({ tenantId }: SessionUser, { id: userId }: Account) {
  const [row] = await selectMany(stack.db, tenantMembershipsTable, { userId, tenantId });
  if (!row) throw new Error(`no membership of ${userId} in ${tenantId}`);
  return row;
}
const rolesIn = async (admin: SessionUser, member: Account) =>
  [...parseRoles((await membershipIn(admin, member))["roles"])].sort();

const addTo = ({ tenantId }: SessionUser, { id: userId }: Account, roles: string[]) =>
  seedTenantMembership(stack.db, { userId, tenantId, roles, by: createSystemUser(tenantId) });
const changeRoles = (admin: SessionUser, { id: userId }: Account, roles: string[]) =>
  stack.http.writeOk(TenantHandlers.updateMemberRoles, { userId, roles }, admin);

/** An Editor is invited as Admin, then an admin makes them a User. */
async function supersededInvitation() {
  const { admin, invitee } = await adminAndInvitee();
  await addTo(admin, invitee, ["Editor"]);
  const token = await inviteToken(admin, invitee.email, "Admin");
  await changeRoles(admin, invitee, ["User"]);
  return { admin, invitee, token };
}

async function sessionOf(response: Response) {
  const { token } = await response.json();
  if (typeof token !== "string") throw new Error(`answered ${response.status} without a token`);
  return stack.jwt.verify(token);
}

// A bare 400 would also stand for a bad token or address.
async function expectCommonPasswordRefused(response: Response) {
  expect(response.status).toBe(400);
  expect((await response.json()).error.details.fields).toContainEqual(
    expect.objectContaining({ path: "password", code: "custom" }),
  );
}

describe("a signed-in user accepting an invitation", () => {
  test("becomes a member of the inviting tenant besides their own", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Admin");

    expect(await acceptAs(invitee, token)).toMatchObject({
      tenantId: admin.tenantId,
      role: "Admin",
      alreadyMember: false,
    });
    const tenantIds = (await membershipsOf(invitee)).map((row) => row["tenantId"]);
    expect(tenantIds.sort()).toEqual([admin.tenantId, invitee.tenantId].sort());
    const { email } = invitee;
    expect(await selectMany(stack.db, tenantInvitationsTable, { email })).toEqual([
      expect.objectContaining({ status: "accepted" }),
    ]);
  });

  test("cannot use the link a second time, which changes no membership", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Admin");
    await acceptAs(invitee, token);
    const before = await membershipsOf(invitee);

    expect(await answerOf(await acceptInvitation(invitee, token))).toBe(INVALID_TOKEN);
    expect(await membershipsOf(invitee)).toEqual(before);
  });

  test("cannot use a link that was sent to somebody else", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, unusedEmail(), "Admin");
    const answer = await answerOf(await acceptInvitation(invitee, token));
    expect(answer).toBe(`422 ${AuthErrors.inviteEmailMismatch}`);
  });

  test("keeps the role they already have there", async () => {
    const { admin, invitee } = await adminAndInvitee();
    await addTo(admin, invitee, ["User"]);
    const token = await inviteToken(admin, invitee.email, "Admin");
    expect(await acceptAs(invitee, token)).toMatchObject({ alreadyMember: true });
    expect(await rolesIn(admin, invitee)).toEqual(["Admin", "User"]);
  });

  test("gets the role as a bare member who is signed in there", async () => {
    const { admin, invitee } = await adminAndInvitee();
    await addTo(admin, invitee, []);
    const token = await inviteToken(admin, invitee.email, "Editor");
    const signedInThere = { id: invitee.id, tenantId: admin.tenantId, roles: [] };
    expect(await acceptAs(signedInThere, token)).toMatchObject({ alreadyMember: true });
    expect(await rolesIn(admin, invitee)).toEqual(["Editor"]);
  });

  test("leaves the membership untouched if they already hold the role", async () => {
    const { admin, invitee } = await adminAndInvitee();
    await addTo(admin, invitee, ["Admin"]);
    const { version } = await membershipIn(admin, invitee);
    await acceptAs(invitee, await inviteToken(admin, invitee.email, "Admin"));
    expect(await rolesIn(admin, invitee)).toEqual(["Admin"]);
    expect((await membershipIn(admin, invitee))["version"]).toBe(version);
  });
});

describe("roles changed after the invitation was sent", () => {
  test("refuse a signed-in accept each time, the link is not used up", async () => {
    const { admin, invitee, token } = await supersededInvitation();
    const answers = await answersInTurn(2, () => acceptInvitation(invitee, token));
    expect(answers).toEqual([SUPERSEDED, SUPERSEDED]);
    expect(await rolesIn(admin, invitee)).toEqual(["User"]);
  });

  test("refuse an accept with login each time, the link is not used up", async () => {
    const { admin, invitee, token } = await supersededInvitation();
    const answers = await answersInTurn(2, () => acceptWithLogin(invitee, token));
    expect(answers).toEqual([SUPERSEDED, SUPERSEDED]);
    expect(await rolesIn(admin, invitee)).toEqual(["User"]);
  });

  test("count by the version of the membership, not by timestamps", async () => {
    const { admin, invitee, token } = await supersededInvitation();
    // Invitation stamped after the role change: a timestamp comparison would call it current.
    await asRawClient(stack.db).unsafe(
      `UPDATE "${tenantInvitationsTable.tableName}"
       SET modified_at = now() + interval '1 hour' WHERE email = $1`,
      [invitee.email],
    );
    expect(await answerOf(await acceptInvitation(invitee, token))).toBe(SUPERSEDED);
    expect(await rolesIn(admin, invitee)).toEqual(["User"]);
  });

  test("count too when the membership itself came after the invitation", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Admin");
    await addTo(admin, invitee, ["Editor"]);
    await changeRoles(admin, invitee, ["User"]);
    expect(await answerOf(await acceptInvitation(invitee, token))).toBe(SUPERSEDED);
    expect(await rolesIn(admin, invitee)).toEqual(["User"]);
  });

  test("do not count when the membership was only added", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Admin");
    await addTo(admin, invitee, ["User"]);
    await acceptAs(invitee, token);
    expect(await rolesIn(admin, invitee)).toEqual(["Admin", "User"]);
  });

  test("do not count for an invitation sent again afterwards", async () => {
    const { admin, invitee } = await supersededInvitation();
    await acceptAs(invitee, await inviteToken(admin, invitee.email, "Admin"));
    expect(await rolesIn(admin, invitee)).toEqual(["Admin", "User"]);
  });

  // Inviting a member again is how an admin hands out further roles, so it resets even an
  // accepted invitation. Only the system path (waitlist provisioning) refuses those.
  test("by an accepted invitation do not stop the next one", async () => {
    const { admin, invitee } = await adminAndInvitee();
    await acceptAs(invitee, await inviteToken(admin, invitee.email, "Editor"));
    expect(await rolesIn(admin, invitee)).toEqual(["Editor"]);
    await acceptAs(invitee, await inviteToken(admin, invitee.email, "Admin"));
    expect(await rolesIn(admin, invitee)).toEqual(["Admin", "Editor"]);
  });
});

describe("accepting with a login", () => {
  test("adds the membership and signs in to the inviting tenant", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Editor");

    const response = await acceptWithLogin(invitee, token);

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("kumiko_auth=");
    expect(await response.clone().json()).toMatchObject({
      isSuccess: true,
      tenantId: admin.tenantId,
      role: "Editor",
    });
    expect(await membershipsOf(invitee)).toHaveLength(2);
    const session = await sessionOf(response);
    expect(session.claims).toEqual({ "claims-probe:tenant": admin.tenantId });
    // Without a stored locale the claim is missing, neither null nor "".
    expect(session.locale).toBeUndefined();
  });

  test("tells an address without an account that the credentials are wrong", async () => {
    const { admin } = await adminAndInvitee();
    const email = unusedEmail();
    const token = await inviteToken(admin, email, "Editor");
    expect(await answerOf(await acceptWithLogin({ email }, token))).toBe(INVALID_CREDENTIALS);
  });

  test.each([
    ["gives a bare member the role", [], ["Editor"]],
    ["as Editor does not demote an Admin", ["Admin"], ["Admin", "Editor"]],
  ])("%s, in membership and session", async (_title, before, after) => {
    const { admin, invitee } = await adminAndInvitee();
    await addTo(admin, invitee, before);
    const token = await inviteToken(admin, invitee.email, "Editor");

    const response = await acceptWithLogin(invitee, token);

    expect(response.status).toBe(200);
    expect(await rolesIn(admin, invitee)).toEqual(after);
    expect((await response.json()).user.roles.sort()).toEqual(after);
  });

  test.each([{ locale: "de-DE" }, { timezone: "Europe/Berlin" }])(
    "carries the stored %p into the session",
    async (stored) => {
      const { admin, invitee } = await adminAndInvitee();
      await updateUserViaEventStore(stack.db, invitee.id, stored);
      const token = await inviteToken(admin, invitee.email, "Editor");
      expect(await sessionOf(await acceptWithLogin(invitee, token))).toMatchObject(stored);
    },
  );

  test("with an address that was not invited is refused, the link still works", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const stranger = await accountInNewTenant();
    const token = await inviteToken(admin, invitee.email, "Editor");
    expect(await answerOf(await acceptWithLogin(stranger, token))).toBe(
      `422 ${AuthErrors.inviteEmailMismatch}`,
    );
    expect(await membershipsOf(stranger)).toHaveLength(1);
    expect(await membershipsOf(invitee)).toHaveLength(1);
    expect(await answerOf(await acceptWithLogin(invitee, token))).toBe("200");
  });

  test("with a wrong password is refused, the link still works afterwards", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Editor");
    const refused = await acceptWithLogin(invitee, token, "wrong-pw-1234");
    expect(await answerOf(refused)).toBe(INVALID_CREDENTIALS);
    expect(await answerOf(await acceptWithLogin(invitee, token))).toBe("200");
  });

  test("refuses a common password", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Editor");
    await expectCommonPasswordRefused(await acceptWithLogin(invitee, token, "password1"));
  });

  test("refuses a restricted account: no session, no membership", async () => {
    const { admin } = await adminAndInvitee();
    const invitee = await storedAccount(stack, { tenants: [] });
    await updateUserViaEventStore(stack.db, invitee.id, { status: USER_STATUS.Restricted });
    const token = await inviteToken(admin, invitee.email, "Editor");

    const response = await acceptWithLogin(invitee, token);

    expect(await answerOf(response)).toBe(`422 ${AuthErrors.accountRestricted}`);
    const body = await response.json();
    expect(body.isSuccess).toBe(false);
    expect(body).not.toHaveProperty("token");
    expect(await membershipsOf(invitee)).toEqual([]);
  });

  // The unique index on the address leaves out deleted users, so both can have the same one.
  test("signs in the live user, never a deleted one with the same address", async () => {
    const { admin } = await adminAndInvitee();
    const email = unusedEmail();
    const passwordHash = await hashPassword("deleted-predecessor-pw-1234");
    const deleted = await storedAccount(stack, { email, passwordHash, tenants: [] });
    await softDeleteUserViaEventStore(stack.db, deleted.id);
    const live = await storedAccount(stack, { email, tenants: [] });
    const token = await inviteToken(admin, email, "Editor");

    const asDeleted = await acceptWithLogin(live, token, "deleted-predecessor-pw-1234");
    expect(asDeleted.status).not.toBe(200);
    const asLive = await acceptWithLogin(live, token);
    expect(asLive.status).toBe(200);
    expect(await asLive.json()).toMatchObject({ isSuccess: true, user: { id: live.id } });
  });

  test.each([{ locale: "de-DE" }, {}])(
    "asks for the second factor instead of a session, which then has %p",
    async (stored) => {
      const { admin, invitee } = await adminAndInvitee();
      await updateUserViaEventStore(stack.db, invitee.id, stored);
      // A second factor belongs to one tenant: enrolled in the inviting one before joining it.
      const inInvitingTenant = { ...invitee, tenantId: admin.tenantId };
      const { enableStart, enableConfirm } = AuthMfaHandlers;
      const start = await stack.http.writeOk<TotpStart>(enableStart, {}, inInvitingTenant);
      await stack.http.writeOk(enableConfirm, confirmationOf(start), inInvitingTenant);
      const token = await inviteToken(admin, invitee.email, "Editor");

      const response = await acceptWithLogin(invitee, token);

      expect(response.status).toBe(200);
      const { challengeToken, ...body } = await response.json();
      expect(body).toMatchObject({ isSuccess: true, mfaRequired: true });
      expect(body).not.toHaveProperty("token");
      expect(challengeToken).toBeTypeOf("string");

      const code = currentTotpCode(secretOf(start));
      const verified = await post("mfa/verify", { challengeToken, code });
      expect(verified.status).toBe(200);
      expect(await verified.clone().json()).toMatchObject({ isSuccess: true });
      expect((await sessionOf(verified)).locale).toBe(stored.locale);
    },
  );
});

describe("accepting by registering", () => {
  test("creates the verified user with the membership and signs them in", async () => {
    const { admin } = await adminAndInvitee();
    const { tenantId } = admin;
    const email = unusedEmail();

    const response = await register(await inviteToken(admin, email, "Admin"));

    expect(response.status).toBe(200);
    const body = await response.clone().json();
    expect(body).toMatchObject({ isSuccess: true, tenantId, role: "Admin" });
    expect(await usersWith(email)).toEqual([
      expect.objectContaining({ id: body.user.id, emailVerified: true }),
    ]);
    const session = await sessionOf(response);
    expect(session.claims).toEqual({ "claims-probe:tenant": tenantId });
    expect(await answerOf(await login(email, NEW_PASSWORD))).toBe("200");
  });

  test("with X-Locale stores the locale and has it in the first session", async () => {
    const { admin } = await adminAndInvitee();
    const email = unusedEmail();
    const payload = { token: await inviteToken(admin, email, "Admin"), password: NEW_PASSWORD };
    const path = "/api/auth/invite-signup-complete";
    const response = await stack.http.raw("POST", path, payload, { "x-locale": "de-DE" });
    expect(response.status).toBe(200);
    expect((await sessionOf(response)).locale).toBe("de-DE");
    expect(await usersWith(email)).toEqual([expect.objectContaining({ locale: "de-DE" })]);
  });

  test("refuses a common password", async () => {
    const { admin } = await adminAndInvitee();
    const token = await inviteToken(admin, unusedEmail(), "Editor");
    await expectCommonPasswordRefused(await register(token, "password1"));
  });

  test("refuses an address that has an account, which gets no membership", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Admin");
    expect(await answerOf(await register(token))).toBe(INVALID_TOKEN);
    expect(await membershipsOf(invitee)).toHaveLength(1);
  });
});

test("a disabled tenant can be joined in none of the ways until it is enabled again", async () => {
  const { admin, invitee } = await adminAndInvitee();
  const newcomer = unusedEmail();
  const token = await inviteToken(admin, invitee.email, "Editor");
  const newcomerToken = await inviteToken(admin, newcomer, "Editor");
  const tenant = { id: admin.tenantId };
  await stack.http.writeOk(TenantHandlers.disable, tenant, TestUsers.systemAdmin);

  expect(await answerOf(await acceptInvitation(invitee, token))).toBe(INVALID_TOKEN);
  expect(await answerOf(await acceptWithLogin(invitee, token))).toBe(INVALID_TOKEN);
  expect(await answerOf(await register(newcomerToken))).toBe(INVALID_TOKEN);
  expect(await usersWith(newcomer)).toEqual([]);

  await stack.http.writeOk(TenantHandlers.enable, tenant, TestUsers.systemAdmin);
  expect(await answerOf(await acceptWithLogin(invitee, token))).toBe("200");
});

describe("looking up an invitation without a session", () => {
  const lookUp = (token: string) => post("invite-info", { token });

  test("tells that the address has an account and the role, and does not use up the link", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Editor");
    const response = await lookUp(token);
    expect(response.status).toBe(200);
    const info = await response.json();
    expect(info).toMatchObject({ email: invitee.email, hasAccount: true, role: "Editor" });

    expect(await answerOf(await acceptWithLogin(invitee, token))).toBe("200");
    expect(await answerOf(await lookUp(token))).toBe(INVALID_TOKEN);
  });

  test("tells that a new address has none", async () => {
    const { admin } = await adminAndInvitee();
    const email = unusedEmail();
    const response = await lookUp(await inviteToken(admin, email, "Admin"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ email, hasAccount: false });
  });

  test("refuses an unknown token in the same shape as the accept does", async () => {
    const shapeOf = async (response: Response) => {
      const answer = await answerOf(response);
      const body = await response.json();
      return { answer, keys: Object.keys(body).sort(), error: Object.keys(body.error).sort() };
    };
    const lookedUp = await shapeOf(await lookUp("not-a-real-token"));
    const accepted = await acceptWithLogin({ email: unusedEmail() }, "not-a-real-token");
    expect(lookedUp.answer).toBe(INVALID_TOKEN);
    expect(lookedUp).toEqual(await shapeOf(accepted));
  });

  test("does not read the token from the query string", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Editor");
    const response = await post(`invite-info?token=${encodeURIComponent(token)}`, {});
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("invalid_body");
  });

  test("is limited to 20 calls a minute from one address", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Editor");
    // Unlike `post`, this always calls from the same address.
    const lookUpAgain = () => stack.http.raw("POST", "/api/auth/invite-info", { token });
    const allowed = await answersInTurn(20, lookUpAgain);
    expect(allowed).toEqual(Array(20).fill("200"));
    expect((await lookUpAgain()).status).toBe(429);
  });
});

// Creating an invitation already checks its role. This is about one that a migration or a direct
// write put on the row: it has to be refused, not silently granted or stripped.
describe("a reserved role planted on the invitation is refused", () => {
  const plantRoleFor = (email: string) =>
    asRawClient(stack.db).unsafe(
      `UPDATE "${tenantInvitationsTable.tableName}" SET "role" = 'SystemAdmin' WHERE "email" = $1`,
      [email],
    );

  test("for a signed-in user, who gets no membership", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = crypto.randomUUID();
    const invitationId = crypto.randomUUID();
    await seedRowViaEventStore(stack.db, tenantInvitationsTable, {
      id: invitationId,
      tenantId: admin.tenantId,
      email: invitee.email,
      role: "SystemAdmin",
      status: INVITATION_STATUS.pending,
      invitedBy: admin.id,
      expiresAt: "2030-01-01T00:00:00Z",
    });
    await storeInviteToken(stack.redis.redis, { invitationId, token, ttlSeconds: 3600 });

    const response = await acceptInvitation(invitee, token);
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("access_denied");
    expect(await membershipsOf(invitee)).toHaveLength(1);
  });

  // The path of an existing member writes the role too, so it needs the same guard.
  test("for a member with a login, whose roles stay", async () => {
    const { admin, invitee } = await adminAndInvitee();
    await addTo(admin, invitee, ["User"]);
    const token = await inviteToken(admin, invitee.email, "Admin");
    await plantRoleFor(invitee.email);
    expect((await acceptWithLogin(invitee, token)).status).toBe(403);
    expect(await rolesIn(admin, invitee)).toEqual(["User"]);
  });

  test("for a new user, who is not created", async () => {
    const { admin } = await adminAndInvitee();
    const email = unusedEmail();
    const token = await inviteToken(admin, email, "Admin");
    await plantRoleFor(email);
    expect((await register(token)).status).toBe(403);
    expect(await usersWith(email)).toEqual([]);
  });
});
