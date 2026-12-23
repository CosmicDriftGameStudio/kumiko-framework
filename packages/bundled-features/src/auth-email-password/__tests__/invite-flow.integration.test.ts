// Full-stack integration test for the three invite-accept branches via stack.http.
// Alice is an Admin in Tenant-A, Bob a member of Tenant-B (Branch 1: logged in there,
// Branch 2: anonymous), Carol has no account (Branch 3). The invite token is always
// extracted from the sent mail, never from the admin response.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  EXT_ASSIGNABLE_ROLE,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import {
  resetTestTables,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { hashPassword } from "../../shared/index.ts";
import {
  collectAssignableAppRoles,
  createTenantFeature,
  TenantErrors,
  TenantHandlers,
} from "../../tenant/index.ts";
import { INVITATION_STATUS, tenantInvitationsTable } from "../../tenant/invitation-table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { storeInviteToken } from "../invite-token-store.ts";
import { seedUser } from "../seeding.ts";
import { AuthErrors, AuthHandlers, AuthQueries } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const APP_ACCEPT_URL = "https://app.example.com/invite/accept";
const ALICE_EMAIL = "alice@example.com";
const BOB_EMAIL = "bob@example.com";
const CAROL_EMAIL = "carol@example.com";
const BOB_PASSWORD = "bob-existing-pw-1234";
const CAROL_PASSWORD = "carol-new-pw-1234";

const AUTH_CONFIG = {
  membershipQuery: "tenant:query:memberships",
  loginHandler: AuthHandlers.login,
  invite: {
    acceptHandler: AuthHandlers.inviteAccept,
    acceptWithLoginHandler: AuthHandlers.inviteAcceptWithLogin,
    signupCompleteHandler: AuthHandlers.inviteSignupComplete,
    infoHandler: AuthQueries.inviteInfo,
  },
};

// Invite mails go through delivery (ctx.notify → channel-email); without a
// jobRunner the in-memory transport receives them inline.
function mailFeatures(transport: ReturnType<typeof createInMemoryTransport>) {
  return [
    ...authMailRendererFeatures(),
    createDeliveryFeature(),
    // resolveEmail is never hit by the invite flow (route:{email}), but the channel requires it.
    createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" }),
  ];
}

function deliveryContext(deps: Parameters<typeof createDeliveryTestContext>[0]) {
  return { ...createDeliveryTestContext(deps), configResolver: createConfigResolver() };
}

const emailTransport = createInMemoryTransport();

// Declares one role Admin may grant (default) and one only TenantAdmin may grant.
const assignableRolesAppFeature = defineFeature("invite-assignable-roles-app", (r) => {
  r.requires({ features: ["tenant"] });
  r.applyExtension({ name: EXT_ASSIGNABLE_ROLE, entity: "PropertyManager" });
  r.applyExtension({ name: EXT_ASSIGNABLE_ROLE, entity: "Auditor", assignableFrom: "TenantAdmin" });
});

// The claim echoes the minted session's tenant, so it proves the hook saw the invited tenant.
const claimsProbeFeature = defineFeature("claims-probe", (r) => {
  r.authClaims(async (user) => ({ tenant: user.tenantId }));
});

let aliceId: string;
let bobId: string;
// Fresh tenant IDs per test: re-seeding the same event stream after cleanup
// would raise version_conflict.
let TENANT_A_ID: TenantId;
let TENANT_B_ID: TenantId;

function newTenantId(): TenantId {
  return crypto.randomUUID() as TenantId;
}

function extractTokenFromMail(text: string): string {
  const match = text.match(/[?&]token=([^&"'<\s\]]+)/);
  if (!match?.[1]) throw new Error(`No token in invite mail text: ${text.slice(0, 200)}`);
  return decodeURIComponent(match[1]);
}

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature({
      assignableAppRoles: collectAssignableAppRoles([assignableRolesAppFeature]),
    }),
    ...mailFeatures(emailTransport),
    createAuthEmailPasswordFeature({
      invite: { tokenTtlMinutes: 60, appUrl: APP_ACCEPT_URL },
    }),
    assignableRolesAppFeature,
    claimsProbeFeature,
  ],
  extraContext: deliveryContext,
  authConfig: AUTH_CONFIG,
}));

beforeAll(async () => {
  await seedAuthMailTemplates(stack);
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    tenantInvitationsTable,
    tenantTable,
    eventsTable,
  ]);
  emailTransport.sent.length = 0;
  // Also clears rate-limit buckets: trustedProxyHops defaults to 0, so every
  // call in this file shares one unknown-IP bucket per handler, and earlier
  // invite-info calls would count toward the rate-limit test's own budget.
  await stack.redis.flushNamespace();

  // Fresh tenant.key values too, against read_tenants_key_unique.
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

  ({ id: aliceId } = await seedUser(stack.db, {
    email: ALICE_EMAIL,
    displayName: "Alice",
    passwordHash: await hashPassword("alice-pw-1234"),
    emailVerified: true,
  }));
  await seedTenantMembership(stack.db, {
    userId: aliceId,
    tenantId: TENANT_A_ID,
    roles: ["Admin"],
  });

  ({ id: bobId } = await seedUser(stack.db, {
    email: BOB_EMAIL,
    displayName: "Bob",
    passwordHash: await hashPassword(BOB_PASSWORD),
    emailVerified: true,
  }));
  await seedTenantMembership(stack.db, { userId: bobId, tenantId: TENANT_B_ID, roles: ["User"] });
});

function aliceSession(roles: string[] = ["Admin"]): SessionUser {
  return { id: aliceId, tenantId: TENANT_A_ID, roles };
}

function bobSession(): SessionUser {
  return { id: bobId, tenantId: TENANT_B_ID, roles: ["User"] };
}

async function accept(token: string, user: SessionUser = bobSession()): Promise<Response> {
  const jwt = await stack.jwt.sign(user);
  return stack.http.raw(
    "POST",
    "/api/auth/invite-accept",
    { token },
    { Authorization: `Bearer ${jwt}` },
  );
}

function acceptWithLogin(token: string, password = BOB_PASSWORD, email = BOB_EMAIL) {
  return stack.http.raw("POST", "/api/auth/invite-accept-with-login", { token, email, password });
}

function signupComplete(token: string, password = CAROL_PASSWORD) {
  return stack.http.raw("POST", "/api/auth/invite-signup-complete", { token, password });
}

function inviteInfo(token: string) {
  return stack.http.raw("POST", "/api/auth/invite-info", { token });
}

async function expectReason(res: Response, status: number, reason: string): Promise<void> {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error?: { details?: { reason?: string } } };
  expect(body.error?.details?.reason).toBe(reason);
}

async function expectInvalidToken(res: Response): Promise<void> {
  await expectReason(res, 422, AuthErrors.invalidInviteToken);
}

async function expectInvitationSuperseded(res: Response): Promise<void> {
  await expectReason(res, 409, TenantErrors.invitationSuperseded);
}

// A bare 400 status would also pass for a bad token or email shape; the field-level
// reason proves the breach-list rejection fired.
async function expectBreachListRejection(res: Response): Promise<void> {
  expect(res.status).toBe(400);
  const body = (await res.json()) as {
    error?: { details?: { fields?: ReadonlyArray<{ path?: string; code?: string }> } };
  };
  expect(body.error?.details?.fields).toContainEqual(
    expect.objectContaining({ path: "password", code: "custom" }),
  );
}

async function sessionPayload(res: Response) {
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token?: string };
  expect(body.token).toBeTypeOf("string");
  if (!body.token) throw new Error("invite acceptance did not return a token");
  return stack.jwt.verify(body.token);
}

function invitationRows(email: string) {
  return selectMany(stack.db, tenantInvitationsTable, { email });
}

function membershipsOfBob() {
  return selectMany(stack.db, tenantMembershipsTable, { userId: bobId });
}

function membershipsOfBobInTenantA() {
  return selectMany(stack.db, tenantMembershipsTable, { userId: bobId, tenantId: TENANT_A_ID });
}

async function membershipRowOfBob() {
  const [row] = await membershipsOfBobInTenantA();
  if (!row) throw new Error(`no membership for ${bobId} in ${TENANT_A_ID}`);
  return row;
}

async function bobRolesInTenantA(): Promise<string[]> {
  return [...parseRoles((await membershipRowOfBob())["roles"])].sort();
}

async function addBobToTenantA(roles: string[]): Promise<void> {
  await seedTenantMembership(stack.db, { userId: bobId, tenantId: TENANT_A_ID, roles });
}

async function changeBobRolesInTenantA(roles: readonly string[]): Promise<void> {
  await stack.http.writeOk(
    TenantHandlers.updateMemberRoles,
    { userId: bobId, roles },
    aliceSession(),
  );
}

// The token reaches the invitee only by mail, so it is read from the sent mail.
async function inviteEmail(email: string, role: string): Promise<string> {
  await stack.http.writeOk(AuthHandlers.inviteCreate, { email, role }, aliceSession());
  const sent = emailTransport.sent.at(-1);
  if (!sent) throw new Error("invite-create didn't send a mail");
  return extractTokenFromMail(sent.text ?? "");
}

// Bob is an Editor, gets invited as Admin, then his roles change to User.
async function supersededInvite(): Promise<string> {
  await addBobToTenantA(["Editor"]);
  const token = await inviteEmail(BOB_EMAIL, "Admin");
  await changeBobRolesInTenantA(["User"]);
  return token;
}

async function plantSystemAdminRole(email: string): Promise<void> {
  await asRawClient(stack.db).unsafe(
    `UPDATE "${tenantInvitationsTable.tableName}" SET "role" = 'SystemAdmin' WHERE "email" = $1`,
    [email],
  );
}

describe("invite-create", () => {
  test("Admin invitet → invitation row + delivery sends mail with token URL", async () => {
    const result = await stack.http.writeOk<{ email: string; role: string; token?: string }>(
      AuthHandlers.inviteCreate,
      { email: BOB_EMAIL, role: "Admin" },
      aliceSession(),
    );

    expect(result.email).toBe(BOB_EMAIL);
    expect(result.role).toBe("Admin");
    // Returning the token would let the admin impersonate the invitee.
    expect(result.token).toBeUndefined();

    expect(emailTransport.sent).toHaveLength(1);
    const sent = emailTransport.sent[0];
    if (!sent) throw new Error("no mail sent");
    expect(sent.to).toBe(BOB_EMAIL);
    expect(sent.text).toContain(`${APP_ACCEPT_URL}?token=`);
    expect(sent.html).toContain(`${APP_ACCEPT_URL}?token&#x3D;`);
    expect(sent.html).toContain("Admin");

    const rows = await invitationRows(BOB_EMAIL);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["status"]).toBe("pending");
    expect(rows[0]?.["role"]).toBe("Admin");
    expect(rows[0]?.["tenantId"]).toBe(TENANT_A_ID);
  });

  test("Resend: second invite for the same email reuses the row but mints a new token and invalidates the previous one", async () => {
    const firstToken = await inviteEmail(BOB_EMAIL, "Admin");
    const secondToken = await inviteEmail(BOB_EMAIL, "Editor");

    expect(secondToken).not.toBe(firstToken);

    // Same row, role updated
    const rows = await invitationRows(BOB_EMAIL);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["role"]).toBe("Editor");

    // A silently failed second dispatch would make inviteEmail() return the first
    // token twice, so assert that two mails went out.
    expect(emailTransport.sent).toHaveLength(2);

    // The first mail's link must actually stop working, not just look different:
    // this catches a double-hash bug in invalidation.
    await expectInvalidToken(await accept(firstToken));
    expect((await accept(secondToken)).status).toBe(200);
  });
});

describe("invite-accept (Branch 1: logged-in)", () => {
  test("Bob (logged-in in Tenant-B) accepts Tenant-A invite → membership added", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Admin");

    const result = await stack.http.writeOk<{
      tenantId: string;
      role: string;
      alreadyMember: boolean;
    }>(AuthHandlers.inviteAccept, { token }, bobSession());

    expect(result.tenantId).toBe(TENANT_A_ID);
    expect(result.role).toBe("Admin");
    expect(result.alreadyMember).toBe(false);

    const memberships = await membershipsOfBob();
    expect(memberships).toHaveLength(2);
    const tenantIds = memberships.map((m) => m["tenantId"]).sort();
    expect(tenantIds).toEqual([TENANT_A_ID, TENANT_B_ID].sort());
    expect((await invitationRows(BOB_EMAIL))[0]?.["status"]).toBe("accepted");
  });

  test("replaying an accepted invite token is rejected and changes no membership", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Admin");
    await stack.http.writeOk(AuthHandlers.inviteAccept, { token }, bobSession());
    const membershipsBefore = await membershipsOfBob();

    await expectInvalidToken(await accept(token));

    expect(await membershipsOfBob()).toEqual(membershipsBefore);
  });

  test("Email-Mismatch: Bob klickt Carol's Invite-Link → inviteEmailMismatch", async () => {
    const token = await inviteEmail(CAROL_EMAIL, "Admin");

    await expectReason(await accept(token), 422, AuthErrors.inviteEmailMismatch);
  });

  test("Already-Member: Bob is already a member → invited role is added, existing role kept, alreadyMember=true", async () => {
    await seedTenantMembership(stack.db, {
      userId: bobId,
      tenantId: TENANT_A_ID,
      roles: ["User"],
      by: createSystemUser(TENANT_A_ID),
    });
    const token = await inviteEmail(BOB_EMAIL, "Admin");

    const result = await stack.http.writeOk<{ alreadyMember: boolean }>(
      AuthHandlers.inviteAccept,
      { token },
      bobSession(),
    );

    expect(result.alreadyMember).toBe(true);
    expect(await bobRolesInTenantA()).toEqual(["Admin", "User"]);
  });

  test("bare member of the inviting tenant, logged in there, gets the invited role", async () => {
    await addBobToTenantA([]);
    const token = await inviteEmail(BOB_EMAIL, "Editor");

    const result = await stack.http.writeOk<{ alreadyMember: boolean }>(
      AuthHandlers.inviteAccept,
      { token },
      { id: bobId, tenantId: TENANT_A_ID, roles: [] },
    );

    expect(result.alreadyMember).toBe(true);
    expect(await bobRolesInTenantA()).toEqual(["Editor"]);
  });

  test("member who already holds the invited role keeps an unchanged membership stream", async () => {
    await addBobToTenantA(["Admin"]);
    const versionBefore = (await membershipRowOfBob())["version"];
    const token = await inviteEmail(BOB_EMAIL, "Admin");

    await stack.http.writeOk(AuthHandlers.inviteAccept, { token }, bobSession());

    expect(await bobRolesInTenantA()).toEqual(["Admin"]);
    expect((await membershipRowOfBob())["version"]).toBe(versionBefore);
  });

  test("roles changed after the invitation was issued → accept rejected, roles unchanged", async () => {
    const token = await supersededInvite();

    await expectInvitationSuperseded(await accept(token));
    expect(await bobRolesInTenantA()).toEqual(["User"]);
  });

  test("a superseded accept leaves the token unburned", async () => {
    const token = await supersededInvite();

    await expectInvitationSuperseded(await accept(token));
    await expectInvitationSuperseded(await accept(token));
  });

  test("membership created only after the invitation was issued: accept adds the role", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Admin");
    await addBobToTenantA(["User"]);

    await stack.http.writeOk(AuthHandlers.inviteAccept, { token }, bobSession());

    expect(await bobRolesInTenantA()).toEqual(["Admin", "User"]);
  });

  test("no membership at invite time: roles changed after it was added → accept rejected", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Admin");
    await addBobToTenantA(["Editor"]);
    await changeBobRolesInTenantA(["User"]);

    await expectInvitationSuperseded(await accept(token));
    expect(await bobRolesInTenantA()).toEqual(["User"]);
  });

  test("supersession is decided by membership version, not by timestamps", async () => {
    const token = await supersededInvite();
    // Invitation stamped after the role change: a timestamp comparison would call it current.
    await asRawClient(stack.db).unsafe(
      `UPDATE "${tenantInvitationsTable.tableName}" SET modified_at = now() + interval '1 hour' WHERE email IS NOT NULL`,
    );

    await expectInvitationSuperseded(await accept(token));
    expect(await bobRolesInTenantA()).toEqual(["User"]);
  });

  test("invitation re-issued after a role change is accepted again", async () => {
    await supersededInvite();
    const reissuedToken = await inviteEmail(BOB_EMAIL, "Admin");

    await stack.http.writeOk(AuthHandlers.inviteAccept, { token: reissuedToken }, bobSession());

    expect(await bobRolesInTenantA()).toEqual(["Admin", "User"]);
  });

  // The tenant-admin path deliberately resets even an accepted invitation:
  // re-inviting a member is how an admin hands out further roles. Only the
  // system path (waitlist provisioning) refuses accepted invitations.
  test("tenant admin re-inviting a member with an accepted invitation still grants the new role", async () => {
    const firstToken = await inviteEmail(BOB_EMAIL, "Editor");
    await stack.http.writeOk(AuthHandlers.inviteAccept, { token: firstToken }, bobSession());
    expect(await bobRolesInTenantA()).toEqual(["Editor"]);

    const reissuedToken = await inviteEmail(BOB_EMAIL, "Admin");
    await stack.http.writeOk(AuthHandlers.inviteAccept, { token: reissuedToken }, bobSession());

    expect(await bobRolesInTenantA()).toEqual(["Admin", "Editor"]);
  });
});

describe("invite-accept-with-login (Branch 2: anon + existing email)", () => {
  test("Bob (not logged in) accepts with email and password → JWT + membership", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Editor");

    const res = await acceptWithLogin(token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isSuccess: boolean;
      tenantId: string;
      role: string;
      token?: string;
    };
    expect(body.isSuccess).toBe(true);
    expect(body.tenantId).toBe(TENANT_A_ID);
    expect(body.role).toBe("Editor");
    expect(body.token).toBeTruthy();
    expect(res.headers.get("set-cookie") ?? "").toContain("kumiko_auth=");
    expect(await membershipsOfBob()).toHaveLength(2);

    // Bob has no stored locale, so the JWT must carry no locale claim at all (not null, not "").
    const payload = await stack.jwt.verify(body.token as string);
    expect(payload.locale).toBeUndefined();
  });

  test("invitee without an account → invalid_credentials, not invalid_invite_token", async () => {
    const token = await inviteEmail("no-account@example.com", "Editor");

    const res = await acceptWithLogin(token, "some-password-123", "no-account@example.com");

    await expectReason(res, 422, AuthErrors.invalidCredentials);
  });

  test.each<[string, string[], string[]]>([
    ["a bare member gets the invited role in membership and session", [], ["Editor"]],
    ["an Admin invited as Editor keeps Admin (never demotes)", ["Admin"], ["Admin", "Editor"]],
  ])("accept with login: %s", async (_title, before, after) => {
    await addBobToTenantA(before);
    const token = await inviteEmail(BOB_EMAIL, "Editor");

    const res = await acceptWithLogin(token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { roles: string[] } };

    expect(await bobRolesInTenantA()).toEqual(after);
    expect(body.user.roles).toEqual(expect.arrayContaining(after));
  });

  test("roles changed after the invitation was issued → accept with login rejected, roles unchanged", async () => {
    const token = await supersededInvite();

    await expectInvitationSuperseded(await acceptWithLogin(token));
    expect(await bobRolesInTenantA()).toEqual(["User"]);
  });

  test("a superseded accept leaves the token unburned (accept with login)", async () => {
    const token = await supersededInvite();

    await expectInvitationSuperseded(await acceptWithLogin(token));
    await expectInvitationSuperseded(await acceptWithLogin(token));
  });

  test.each<[string, string]>([
    ["locale", "de-DE"],
    ["timezone", "Europe/Berlin"],
  ])("Bob accepts with a %s → JWT retains it", async (field, value) => {
    await updateUserViaEventStore(stack.db, bobId, { [field]: value });
    const token = await inviteEmail(BOB_EMAIL, "Editor");

    const payload = await sessionPayload(await acceptWithLogin(token));

    expect(payload).toMatchObject({ [field]: value });
  });

  test("Bob accepts with login → JWT carries the app's auth claims for the invited tenant", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Editor");

    const payload = await sessionPayload(await acceptWithLogin(token));

    expect(payload.claims).toEqual({ "claims-probe:tenant": TENANT_A_ID });
  });

  test("Wrong password → 422 invalid_credentials, invite stays acceptable", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Editor");

    const res = await acceptWithLogin(token, "wrong-pw-1234");
    await expectReason(res, 422, AuthErrors.invalidCredentials);

    // Token was released on failure, so the same invite works with the correct password.
    expect((await acceptWithLogin(token)).status).toBe(200);
  });

  test("common password → 400 (schema rejects breach-list password)", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Editor");

    await expectBreachListRejection(await acceptWithLogin(token, "password1"));
  });
});

describe("an invitation into a tenant that was disabled afterwards", () => {
  async function setTenantA(handler: string): Promise<void> {
    await stack.http.writeOk(handler, { id: TENANT_A_ID }, TestUsers.systemAdmin);
  }

  test("no accept path opens a session there; after enabling the link works again", async () => {
    const bobToken = await inviteEmail(BOB_EMAIL, "Editor");
    const carolToken = await inviteEmail(CAROL_EMAIL, "Editor");
    await setTenantA(TenantHandlers.disable);

    await expectInvalidToken(await accept(bobToken));
    await expectInvalidToken(await acceptWithLogin(bobToken));
    await expectInvalidToken(await signupComplete(carolToken));
    expect(await selectMany(stack.db, userTable, { email: CAROL_EMAIL })).toHaveLength(0);

    await setTenantA(TenantHandlers.enable);
    expect((await acceptWithLogin(bobToken)).status).toBe(200);
  });
});

describe("invite-signup-complete (Branch 3: anon + new email)", () => {
  test("Carol (no account) accepts → user + membership entstehen, JWT", async () => {
    const token = await inviteEmail(CAROL_EMAIL, "Admin");

    const res = await signupComplete(token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isSuccess: boolean;
      user: { id: string };
      tenantId: string;
      role: string;
    };
    expect(body.isSuccess).toBe(true);
    expect(body.tenantId).toBe(TENANT_A_ID);
    expect(body.role).toBe("Admin");

    const carolRows = await selectMany(stack.db, userTable, { email: CAROL_EMAIL });
    expect(carolRows).toHaveLength(1);
    expect(carolRows[0]?.["emailVerified"]).toBe(true);
    expect(carolRows[0]?.["id"]).toBe(body.user.id);

    const loginRes = await stack.http.raw("POST", "/api/auth/login", {
      email: CAROL_EMAIL,
      password: CAROL_PASSWORD,
    });
    expect(loginRes.status).toBe(200);
  });

  test("a registration request with X-Locale stores the locale and the first JWT carries it", async () => {
    const token = await inviteEmail("dora-locale@example.com", "Admin");

    const res = await stack.http.raw(
      "POST",
      "/api/auth/invite-signup-complete",
      { token, password: CAROL_PASSWORD },
      { "x-locale": "de-DE" },
    );

    expect((await sessionPayload(res)).locale).toBe("de-DE");
    const rows = await selectMany(stack.db, userTable, { email: "dora-locale@example.com" });
    expect(rows[0]?.["locale"]).toBe("de-DE");
  });

  test("Carol registers → the first JWT carries the app's auth claims for the invited tenant", async () => {
    const token = await inviteEmail(CAROL_EMAIL, "Admin");

    const payload = await sessionPayload(await signupComplete(token));

    expect(payload.claims).toEqual({ "claims-probe:tenant": TENANT_A_ID });
  });

  test("common password → 400 (schema rejects breach-list password)", async () => {
    const token = await inviteEmail(CAROL_EMAIL, "Editor");

    await expectBreachListRejection(await signupComplete(token, "password1"));
  });

  test("Existing email → invalid_invite_token (user should take branch 2)", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Admin");

    await expectInvalidToken(await signupComplete(token, "new-pw-1234"));
    expect(await membershipsOfBob()).toHaveLength(1);
  });
});

describe("invite-info (anonymous, read-only lookup)", () => {
  test("open invite for an existing account → {email, hasAccount:true}, token stays acceptable afterwards", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Editor");

    const res = await inviteInfo(token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { email?: string; hasAccount?: boolean };
    expect(body.email).toBe(BOB_EMAIL);
    expect(body.hasAccount).toBe(true);

    // Token was never consumed.
    expect((await acceptWithLogin(token)).status).toBe(200);
  });

  test("open invite for a new email → hasAccount:false", async () => {
    const token = await inviteEmail(CAROL_EMAIL, "Admin");

    const res = await inviteInfo(token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { email?: string; hasAccount?: boolean };
    expect(body.email).toBe(CAROL_EMAIL);
    expect(body.hasAccount).toBe(false);
  });

  test("unknown token → 422 invalid_invite_token", async () => {
    await expectInvalidToken(await inviteInfo("not-a-real-token"));
  });

  test("error body has the same shape as the write routes' — invalid_invite_token sits at error.details.reason on both", async () => {
    const infoRes = await inviteInfo("not-a-real-token");
    const writeRes = await acceptWithLogin("not-a-real-token");
    expect(infoRes.status).toBe(422);
    expect(writeRes.status).toBe(422);
    type ErrorBody = {
      isSuccess?: boolean;
      error?: {
        code?: string;
        httpStatus?: number;
        i18nKey?: string;
        details?: { reason?: string };
      };
    };
    const infoBody = (await infoRes.json()) as ErrorBody;
    const writeBody = (await writeRes.json()) as ErrorBody;
    expect(Object.keys(infoBody).sort()).toEqual(Object.keys(writeBody).sort());
    expect(Object.keys(infoBody.error ?? {}).sort()).toEqual(
      Object.keys(writeBody.error ?? {}).sort(),
    );
    expect(infoBody.error?.details?.reason).toBe(AuthErrors.invalidInviteToken);
    expect(writeBody.error?.details?.reason).toBe(AuthErrors.invalidInviteToken);
  });

  test("already-accepted invitation → 422 invalid_invite_token", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Editor");
    expect((await acceptWithLogin(token)).status).toBe(200);

    await expectInvalidToken(await inviteInfo(token));
  });

  test("token in the query string instead of the body → invalid_body", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Editor");
    const res = await stack.http.raw(
      "POST",
      `/api/auth/invite-info?token=${encodeURIComponent(token)}`,
      {},
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("invalid_body");
  });

  test("rate limit: the 21st call in a window is rejected with 429", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Editor");
    for (let i = 0; i < 20; i++) {
      expect((await inviteInfo(token)).status).toBe(200);
    }
    expect((await inviteInfo(token)).status).toBe(429);
  });
});

describe("invite-accept defense-in-depth (assertAssignableMembershipRoles)", () => {
  // invite-create already validates the role (see "privilege escalation"), so this
  // depth layer only guards against a migration or direct write planting it.
  test("a forbidden role planted directly on the invitation row (bug/migration) is rejected, not silently granted", async () => {
    const fakeInvitationId = crypto.randomUUID();
    await seedRowViaEventStore(stack.db, tenantInvitationsTable, {
      id: fakeInvitationId,
      tenantId: TENANT_A_ID,
      email: BOB_EMAIL,
      role: "SystemAdmin",
      status: INVITATION_STATUS.pending,
      invitedBy: aliceId,
      expiresAt: "2030-01-01T00:00:00Z",
    });
    const token = crypto.randomUUID();
    await storeInviteToken(stack.redis.redis, {
      invitationId: fakeInvitationId,
      token,
      ttlSeconds: 3600,
    });

    const res = await accept(token);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("access_denied");
    // only the seeded Tenant-B membership
    expect(await membershipsOfBob()).toHaveLength(1);
  });
});

describe("invite-accept-with-login/signup-complete defense-in-depth (637/1)", () => {
  // The already-member path writes the invitation role too, so it needs the
  // create path's reserved-role guard, not just the session-mint strip.
  test("invite-accept-with-login: already-member path rejects a forbidden invitation role and leaves the membership untouched", async () => {
    await addBobToTenantA(["User"]);
    // Real command first (valid role, real stream + version), then corrupt the row.
    const token = await inviteEmail(BOB_EMAIL, "Admin");
    await plantSystemAdminRole(BOB_EMAIL);

    expect((await acceptWithLogin(token)).status).toBe(403);
    expect(await bobRolesInTenantA()).toEqual(["User"]);
  });

  // A brand-new user is never "already a member", so seedTenantMembership's guard
  // always runs; this catches a refactor that adds an alreadyMember-style skip.
  test("invite-signup-complete: a brand-new user always hits seedTenantMembership's guard — forbidden role rejected, not silently stripped", async () => {
    const daveEmail = "dave@example.com";
    const token = await inviteEmail(daveEmail, "Admin");
    await plantSystemAdminRole(daveEmail);

    expect((await signupComplete(token, "dave-new-pw-1234")).status).toBe(403);
    // The whole write rolled back.
    expect(await selectMany(stack.db, userTable, { email: daveEmail })).toHaveLength(0);
  });
});

describe("remove-member cancels the removed member's open invitations", () => {
  async function removeBobFromTenantA(): Promise<void> {
    await stack.http.writeOk(
      TenantHandlers.removeMember,
      { userId: bobId, tenantId: TENANT_A_ID },
      { id: "system-admin", tenantId: TENANT_A_ID, roles: ["SystemAdmin"] },
    );
  }

  async function invitationStatusOf(email: string): Promise<unknown> {
    const [row] = await selectMany(stack.db, tenantInvitationsTable, {
      email,
      tenantId: TENANT_A_ID,
    });
    return row?.["status"];
  }

  test("removed member cannot rejoin via an invitation issued before removal", async () => {
    await addBobToTenantA(["Editor"]);
    const token = await inviteEmail(BOB_EMAIL, "Admin");

    await removeBobFromTenantA();

    await expectInvalidToken(await accept(token));
    expect(await invitationStatusOf(BOB_EMAIL)).toBe(INVITATION_STATUS.cancelled);
    expect(await membershipsOfBobInTenantA()).toHaveLength(0);
  });

  test("no membership at invite time: add, remove, accept does not re-grant", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Admin");
    await addBobToTenantA(["Editor"]);
    await removeBobFromTenantA();

    expect((await accept(token)).status).toBe(422);
    expect(await membershipsOfBobInTenantA()).toHaveLength(0);
  });

  test("invitations to other emails stay pending", async () => {
    await addBobToTenantA(["Editor"]);
    await inviteEmail(CAROL_EMAIL, "Editor");

    await removeBobFromTenantA();

    expect(await invitationStatusOf(CAROL_EMAIL)).toBe(INVITATION_STATUS.pending);
  });
});

describe("cancel-invitation", () => {
  test("Admin cancels → status=cancelled + token gone, accept becomes invalid", async () => {
    const token = await inviteEmail(BOB_EMAIL, "Admin");
    const invitationId = (await invitationRows(BOB_EMAIL))[0]?.["id"] as string;

    await stack.http.writeOk("tenant:write:cancel-invitation", { invitationId }, aliceSession());

    const updated = await selectMany(stack.db, tenantInvitationsTable, { id: invitationId });
    expect(updated[0]?.["status"]).toBe("cancelled");
    expect((await accept(token)).status).toBe(422);
  });
});

describe("invitations-query (pending list)", () => {
  test("Admin sees only pending invitations", async () => {
    await inviteEmail(BOB_EMAIL, "Admin");
    await inviteEmail(CAROL_EMAIL, "Editor");

    const [bobInvitation] = await invitationRows(BOB_EMAIL);
    if (!bobInvitation) throw new Error("bob invitation missing");
    await stack.http.writeOk(
      "tenant:write:cancel-invitation",
      { invitationId: bobInvitation["id"] },
      aliceSession(),
    );

    const list = await stack.http.queryOk<Array<{ email: string; status: string }>>(
      "tenant:query:invitations",
      {},
      aliceSession(),
    );
    expect(list).toHaveLength(1);
    expect(list[0]?.email).toBe(CAROL_EMAIL);
    expect(list[0]?.status).toBe("pending");
  });
});

// Privilege-escalation regression: a tenant invite must never carry a reserved or
// global role. Membership roles merge flat into the session, so hasAccess could
// not tell them from global ones and SystemAdmin-gated handlers would open up.
describe("privilege escalation via invite role", () => {
  test.each<[string, string, string]>([
    ["Admin", "SystemAdmin", "reserved_membership_role"],
    ["Admin", "system", "reserved_membership_role"],
    ["Admin", "all", "reserved_membership_role"],
    ["Admin", "anonymous", "reserved_membership_role"],
    ["TenantAdmin", "SystemAdmin", "reserved_membership_role"],
    ["Admin", "TenantAdmin", "unassignable_membership_role"],
    ["Admin", "CustomRole", "unassignable_membership_role"],
  ])("%s inviting %s → %s, no invitation, no mail", async (inviterRole, role, reason) => {
    const err = await stack.http.writeErr(
      AuthHandlers.inviteCreate,
      { email: CAROL_EMAIL, role },
      aliceSession([inviterRole]),
    );

    expect(err.details).toMatchObject({ reason, role });
    expect(await invitationRows(CAROL_EMAIL)).toHaveLength(0);
    expect(emailTransport.sent).toHaveLength(0);
  });

  test.each<[string, string[]]>([
    ["a tenant admin", ["Admin"]],
    ["a SystemAdmin session", ["SystemAdmin", "Admin"]],
  ])("system-invite-create over HTTP is rejected with 403 for %s", async (_who, roles) => {
    const err = await stack.http.writeErr(
      AuthHandlers.systemInviteCreate,
      { email: CAROL_EMAIL, role: "User" },
      aliceSession(roles),
    );

    expect(err.httpStatus).toBe(403);
    expect(await invitationRows(CAROL_EMAIL)).toEqual([]);
    expect(emailTransport.sent).toHaveLength(0);
  });

  test.each<[string, string]>([
    ["Admin", "Admin"],
    ["TenantAdmin", "TenantAdmin"],
    ["TenantAdmin", "Admin"],
    ["TenantAdmin", "Editor"],
    ["TenantAdmin", "User"],
  ])("%s can invite %s", async (inviterRole, role) => {
    const result = await stack.http.writeOk<{ role: string }>(
      AuthHandlers.inviteCreate,
      { email: CAROL_EMAIL, role },
      aliceSession([inviterRole]),
    );

    expect(result.role).toBe(role);
  });

  test("app roles declared via EXT_ASSIGNABLE_ROLE follow their assignableFrom", async () => {
    const result = await stack.http.writeOk<{ role: string }>(
      AuthHandlers.inviteCreate,
      { email: "property-manager@example.com", role: "PropertyManager" },
      aliceSession(),
    );
    expect(result.role).toBe("PropertyManager");

    const err = await stack.http.writeErr(
      AuthHandlers.inviteCreate,
      { email: "auditor@example.com", role: "Auditor" },
      aliceSession(),
    );
    expect(err.details).toMatchObject({ reason: "unassignable_membership_role", role: "Auditor" });

    const undeclared = await stack.http.writeErr(
      AuthHandlers.inviteCreate,
      { email: "undeclared@example.com", role: "Undeclared" },
      aliceSession(),
    );
    expect(undeclared.details).toMatchObject({ reason: "unassignable_membership_role" });
  });
});

// canAssignRole further restricts ranked roles after the default elevation
// guard — a separate stack mounts the invite feature WITH the hook.
describe("invite-create role-hierarchy gate (opt-in canAssignRole)", () => {
  let gateAliceId: string;
  let gateTenantId: TenantId;
  const gateTransport = createInMemoryTransport();

  function gateAliceSession(roles: string[] = ["TenantAdmin"]): SessionUser {
    return { id: gateAliceId, tenantId: gateTenantId, roles };
  }

  const gateStack = setupTestStackForSuite(() => ({
    features: [
      ...identityFeatures(),
      ...mailFeatures(gateTransport),
      createAuthEmailPasswordFeature({
        invite: {
          tokenTtlMinutes: 60,
          appUrl: APP_ACCEPT_URL,
          // Custom app policy: only TenantAdmin with special flag may grant "Admin"
          canAssignRole: (inviterRoles, targetRole) =>
            targetRole !== "Admin" || inviterRoles.includes("SpecialAdmin"),
        },
      }),
    ],
    extraContext: deliveryContext,
    authConfig: AUTH_CONFIG,
  }));

  beforeAll(async () => {
    await seedAuthMailTemplates(gateStack);

    gateTenantId = newTenantId();
    await seedTenant(gateStack.db, {
      id: gateTenantId,
      key: `tenant-gate-${gateTenantId.slice(0, 8)}`,
      name: "Tenant Gate",
    });
    ({ id: gateAliceId } = await seedUser(gateStack.db, {
      email: "gate-alice@example.com",
      displayName: "Gate Alice",
      passwordHash: await hashPassword("gate-alice-pw-1234"),
      emailVerified: true,
    }));
    await seedTenantMembership(gateStack.db, {
      userId: gateAliceId,
      tenantId: gateTenantId,
      roles: ["TenantAdmin"],
    });
  });

  // TenantAdmin clears the handler's access gate and the default elevation guard
  // for "Admin"; only the hook (requires SpecialAdmin) blocks it.
  test("canAssignRole → false blocks invite-create with a role-hierarchy error, no invitation persisted", async () => {
    const err = await gateStack.http.writeErr(
      AuthHandlers.inviteCreate,
      { email: "blocked-target@example.com", role: "Admin" },
      gateAliceSession(),
    );
    expect(err.details).toMatchObject({ reason: "unassignable_membership_role", role: "Admin" });
    const rows = await selectMany(gateStack.db, tenantInvitationsTable, {
      email: "blocked-target@example.com",
    });
    expect(rows).toHaveLength(0);
    expect(gateTransport.sent).toHaveLength(0);
  });

  test("canAssignRole → true allows invite-create through", async () => {
    const result = await gateStack.http.writeOk<{ role: string }>(
      AuthHandlers.inviteCreate,
      { email: "allowed-target@example.com", role: "Admin" },
      gateAliceSession(["TenantAdmin", "SpecialAdmin"]),
    );
    expect(result.role).toBe("Admin");
  });
});
