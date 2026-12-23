// Every route that hands out a session has to ask for the second factor like the login does.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createLateBoundHolder, expectSuccess } from "@cosmicdrift/kumiko-testing/helpers";
import {
  type AccountOptions,
  PASSWORD,
  postAnonymously,
  storedAccount,
  storedTenant,
} from "../../__tests__/account-stage.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import {
  confirmationOf,
  MFA_OPTIONS,
  requiredPolicy,
  secretOf,
  type TotpStart,
} from "../../auth-mfa/__tests__/mfa-stage.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { mfaStatusCheckerFromFeature } from "../../auth-mfa/feature-exports.ts";
import { verifyMfaPreauthSetupToken } from "../../auth-mfa/mfa-preauth-setup-token.ts";
import { currentTotpCode } from "../../auth-mfa/totp.ts";
import { AuthMfaHandlers } from "../../auth-mfa/web/constants.ts";
import { ConfigHandlers } from "../../config/index.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../../sessions/testing.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership, setMembershipRolesViaEventStore } from "../../tenant/testing.ts";
import { userTable } from "../../user/schema/user.ts";
import { INITIAL_SIGNUP_ROLES } from "../seeding.ts";
import { AuthHandlers, AuthQueries } from "../web/constants.ts";
import { answerOf, authStackForSuite, bearer, unusedEmail } from "./auth-stage.ts";

const NEW_PASSWORD = "another-horse-battery-2026";
const mfaFeature = createAuthMfaFeature({ ...MFA_OPTIONS, requiredPolicy: "admins" });
const checkMfaStatus = mfaStatusCheckerFromFeature(mfaFeature);
let nextCheckFails = false;
const sessions = createLateBoundHolder<SessionCallbacks>("session-callbacks");

const { stack, login, mailedToken } = authStackForSuite({
  mails: true,
  features: [createAuthFoundationFeature(), createSessionsFeature(), mfaFeature],
  auth: {
    invite: { tokenTtlMinutes: 60, appUrl: "https://app.example.com/invite/accept" },
    signup: { tokenTtlMinutes: 60, appUrl: "https://app.example.com/signup/complete" },
    passwordReset: {
      hmacSecret: "test-reset-hmac-secret-at-least-32-bytes-long!!",
      tokenTtlMinutes: 15,
      appUrl: "https://app.example.com/reset",
    },
    mfaStatusChecker: async (...check) => {
      if (!checkMfaStatus) throw new Error("auth-mfa feature exposes no status checker");
      if (!nextCheckFails) return checkMfaStatus(...check);
      nextCheckFails = false;
      throw new Error("mfa status backend unavailable");
    },
  },
  authConfig: {
    ...sessionCallbacksFromLateBound(sessions).asAuthConfig(),
    postAuthLanding: (args) =>
      `/landing/${args.flow === "signup" ? args.tenantKey : args.flow}/${args.roles.join(",")}`,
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
  },
});

beforeAll(() => sessions.set(createSessionCallbacks({ db: stack.db })));
beforeEach(() => {
  nextCheckFails = false;
});

type HandedOut = {
  readonly answer: string;
  readonly tokens: string[];
  readonly cookies: boolean;
  readonly mfaRequired?: boolean;
  readonly mfaSetupRequired?: boolean;
};
/** What an answer hands out: the marked step, each token with its type, and cookies. */
async function handedOut(response: Response): Promise<HandedOut> {
  const answer = await answerOf(response);
  const body = await response.clone().json();
  const tokens = ["token", "challengeToken", "preauthSetupToken"]
    .filter((name) => body[name] !== undefined)
    .map((name) => `${typeof body[name]} ${name}`);
  const { mfaRequired, mfaSetupRequired } = body;
  return {
    answer,
    mfaRequired,
    mfaSetupRequired,
    tokens,
    cookies: response.headers.has("set-cookie"),
  };
}
const NOTHING = { answer: "200", tokens: [], cookies: false };
const SETUP_STEP = { ...NOTHING, mfaSetupRequired: true, tokens: ["string preauthSetupToken"] };
const CHALLENGE = { ...NOTHING, mfaRequired: true, tokens: ["string challengeToken"] };
const SESSION = { answer: "200", tokens: ["string token"], cookies: true };

const post = (path: string, payload: object) =>
  postAnonymously(stack, `/api/auth/${path}`, payload);

const tokenOf = async (user: SessionUser) =>
  stack.jwt.sign(await withMintedSession(sessions.get().sessionCreator, user));

const switchFrom = async (user: SessionUser, tenantId: TenantId) =>
  stack.http.raw("POST", "/api/auth/switch-tenant", { tenantId }, bearer(await tokenOf(user)));

const accountIn = async (options?: AccountOptions) =>
  storedAccount(stack, { tenants: [await storedTenant(stack)], ...options });

/** One account, as a member of its first tenant and as an admin of its second. */
async function memberAndAdmin() {
  const member = await accountIn();
  const admin = { ...member, tenantId: await storedTenant(stack), roles: ["Admin"] };
  await seedTenantMembership(stack.db, { ...admin, userId: admin.id });
  return { member, admin };
}

/** Factors are per tenant: this enrolls one in the tenant of `user`. */
async function enrolledSecret(user: SessionUser): Promise<Buffer> {
  const start = await stack.http.writeOk<TotpStart>(AuthMfaHandlers.enableStart, {}, user);
  await stack.http.writeOk(AuthMfaHandlers.enableConfirm, confirmationOf(start), user);
  return secretOf(start);
}

/** Takes the setup step an answer asks for; the session comes out of it. */
async function enrollAfter(response: Response) {
  const { preauthSetupToken } = await response.json();
  const step = { preauthSetupToken, accountLabel: "me" };
  const started = await post("mfa/preauth-enable-start", step);
  expect(started.status).toBe(200);
  const confirmed = await post("mfa/preauth-confirm", confirmationOf(await started.json()));
  expect(confirmed.status).toBe(200);
  const { isSuccess, token, landingPath } = await confirmed.json();
  expect(isSuccess).toBe(true);
  return { token, landingPath, claims: await stack.jwt.verify(token) };
}

function expectFreshPasswordSignIn(claims: { auth_time?: number; sign_in_method?: string }) {
  expect(Number(claims.auth_time)).toBeGreaterThan(Date.now() / 1000 - 60);
  expect(claims.sign_in_method).toBe("password");
}

const usersWith = (email: string) => selectMany(stack.db, userTable, { email });
const membershipsOf = async (email: string) => {
  const users = await usersWith(email);
  expect(users).toHaveLength(1);
  return selectMany(stack.db, tenantMembershipsTable, { userId: users[0]?.["id"] });
};

describe("a login without the factor that the tenant demands of everyone", () => {
  test.each([
    ["with", "de-DE"],
    ["without", undefined],
  ])("leads through the setup to a session, %s a stored locale", async (_case, locale) => {
    const account = await accountIn({ locale });
    const { id: userId, tenantId, email } = account;
    const system = createSystemUser(tenantId);
    const policy = requiredPolicy("all");
    expectSuccess(await stack.dispatcher.write(ConfigHandlers.set, policy, system));

    const response = await login(email);

    expect(await handedOut(response)).toEqual(SETUP_STEP);
    const { isSuccess, preauthSetupToken } = await response.clone().json();
    expect(isSuccess).toBe(true);
    const secret = MFA_OPTIONS.challengeTokenSecret;
    expect(verifyMfaPreauthSetupToken(preauthSetupToken, secret)).toEqual({
      ok: true,
      payload: { userId, tenantId, signInMethod: "password" },
      expiresAtMs: expect.any(Number),
      issuedAtMs: expect.any(Number),
    });
    const { claims, landingPath } = await enrollAfter(response);
    expect(claims.locale).toBe(locale);
    expect(landingPath).toBe("/landing/login/User");
  });

  test("counts as fresh once the factor is enrolled", async () => {
    const { email } = await accountIn({ roles: ["Admin"] });
    expectFreshPasswordSignIn((await enrollAfter(await login(email))).claims);
  });
});

describe("a tenant switch", () => {
  // An old session must not renew itself through a switch: no sign-in came before the factor.
  test("to an admin role without a factor asks for the setup and is not fresh", async () => {
    const { member, admin } = await memberAndAdmin();
    const response = await switchFrom(member, admin.tenantId);
    expect(await handedOut(response)).toEqual(SETUP_STEP);
    const { claims } = await enrollAfter(response);
    expect(claims.tenantId).toBe(admin.tenantId);
    expect(claims.auth_time).toBeUndefined();
  });

  test("to an admin role with a factor asks for it and does not count as fresh", async () => {
    const { member, admin } = await memberAndAdmin();
    const secret = await enrolledSecret(admin);

    const response = await switchFrom(member, admin.tenantId);

    expect(await handedOut(response)).toEqual(CHALLENGE);
    const { challengeToken } = await response.json();
    const answer = { challengeToken, code: currentTotpCode(secret) };
    const verified = await post("mfa/verify", answer);
    expect(verified.status).toBe(200);
    const claims = await stack.jwt.verify((await verified.json()).token);
    expect(claims.tenantId).toBe(admin.tenantId);
    expect(claims.auth_time).toBeUndefined();
  });

  test("to a member role gives the session directly", async () => {
    const { member, admin } = await memberAndAdmin();
    expect(await handedOut(await switchFrom(admin, member.tenantId))).toEqual(SESSION);
  });

  test("to a foreign tenant hands out nothing", async () => {
    const { member } = await memberAndAdmin();
    const response = await switchFrom(member, await storedTenant(stack));
    expect(await handedOut(response)).toEqual({ ...NOTHING, answer: "403 not_a_member" });
  });

  test("cannot be prepared by calling its gate directly", async () => {
    const { member, admin } = await memberAndAdmin();
    const payload = { userId: member.id, tenantId: admin.tenantId };
    const response = await stack.http.write(AuthHandlers.switchTenantMfaGate, payload, member);
    expect(await handedOut(response)).toEqual({ ...NOTHING, answer: "403 access_denied" });
  });
});

describe("renewing the session of a device", () => {
  async function deviceOf(token: string) {
    const issued = await stack.http.raw("POST", "/api/auth/session/device", {}, bearer(token));
    expect(issued.status).toBe(200);
    const { jti: sessionId } = await stack.jwt.verify(token);
    return { sessionId, deviceSecret: (await issued.json()).deviceSecret };
  }
  const renew = (device: object) => post("session/renew", device);
  const deviceAfter = async (response: Response) => deviceOf((await response.json()).token);

  test("ends when the user gets a role that demands a factor", async () => {
    const { id: userId, tenantId, email } = await accountIn();
    const device = await deviceAfter(await login(email));
    const before = await renew(device);
    expect(before.status).toBe(200);
    const { deviceSecret } = await before.json();

    const roles = ["User", "Admin"];
    await setMembershipRolesViaEventStore(stack.db, { userId, tenantId, roles });

    const after = await handedOut(await renew({ ...device, deviceSecret }));
    expect(after).toMatchObject({ answer: "401 device_session_invalid", tokens: [] });
  });

  test("goes on for an admin who has a factor", async () => {
    const { email } = await accountIn({ roles: ["Admin"] });
    const { token } = await enrollAfter(await login(email));
    const renewed = await renew(await deviceOf(token));
    expect(renewed.status).toBe(200);
    expect((await renewed.json()).user.roles).toContain("Admin");
  });

  test("goes on for an admin who signed in with a passkey", async () => {
    const admin = await accountIn({ roles: ["Admin"] });
    const signedInAt = Math.floor(Date.now() / 1000);
    const token = await tokenOf({ ...admin, signedInAt, signInMethod: "passkey" });
    expect((await renew(await deviceOf(token))).status).toBe(200);
  });

  test("works with the same secret after a failed check", async () => {
    const device = await deviceAfter(await login((await accountIn()).email));
    nextCheckFails = true;
    expect(await answerOf(await renew(device))).toBe("500 internal_error");
    expect((await renew(device)).status).toBe(200);
  });
});

/** The link of an invitation into a new tenant. */
async function invitationFor(email: string, role = "Admin"): Promise<string> {
  const inviter = await accountIn({ roles: ["Admin"] });
  await stack.http.writeOk(AuthHandlers.inviteCreate, { email, role }, inviter);
  return mailedToken();
}
async function signupFor(email: string): Promise<string> {
  expect((await post("signup-request", { email })).status).toBe(200);
  return mailedToken();
}

describe("a new account", () => {
  test.each([
    ["an invitation", "invite-signup-complete", invitationFor],
    ["a signup", "signup-confirm", signupFor],
  ])(
    "from %s as admin gets the setup step, also after a failed check",
    async (_c, path, linkFor) => {
      const email = unusedEmail();
      const completion = { token: await linkFor(email), password: NEW_PASSWORD };
      nextCheckFails = true;
      expect(await answerOf(await post(path, completion))).toBe("500 internal_error");

      expect(await handedOut(await post(path, completion))).toEqual(SETUP_STEP);

      expect(await membershipsOf(email)).toHaveLength(1);
    },
  );

  test("invited as a member gets its session directly", async () => {
    const token = await invitationFor(unusedEmail(), "User");
    const response = await post("invite-signup-complete", { token, password: NEW_PASSWORD });
    expect(await handedOut(response)).toEqual(SESSION);
  });

  test("lands on the page of its tenant, and its next login needs the setup too", async () => {
    const email = unusedEmail();
    const token = await signupFor(email);
    const response = await post("signup-confirm", { token, password: NEW_PASSWORD });
    expect(await handedOut(response)).toEqual(SETUP_STEP);

    const [membership] = await membershipsOf(email);
    const [tenant] = await selectMany(stack.db, tenantTable, { id: membership?.["tenantId"] });
    expect(tenant?.["key"]).toBeString();
    const landingPath = `/landing/${tenant?.["key"]}/${INITIAL_SIGNUP_ROLES.join(",")}`;
    expect((await response.json()).landingPath).toBe(landingPath);
    expect(await handedOut(await login(email, NEW_PASSWORD))).toEqual(SETUP_STEP);
  });

  test("cannot be confirmed through /api/write, signed in or not", async () => {
    const email = unusedEmail();
    const payload = { token: await signupFor(email), password: NEW_PASSWORD };
    const write = { type: AuthHandlers.signupConfirm, payload };
    const signedIn = await stack.http.write(write.type, payload, await accountIn());
    expect(signedIn.status).toBe(403);
    expect((await postAnonymously(stack, "/api/write", write)).status).toBe(401);
    expect(await usersWith(email)).toHaveLength(0);
  });
});

test("accepting an invitation with the password and enrolling counts as fresh", async () => {
  const { email } = await storedAccount(stack, { tenants: [] });
  const acceptance = { token: await invitationFor(email), email, password: PASSWORD };
  const accepted = await post("invite-accept-with-login", acceptance);
  expectFreshPasswordSignIn((await enrollAfter(accepted)).claims);
});

describe("a mailed password reset", () => {
  test("gives no session, and the next login still asks for the factor", async () => {
    const admin = await accountIn({ roles: ["Admin"] });
    await enrolledSecret(admin);
    expect((await post("request-password-reset", { email: admin.email })).status).toBe(200);

    const reset = { token: mailedToken(), newPassword: NEW_PASSWORD };

    expect(await handedOut(await post("reset-password", reset))).toEqual(NOTHING);
    expect(await handedOut(await login(admin.email, NEW_PASSWORD))).toEqual(CHALLENGE);
  });

  test.each(["signup-request", "request-password-reset"])(
    "and a signup do not tell registered addresses: %s",
    async (path) => {
      const admin = await accountIn({ roles: ["Admin"] });
      await enrolledSecret(admin);
      const known = await post(path, { email: admin.email });
      const unknown = await post(path, { email: unusedEmail() });
      expect([known.status, unknown.status]).toEqual([200, 200]);
      expect(await known.json()).toEqual(await unknown.json());
    },
  );
});
