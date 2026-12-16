// Session-issuing routes other than /auth/login must run the same MFA gate:
// switch-tenant into a tenant where the user holds an admin role, and the
// first session of invite-signup-complete and signup-confirm. Real HTTP through setupTestStack
// under requiredPolicy "admins".

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { configureEntityFieldEncryption, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  createLateBoundHolder,
  createTestEnvelopeCipher,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  resetEventStore,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { mfaStatusCheckerFromFeature } from "../../auth-mfa/feature-exports.ts";
import { base32Decode } from "../../auth-mfa/index.ts";
import { userMfaEntity } from "../../auth-mfa/schema/user-mfa.ts";
import { userMfaEmailEntity } from "../../auth-mfa/schema/user-mfa-email.ts";
import { currentTotpCode } from "../../auth-mfa/totp.ts";
import { AuthMfaHandlers } from "../../auth-mfa/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../../sessions/testing.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantInvitationEntity, tenantInvitationsTable } from "../../tenant/invitation-table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { setMembershipRolesViaEventStore } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { INITIAL_SIGNUP_ROLES, seedUser } from "../seeding.ts";
import { AuthErrors, AuthHandlers, AuthQueries } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const PASSWORD = "mfa-gates-pw-1234";
const emailTransport = createInMemoryTransport();
let stack: TestStack;
let tenantA: TenantId;
let tenantB: TenantId;
let failNextMfaCheck = false;
const sessionCallbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
const session = sessionCallbacksFromLateBound(sessionCallbacks).asAuthConfig();

async function withSession(user: SessionUser): Promise<SessionUser> {
  const { sessionCreator } = session;
  if (!sessionCreator) throw new Error("no session creator wired");
  return withMintedSession(sessionCreator, user);
}

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: "test-mfa-setup-token-secret-at-least-32-bytes!!",
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
    requiredPolicy: "admins",
  });
  const realMfaStatusChecker = mfaStatusCheckerFromFeature(authMfaFeature);
  if (!realMfaStatusChecker) throw new Error("auth-mfa feature exposes no status checker");
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      authMfaFeature,
      createAuthEmailPasswordFeature({
        invite: { tokenTtlMinutes: 60, appUrl: "https://app.example.com/invite/accept" },
        signup: { tokenTtlMinutes: 60, appUrl: "https://app.example.com/signup/complete" },
        passwordReset: {
          hmacSecret: "test-reset-hmac-secret-at-least-32-bytes-long!!",
          tokenTtlMinutes: 15,
          appUrl: "https://app.example.com/reset",
        },
        mfaStatusChecker: async (ctx, userId, tenantId, roles, signInMethod, purpose) => {
          if (failNextMfaCheck) {
            failNextMfaCheck = false;
            throw new Error("mfa status backend unavailable");
          }
          return realMfaStatusChecker(ctx, userId, tenantId, roles, signInMethod, purpose);
        },
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    }),
    authConfig: {
      ...session,
      postAuthLanding: (args) =>
        args.flow === "signup" ? `/landing/${args.tenantKey}/${args.roles.join(",")}` : undefined,
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      mfaVerifyHandler: AuthMfaHandlers.verify,
      mfaPreauthEnableStartHandler: AuthMfaHandlers.enableStartPreauth,
      mfaPreauthConfirmHandler: AuthMfaHandlers.enableConfirmPreauth,
      switchTenantMfaGateHandler: AuthHandlers.switchTenantMfaGate,
      invite: {
        acceptHandler: AuthHandlers.inviteAccept,
        acceptWithLoginHandler: AuthHandlers.inviteAcceptWithLogin,
        signupCompleteHandler: AuthHandlers.inviteSignupComplete,
        infoHandler: AuthQueries.inviteInfo,
      },
      signup: {
        requestHandler: AuthHandlers.signupRequest,
        confirmHandler: AuthHandlers.signupConfirm,
      },
      passwordReset: {
        requestHandler: AuthHandlers.requestPasswordReset,
        confirmHandler: AuthHandlers.resetPassword,
      },
      loginErrorStatusMap: {
        [AuthErrors.invalidCredentials]: 401,
        [AuthErrors.noMembership]: 403,
      },
    },
  });
  sessionCallbacks.set(createSessionCallbacks({ db: stack.db }));
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantInvitationEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetEventStore(stack, [
    userTable,
    tenantMembershipsTable,
    tenantInvitationsTable,
    tenantTable,
    userSessionTable,
    userMfaEntity.table,
  ]);
  failNextMfaCheck = false;
  emailTransport.sent.length = 0;
  await stack.redis.flushNamespace();
  tenantA = crypto.randomUUID() as TenantId;
  tenantB = crypto.randomUUID() as TenantId;
  await seedTenant(stack.db, { id: tenantA, key: `a-${tenantA.slice(0, 8)}`, name: "A" });
  await seedTenant(stack.db, { id: tenantB, key: `b-${tenantB.slice(0, 8)}`, name: "B" });
});

async function authedRaw(user: SessionUser, path: string, body: unknown): Promise<Response> {
  const token = await stack.jwt.sign(await withSession(user));
  return stack.http.raw("POST", path, body, { Authorization: `Bearer ${token}` });
}

// Member in tenant A, admin in tenant B.
async function seedMemberInAAdminInB(email: string): Promise<string> {
  const { id } = await seedUser(stack.db, {
    email,
    displayName: "Dual",
    passwordHash: await hashPassword(PASSWORD),
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: tenantA, roles: ["User"] });
  await seedTenantMembership(stack.db, { userId: id, tenantId: tenantB, roles: ["Admin"] });
  return id;
}

describe("switch-tenant runs the login's MFA gate", () => {
  test("an unenrolled user switching into a tenant where they are admin gets the setup step, no session", async () => {
    const id = await seedMemberInAAdminInB("dual-unenrolled@example.com");

    const res = await authedRaw(
      { id, tenantId: tenantA, roles: ["User"] },
      "/api/auth/switch-tenant",
      {
        tenantId: tenantB,
      },
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mfaSetupRequired).toBe(true);
    expect(typeof body.preauthSetupToken).toBe("string");
    expect(body.token).toBeUndefined();
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("an enrolled user switching into the admin tenant must answer the MFA challenge", async () => {
    const id = await seedMemberInAAdminInB("dual-enrolled@example.com");
    const inA: SessionUser = { id, tenantId: tenantA, roles: ["User"] };
    // Factors are per tenant: the one that gates tenant B has to be enrolled there.
    const inB: SessionUser = { id, tenantId: tenantB, roles: ["Admin"] };
    const started = (await (
      await authedRaw(inB, "/api/write", {
        type: AuthMfaHandlers.enableStart,
        payload: {},
      })
    ).json()) as { data: { setupToken: string; totpSecret: string } };
    const secret = started.data.totpSecret;
    const confirmed = await authedRaw(inB, "/api/write", {
      type: AuthMfaHandlers.enableConfirm,
      payload: {
        setupToken: started.data.setupToken,
        code: currentTotpCode(base32Decode(secret)),
      },
    });
    expect(confirmed.status).toBe(200);

    const res = await authedRaw(inA, "/api/auth/switch-tenant", { tenantId: tenantB });

    const body = await res.json();
    expect(body.mfaRequired).toBe(true);
    expect(body.token).toBeUndefined();
    const verify = await stack.http.raw("POST", "/api/auth/mfa/verify", {
      challengeToken: body.challengeToken,
      code: currentTotpCode(base32Decode(secret)),
    });
    expect(verify.status).toBe(200);
    const claims = await stack.jwt.verify((await verify.json()).token);
    expect(claims.tenantId).toBe(tenantB);
    // No sign-in came before this factor: an old session must not renew itself through a switch.
    expect(claims.auth_time).toBeUndefined();
  });

  test("switching into a tenant where the user is only a member still mints the session directly", async () => {
    const id = await seedMemberInAAdminInB("dual-member@example.com");

    const res = await authedRaw(
      { id, tenantId: tenantB, roles: ["Admin"] },
      "/api/auth/switch-tenant",
      { tenantId: tenantA },
    );

    expect(res.status).toBe(200);
    expect(typeof (await res.json()).token).toBe("string");
  });
});

async function enroll(preauthSetupToken: string): Promise<Record<string, unknown>> {
  const started = await stack.http.raw("POST", "/api/auth/mfa/preauth-enable-start", {
    preauthSetupToken,
    accountLabel: "me",
  });
  expect(started.status).toBe(200);
  const { setupToken, otpauthUri } = await started.json();
  const secret = new URL(otpauthUri).searchParams.get("secret") ?? "";
  const confirmed = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
    setupToken,
    code: currentTotpCode(base32Decode(secret)),
  });
  expect(confirmed.status).toBe(200);
  return { ...(await stack.jwt.verify((await confirmed.json()).token)) };
}

describe("enrolling a factor on the way in", () => {
  test("after a tenant switch the new session does not count as freshly signed in", async () => {
    const id = await seedMemberInAAdminInB("switch-enroll@example.com");
    const switched = await authedRaw(
      { id, tenantId: tenantA, roles: ["User"] },
      "/api/auth/switch-tenant",
      { tenantId: tenantB },
    );

    const claims = await enroll((await switched.json()).preauthSetupToken);

    expect(claims["tenantId"]).toBe(tenantB);
    expect(claims["auth_time"]).toBeUndefined();
  });

  test("after the password the new session is fresh and knows the way", async () => {
    const { id } = await seedUser(stack.db, {
      email: "login-enroll@example.com",
      displayName: "Admin",
      passwordHash: await hashPassword(PASSWORD),
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId: id, tenantId: tenantA, roles: ["Admin"] });
    const login = await stack.http.raw("POST", "/api/auth/login", {
      email: "login-enroll@example.com",
      password: PASSWORD,
    });

    const claims = await enroll((await login.json()).preauthSetupToken);

    expect(Number(claims["auth_time"])).toBeGreaterThan(Date.now() / 1000 - 60);
    expect(claims["sign_in_method"]).toBe("password");
  });
});

describe("renewing a device session runs the login's MFA gate", () => {
  async function seedMember(email: string, roles: readonly string[]): Promise<string> {
    const { id } = await seedUser(stack.db, {
      email,
      displayName: "Phone",
      passwordHash: await hashPassword(PASSWORD),
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId: id, tenantId: tenantA, roles: [...roles] });
    return id;
  }

  async function login(email: string): Promise<Record<string, string>> {
    return (await stack.http.raw("POST", "/api/auth/login", { email, password: PASSWORD })).json();
  }

  async function deviceOf(token: string): Promise<{ sessionId: string; deviceSecret: string }> {
    const issued = await stack.http.raw(
      "POST",
      "/api/auth/session/device",
      {},
      { Authorization: `Bearer ${token}` },
    );
    expect(issued.status).toBe(200);
    const sessionId = String((await stack.jwt.verify(token)).jti);
    return { sessionId, deviceSecret: (await issued.json()).deviceSecret };
  }

  const renew = (device: object): Promise<Response> =>
    stack.http.raw("POST", "/api/auth/session/renew", device);

  test("a role that demands a factor, granted without ending sessions, refuses the renewal", async () => {
    const id = await seedMember("phone-promoted@example.com", ["User"]);
    const device = await deviceOf((await login("phone-promoted@example.com"))["token"] ?? "");
    const before = await renew(device);
    expect(before.status).toBe(200);
    const { deviceSecret } = await before.json();

    await setMembershipRolesViaEventStore(stack.db, {
      userId: id,
      tenantId: tenantA,
      roles: ["User", "Admin"],
    });
    const after = await renew({ ...device, deviceSecret });

    expect(after.status).toBe(401);
    const body = await after.json();
    expect(body.error).toBe("device_session_invalid");
    expect(body.token).toBeUndefined();
  });

  test("an enrolled admin keeps renewing without a new challenge", async () => {
    const email = "phone-enrolled@example.com";
    await seedMember(email, ["Admin"]);
    const started = await stack.http.raw("POST", "/api/auth/mfa/preauth-enable-start", {
      preauthSetupToken: (await login(email))["preauthSetupToken"],
      accountLabel: "me",
    });
    const { setupToken, otpauthUri } = await started.json();
    const secret = new URL(otpauthUri).searchParams.get("secret") ?? "";
    const confirmed = await stack.http.raw("POST", "/api/auth/mfa/preauth-confirm", {
      setupToken,
      code: currentTotpCode(base32Decode(secret)),
    });

    const renewed = await renew(await deviceOf((await confirmed.json()).token));

    expect(renewed.status).toBe(200);
    expect((await renewed.json()).user.roles).toContain("Admin");
  });

  test("a passkey sign-in keeps renewing in a role that demands a factor", async () => {
    const id = await seedMember("phone-passkey@example.com", ["Admin"]);
    const token = await stack.jwt.sign(
      await withSession({
        id,
        tenantId: tenantA,
        roles: ["Admin"],
        signedInAt: Math.floor(Date.now() / 1000),
        signInMethod: "passkey",
      }),
    );

    const renewed = await renew(await deviceOf(token));

    expect(renewed.status).toBe(200);
  });

  test("a failing check is a server error, and the same secret renews afterwards", async () => {
    const email = "phone-retry@example.com";
    await seedMember(email, ["User"]);
    const device = await deviceOf((await login(email))["token"] ?? "");
    failNextMfaCheck = true;

    const failed = await renew(device);
    const retried = await renew(device);

    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect(retried.status).toBe(200);
  });
});

describe("switch-tenant gate boundaries", () => {
  test("the gate handler is not callable through /api/write by a signed-in user", async () => {
    const id = await seedMemberInAAdminInB("dual-direct@example.com");

    const res = await authedRaw({ id, tenantId: tenantA, roles: ["User"] }, "/api/write", {
      type: AuthHandlers.switchTenantMfaGate,
      payload: { userId: id, tenantId: tenantB },
    });

    expect(res.status).toBe(403);
    expect((await res.json()).challengeToken).toBeUndefined();
  });

  test("switching into a tenant without membership fails and yields no token", async () => {
    const id = await seedMemberInAAdminInB("dual-nomember@example.com");
    const tenantC = crypto.randomUUID() as TenantId;
    await seedTenant(stack.db, { id: tenantC, key: `c-${tenantC.slice(0, 8)}`, name: "C" });

    const res = await authedRaw(
      { id, tenantId: tenantA, roles: ["User"] },
      "/api/auth/switch-tenant",
      {
        tenantId: tenantC,
      },
    );

    expect(res.status).toBeGreaterThanOrEqual(400);
    const body = await res.json();
    expect(body.token).toBeUndefined();
    expect(body.challengeToken).toBeUndefined();
    expect(body.preauthSetupToken).toBeUndefined();
  });
});

describe("invite-signup-complete runs the login's MFA gate", () => {
  async function inviteToken(email: string, role: string): Promise<string> {
    const { id: inviterId } = await seedUser(stack.db, {
      email: `inviter-${role}@example.com`,
      displayName: "Inviter",
      passwordHash: await hashPassword(PASSWORD),
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, {
      userId: inviterId,
      tenantId: tenantA,
      roles: ["Admin"],
    });
    await stack.http.writeOk(
      AuthHandlers.inviteCreate,
      { email, role },
      await withSession({ id: inviterId, tenantId: tenantA, roles: ["Admin"] }),
    );
    const sent = emailTransport.sent.at(-1);
    const token = sent?.text?.match(/[?&]token=([^&"'<\s\]]+)/)?.[1];
    if (token === undefined) throw new Error("invite-create sent no token mail");
    return decodeURIComponent(token);
  }

  function completeInvite(token: string): Promise<Response> {
    return stack.http.raw("POST", "/api/auth/invite-signup-complete", {
      token,
      password: "invitee-new-pw-1234",
    });
  }

  async function inviteAndComplete(email: string, role: string): Promise<Response> {
    return completeInvite(await inviteToken(email, role));
  }

  test("an admin invitation creates the account but answers with the MFA setup step, no session", async () => {
    const res = await inviteAndComplete("new-admin@example.com", "Admin");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mfaSetupRequired).toBe(true);
    expect(body.token).toBeUndefined();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await selectMany(stack.db, userTable, { email: "new-admin@example.com" })).toHaveLength(
      1,
    );
  });

  test("accepting with the password and enrolling a factor counts as a fresh sign-in", async () => {
    const email = "existing-invitee@example.com";
    await seedUser(stack.db, {
      email,
      displayName: "Invitee",
      passwordHash: await hashPassword(PASSWORD),
      emailVerified: true,
    });
    const accepted = await stack.http.raw("POST", "/api/auth/invite-accept-with-login", {
      token: await inviteToken(email, "Admin"),
      email,
      password: PASSWORD,
    });

    const claims = await enroll((await accepted.json()).preauthSetupToken);

    expect(Number(claims["auth_time"])).toBeGreaterThan(Date.now() / 1000 - 60);
    expect(claims["sign_in_method"]).toBe("password");
  });

  test("a throwing MFA check leaves the invite link retryable", async () => {
    const email = "retry-invitee@example.com";
    const token = await inviteToken(email, "Admin");
    failNextMfaCheck = true;

    const failed = await completeInvite(token);
    const retried = await completeInvite(token);

    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect(retried.status).toBe(200);
    expect((await retried.json()).mfaSetupRequired).toBe(true);
    const users = await selectMany(stack.db, userTable, { email });
    expect(users).toHaveLength(1);
    const memberships = await selectMany(stack.db, tenantMembershipsTable, {
      userId: users[0]?.["id"],
      tenantId: tenantA,
    });
    expect(memberships).toHaveLength(1);
  });

  test("a member invitation still gets its session directly", async () => {
    const res = await inviteAndComplete("new-member@example.com", "User");

    expect(res.status).toBe(200);
    expect(typeof (await res.json()).token).toBe("string");
  });
});

describe("signup-confirm runs the login's MFA gate", () => {
  async function requestSignupToken(email: string): Promise<string> {
    emailTransport.sent.length = 0;
    const res = await stack.http.raw(
      "POST",
      "/api/auth/signup-request",
      { email },
      { "x-forwarded-for": email },
    );
    expect(res.status).toBe(200);
    const token = emailTransport.sent.at(-1)?.text?.match(/[?&]token=([^&"'<\s\]]+)/)?.[1];
    if (token === undefined) throw new Error("signup-request sent no token mail");
    return decodeURIComponent(token);
  }

  test("signup-confirm creates the account but answers with the MFA setup step, no session", async () => {
    const email = "new-signup@example.com";
    const password = "signup-new-pw-1234";
    const token = await requestSignupToken(email);

    const res = await stack.http.raw("POST", "/api/auth/signup-confirm", { token, password });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mfaSetupRequired).toBe(true);
    expect(typeof body.preauthSetupToken).toBe("string");
    expect(body.token).toBeUndefined();
    expect(res.headers.get("set-cookie")).toBeNull();
    const users = await selectMany(stack.db, userTable, { email });
    expect(users).toHaveLength(1);

    // Same landing a signup without the MFA gate would have returned.
    const [membership] = await selectMany(stack.db, tenantMembershipsTable, {
      userId: users[0]?.["id"],
    });
    const [tenant] = await selectMany(stack.db, tenantTable, { id: membership?.["tenantId"] });
    expect(tenant?.["key"]).toBeString();
    expect(body.landingPath).toBe(`/landing/${tenant?.["key"]}/${INITIAL_SIGNUP_ROLES.join(",")}`);

    const login = await stack.http.raw("POST", "/api/auth/login", { email, password });
    expect(login.status).toBe(200);
    const loginBody = await login.json();
    expect(loginBody.mfaSetupRequired).toBe(true);
    expect(loginBody.token).toBeUndefined();
  });

  test("a throwing MFA check leaves the signup link retryable", async () => {
    const email = "retry-signup@example.com";
    const password = "signup-new-pw-1234";
    const token = await requestSignupToken(email);
    failNextMfaCheck = true;

    const failed = await stack.http.raw("POST", "/api/auth/signup-confirm", { token, password });
    const retried = await stack.http.raw("POST", "/api/auth/signup-confirm", { token, password });

    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect(retried.status).toBe(200);
    expect((await retried.json()).mfaSetupRequired).toBe(true);
    const users = await selectMany(stack.db, userTable, { email });
    expect(users).toHaveLength(1);
    const memberships = await selectMany(stack.db, tenantMembershipsTable, {
      userId: users[0]?.["id"],
    });
    expect(memberships).toHaveLength(1);
  });

  test("a signed-in user cannot call the signup-confirm handler through /api/write", async () => {
    const email = "write-bypass@example.com";
    const token = await requestSignupToken(email);
    const id = await seedMemberInAAdminInB("signed-in-caller@example.com");

    const res = await authedRaw({ id, tenantId: tenantA, roles: ["User"] }, "/api/write", {
      type: AuthHandlers.signupConfirm,
      payload: { token, password: "signup-new-pw-1234" },
    });

    expect(res.status).toBe(403);
    expect(await selectMany(stack.db, userTable, { email })).toHaveLength(0);
  });

  test("an unauthenticated caller cannot reach the signup-confirm handler through /api/write", async () => {
    const email = "anon-write-bypass@example.com";
    const token = await requestSignupToken(email);

    const res = await stack.http.raw("POST", "/api/write", {
      type: AuthHandlers.signupConfirm,
      payload: { token, password: "signup-new-pw-1234" },
    });

    expect(res.status).toBe(401);
    expect(await selectMany(stack.db, userTable, { email })).toHaveLength(0);
  });
});

describe("password reset and anonymous auth edges", () => {
  async function seedEnrolledAdmin(email: string): Promise<{ id: string; secret: string }> {
    const { id } = await seedUser(stack.db, {
      email,
      displayName: "Reset Admin",
      passwordHash: await hashPassword(PASSWORD),
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId: id, tenantId: tenantA, roles: ["Admin"] });
    const admin: SessionUser = { id, tenantId: tenantA, roles: ["Admin"] };
    const started = (await (
      await authedRaw(admin, "/api/write", { type: AuthMfaHandlers.enableStart, payload: {} })
    ).json()) as { data: { setupToken: string; totpSecret: string } };
    const confirmed = await authedRaw(admin, "/api/write", {
      type: AuthMfaHandlers.enableConfirm,
      payload: {
        setupToken: started.data.setupToken,
        code: currentTotpCode(base32Decode(started.data.totpSecret)),
      },
    });
    expect(confirmed.status).toBe(200);
    return { id, secret: started.data.totpSecret };
  }

  test("a mailed password reset neither mints a session nor lets the next login skip MFA", async () => {
    const email = "reset-enrolled-admin@example.com";
    const newPassword = "after-reset-pw-5678";
    await seedEnrolledAdmin(email);

    emailTransport.sent.length = 0;
    const requested = await stack.http.raw("POST", "/api/auth/request-password-reset", { email });
    expect(requested.status).toBe(200);
    const token = emailTransport.sent.at(-1)?.text?.match(/[?&]token=([^&"'<\s\]]+)/)?.[1];
    if (token === undefined) throw new Error("request-password-reset sent no token mail");

    const reset = await stack.http.raw("POST", "/api/auth/reset-password", {
      token: decodeURIComponent(token),
      newPassword,
    });
    expect(reset.status).toBe(200);
    const resetBody = await reset.json();
    expect(resetBody.token).toBeUndefined();
    expect(reset.headers.get("set-cookie")).toBeNull();

    const login = await stack.http.raw("POST", "/api/auth/login", { email, password: newPassword });
    expect(login.status).toBe(200);
    const loginBody = await login.json();
    expect(loginBody.mfaRequired).toBe(true);
    expect(typeof loginBody.challengeToken).toBe("string");
    expect(loginBody.token).toBeUndefined();
    expect(login.headers.get("set-cookie")).toBeNull();
  });

  test("signup-request and request-password-reset answer identically for a registered and an unknown address", async () => {
    await seedEnrolledAdmin("registered-probe@example.com");

    async function probe(path: string, email: string): Promise<{ status: number; body: unknown }> {
      const res = await stack.http.raw("POST", path, { email }, { "x-forwarded-for": email });
      return { status: res.status, body: await res.json() };
    }

    for (const path of ["/api/auth/signup-request", "/api/auth/request-password-reset"]) {
      const known = await probe(path, "registered-probe@example.com");
      const unknown = await probe(path, "never-registered-probe@example.com");
      expect({ path, ...known }).toEqual({ path, ...unknown });
      expect(known.status).toBe(200);
    }
  });
});
