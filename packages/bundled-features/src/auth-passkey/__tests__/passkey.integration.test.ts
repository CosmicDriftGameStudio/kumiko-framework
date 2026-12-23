import { beforeAll, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteErrorInfo } from "@cosmicdrift/kumiko-framework/errors";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { base32Decode } from "../../auth-mfa/base32.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { mfaVerifierFromFeature } from "../../auth-mfa/feature-exports.ts";
import { userMfaEmailTable } from "../../auth-mfa/schema/user-mfa-email.ts";
import { currentTotpCode } from "../../auth-mfa/totp.ts";
import { AuthMfaHandlers } from "../../auth-mfa/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { PatHandlers, PatQueries } from "../../personal-access-tokens/web/constants.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { credentialsChangedSince, hashPassword } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { USER_STATUS } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { createAuthPasskeyFeature } from "../feature.ts";
import { createSoftAuthenticator, type SoftAuthenticator } from "../testing.ts";
import { AuthPasskeyHandlers, AuthPasskeyQueries } from "../web/constants.ts";

const RP_ID = "example.test";
const ORIGIN = "https://login.example.test";
const FOREIGN_ORIGIN = "https://evil.example";

const emailTransport = createInMemoryTransport();

let sessionCallbacks: ReturnType<typeof createSessionCallbacks>;

type LoginOptionsData = { challengeId: string; options: { challenge: string } };
type PasskeyListData = { rows: { id: string }[] };

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher();
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: "test-mfa-setup-secret-at-least-32-bytes-long!!",
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
  });
  const mfaVerifier = mfaVerifierFromFeature(authMfaFeature);

  return {
    features: [
      ...identityFeatures(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      authMfaFeature,
      createPersonalAccessTokensFeature({
        scopes: { tokens: { label: "Tokens", read: [PatQueries.mine], write: [] } },
      }),
      createAuthPasskeyFeature({
        rpId: RP_ID,
        rpName: "Kumiko Test",
        origins: [ORIGIN],
        ...(mfaVerifier !== undefined && { mfaVerifier }),
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
      configEncryption: encryption,
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      passkey: {
        optionsHandler: AuthPasskeyHandlers.loginOptions,
        verifyHandler: AuthPasskeyHandlers.loginVerify,
      },
    },
  };
});

beforeAll(async () => {
  sessionCallbacks = createSessionCallbacks({ db: stack.db });
  await seedAuthMailTemplates(stack);
});

const passwordByUserId = new Map<string, string>();

function passwordOf(user: SessionUser): string {
  const password = passwordByUserId.get(user.id);
  if (password === undefined) throw new Error(`no seeded password for ${user.id}`);
  return password;
}

async function seedLoginableUser(
  idSeed: number,
  options: { readonly emailVerified?: boolean; readonly passwordless?: boolean } = {},
): Promise<SessionUser> {
  const user = createTestUser({ id: idSeed, roles: ["User"] });
  if (options.passwordless !== true) {
    passwordByUserId.set(user.id, `password-${idSeed}-long-enough`);
  }
  await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
    userId: user.id,
    tenantId: user.tenantId,
    roles: JSON.stringify(["User"]),
  });
  await seedRowViaEventStore(stack.db, userTable, {
    id: user.id,
    email: `passkey-${idSeed}@example.com`,
    passwordHash:
      options.passwordless === true ? null : await hashPassword(`password-${idSeed}-long-enough`),
    displayName: `Passkey User ${idSeed}`,
    locale: "de",
    emailVerified: options.emailVerified ?? true,
    roles: "[]",
    status: USER_STATUS.Active,
  });
  return user;
}

async function ceremonyFor(user: SessionUser, authenticator: SoftAuthenticator, origin = ORIGIN) {
  const start = await stack.http.writeOk<{ options: { challenge: string } }>(
    AuthPasskeyHandlers.registerOptions,
    {},
    user,
  );
  return authenticator.register(start.options, origin);
}

type Confirmation = {
  readonly currentPassword?: string;
  readonly mfaCode?: string;
  readonly emailRequestId?: string;
  readonly emailCode?: string;
  readonly name?: string;
};

async function verifyRegistration(
  user: SessionUser,
  authenticator: SoftAuthenticator,
  name: string,
  confirmation: Confirmation,
): Promise<void> {
  const response = await ceremonyFor(user, authenticator);
  await stack.http.writeOk(
    AuthPasskeyHandlers.registerVerify,
    { response, name, ...confirmation },
    user,
  );
}

async function registerPasskeyFor(
  user: SessionUser,
  authenticator: SoftAuthenticator,
  name = "Test phone",
  mfaCode?: string,
): Promise<void> {
  await verifyRegistration(user, authenticator, name, {
    currentPassword: passwordOf(user),
    ...(mfaCode !== undefined && { mfaCode }),
  });
}

async function registerAttempt(
  user: SessionUser,
  confirmation: Confirmation,
): Promise<WriteErrorInfo> {
  const response = await ceremonyFor(user, createSoftAuthenticator(RP_ID));
  return stack.http.writeErr(
    AuthPasskeyHandlers.registerVerify,
    { response, name: "Phone", ...confirmation },
    user,
  );
}

async function userWithPasskey(idSeed: number) {
  const user = await seedLoginableUser(idSeed);
  const authenticator = createSoftAuthenticator(RP_ID);
  await registerPasskeyFor(user, authenticator);
  return { user, authenticator };
}

async function passkeyRows(user: SessionUser): Promise<{ id: string }[]> {
  const list = await stack.http.queryOk<PasskeyListData>(AuthPasskeyQueries.list, {}, user);
  return list.rows;
}

async function postJson(path: string, payload: unknown): Promise<Response> {
  return stack.http.raw("POST", path, payload);
}

async function loginOptions(): Promise<LoginOptionsData> {
  const res = await postJson("/api/auth/passkey/login-options", {});
  expect(res.status).toBe(200);
  return (await res.json()) as LoginOptionsData;
}

async function assertionPayload(
  authenticator: SoftAuthenticator,
  assertion: { readonly origin?: string; readonly counter?: number } = {},
) {
  const { challengeId, options } = await loginOptions();
  const response = authenticator.assert(options, { origin: ORIGIN, ...assertion });
  return { challengeId, response };
}

type LoginVerifyBody = { token: string; user: { id: string; tenantId: string } };

async function verifyLoginOk(payload: unknown): Promise<LoginVerifyBody> {
  const res = await postJson("/api/auth/passkey/login-verify", payload);
  expect(res.status).toBe(200);
  expect(res.headers.get("set-cookie")).toContain("kumiko_auth");
  return (await res.json()) as LoginVerifyBody;
}

async function expectLoginError(payload: unknown, reason: string): Promise<void> {
  const res = await postJson("/api/auth/passkey/login-verify", payload);
  expect(res.status).not.toBe(200);
  const body = (await res.json()) as { error: WriteErrorInfo };
  expectErrorIncludes(body.error, reason);
}

function createSession(user: SessionUser): Promise<string> {
  return sessionCallbacks.sessionCreator(user, { ip: "127.0.0.1", userAgent: "test" });
}

async function sessionStatus(sid: string, userId: string): Promise<string> {
  const result = await sessionCallbacks.sessionChecker(sid, userId);
  return typeof result === "string" ? result : result.status;
}

async function enableTotp(user: SessionUser, accountLabel: string): Promise<Buffer> {
  const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
    AuthMfaHandlers.enableStart,
    { accountLabel },
    user,
  );
  const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
  const secret = base32Decode(secretParam);
  await stack.http.writeOk(
    AuthMfaHandlers.enableConfirm,
    { setupToken: start.setupToken, code: currentTotpCode(secret) },
    user,
  );
  return secret;
}

// The enrollment burned the current step's code, so the next step's code is the fresh one.
function nextStepCode(secret: Buffer): string {
  return currentTotpCode(secret, Date.now() + 30_000);
}

function revokeCredentials(userId: string) {
  return revokeAllUserCredentials(stack.registry, stack.db, userId, {
    redis: stack.redis.redis,
  });
}

async function mailedCode(user: SessionUser): Promise<{ requestId: string; code: string }> {
  emailTransport.sent.length = 0;
  const { requestId } = await stack.http.writeOk<{ requestId: string }>(
    AuthPasskeyHandlers.registerCodeRequest,
    {},
    user,
  );
  const match = /\b(\d{3}) (\d{3})\b/.exec(emailTransport.sent[0]?.text ?? "");
  if (!match?.[1] || !match[2]) throw new Error("no grouped 6-digit code in the mail");
  return { requestId, code: `${match[1]}${match[2]}` };
}

type Asked = { password: boolean; mfa: boolean; mailCode: boolean };

function askedConfirmation(user: SessionUser): Promise<Asked> {
  return stack.http.queryOk<Asked>(AuthPasskeyQueries.registerConfirmation, {}, user);
}

async function expectNoCodeFor(user: SessionUser, reason: string): Promise<void> {
  const err = await stack.http.writeErr(AuthPasskeyHandlers.registerCodeRequest, {}, user);
  expectErrorIncludes(err, reason);
}

describe("passkey registration and login", () => {
  test("register, then sign in with the passkey returns a session for the user", async () => {
    const { user, authenticator } = await userWithPasskey(701);

    const res = await verifyLoginOk(await assertionPayload(authenticator));
    expect(res.token).toBeTypeOf("string");
    expect(res.user.id).toBe(user.id);
    expect(res.user.tenantId).toBe(user.tenantId);
  });

  test("a malformed login-verify body is rejected before any handler runs", async () => {
    const res = await postJson("/api/auth/passkey/login-verify", { challengeId: "x" });
    expect(res.status).toBe(400);
  });

  test("an assertion for a foreign origin is rejected", async () => {
    const { authenticator } = await userWithPasskey(703);
    const payload = await assertionPayload(authenticator, { origin: FOREIGN_ORIGIN });
    await expectLoginError(payload, "passkey_login_failed");
  });

  test("registration for a foreign origin is rejected", async () => {
    const user = await seedLoginableUser(704);
    const authenticator = createSoftAuthenticator(RP_ID);
    const response = await ceremonyFor(user, authenticator, FOREIGN_ORIGIN);
    const err = await stack.http.writeErr(
      AuthPasskeyHandlers.registerVerify,
      { response, name: "Evil", currentPassword: passwordOf(user) },
      user,
    );
    expectErrorIncludes(err, "passkey_registration_failed");
  });

  test("a login challenge works once", async () => {
    const { authenticator } = await userWithPasskey(705);

    const { challengeId, options } = await loginOptions();
    const payload = () => ({
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
    await verifyLoginOk(payload());
    await expectLoginError(payload(), "passkey_invalid_challenge");
  });

  test("a signature counter that goes backwards is rejected", async () => {
    const { authenticator } = await userWithPasskey(706);

    await verifyLoginOk(await assertionPayload(authenticator, { counter: 5 }));
    const backwards = await assertionPayload(authenticator, { counter: 3 });
    await expectLoginError(backwards, "passkey_login_failed");
  });

  test("deleting a passkey stops its login and signs out the other sessions", async () => {
    const { user, authenticator } = await userWithPasskey(707);
    const currentSid = await createSession(user);
    const otherSid = await createSession(user);
    const caller = createTestUser({ id: user.id, sid: currentSid });

    const rows = await passkeyRows(caller);
    expect(rows).toHaveLength(1);
    const passkeyId = rows[0]?.id;
    if (passkeyId === undefined) throw new Error("passkey not listed");

    await stack.http.writeOk(AuthPasskeyHandlers.remove, { id: passkeyId }, caller);

    expect(await sessionStatus(currentSid, user.id)).toBe("live");
    expect(await sessionStatus(otherSid, user.id)).toBe("revoked");
    await expectLoginError(await assertionPayload(authenticator), "passkey_login_failed");
  });

  test("a user with TOTP enabled still gets a session straight from the passkey", async () => {
    const user = await seedLoginableUser(708);
    const secret = await enableTotp(user, "passkey-708@example.com");

    const authenticator = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(user, authenticator, "Test phone", nextStepCode(secret));
    const res = await verifyLoginOk(await assertionPayload(authenticator));
    expect(res.token).toBeTypeOf("string");
    expect(res.user.id).toBe(user.id);
  });
});

describe("adding a passkey needs a fresh confirmation", () => {
  test("a wrong password is refused and nothing is saved", async () => {
    const user = await seedLoginableUser(720);
    const err = await registerAttempt(user, { currentPassword: "not-the-password" });
    expectErrorIncludes(err, "passkey_reauth_required");
    expect(await passkeyRows(user)).toHaveLength(0);
  });

  test("an unconfirmed email address cannot add a passkey", async () => {
    const user = await seedLoginableUser(721, { emailVerified: false });
    const err = await registerAttempt(user, { currentPassword: passwordOf(user) });
    expectErrorIncludes(err, "passkey_email_not_verified");
  });

  test("with TOTP enabled the password alone is not enough, the code completes it", async () => {
    const user = await seedLoginableUser(722);
    const secret = await enableTotp(user, "passkey-722@example.com");

    const withoutCode = await registerAttempt(user, { currentPassword: passwordOf(user) });
    expectErrorIncludes(withoutCode, "passkey_reauth_required");

    await registerPasskeyFor(user, createSoftAuthenticator(RP_ID), "Laptop", nextStepCode(secret));
    expect(await passkeyRows(user)).toHaveLength(1);
  });

  test("a second factor enrolled in another tenant of the user still confirms", async () => {
    const userInA = await seedLoginableUser(790);
    const secret = await enableTotp(userInA, "passkey-790@example.com");
    const tenantB = testTenantId(790);
    await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
      userId: userInA.id,
      tenantId: tenantB,
      roles: JSON.stringify(["User"]),
    });
    const userInB = createTestUser({ id: userInA.id, tenantId: tenantB, roles: ["User"] });
    passwordByUserId.set(userInB.id, passwordOf(userInA));

    expect((await askedConfirmation(userInB)).mfa).toBe(true);

    const withoutCode = await registerAttempt(userInB, { currentPassword: passwordOf(userInB) });
    expectErrorIncludes(withoutCode, "passkey_reauth_required");

    const laptop = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(userInB, laptop, "Laptop", nextStepCode(secret));
    expect(await passkeyRows(userInA)).toHaveLength(1);
  });

  test("adding a passkey keeps the other sessions signed in", async () => {
    const user = await seedLoginableUser(723);
    const otherSid = await createSession(user);

    await registerPasskeyFor(user, createSoftAuthenticator(RP_ID));

    expect(await sessionStatus(otherSid, user.id)).toBe("live");
  });

  test("a registration ceremony begun before the credentials changed is refused", async () => {
    const user = await seedLoginableUser(724);
    const response = await ceremonyFor(user, createSoftAuthenticator(RP_ID));

    await revokeCredentials(user.id);

    const err = await stack.http.writeErr(
      AuthPasskeyHandlers.registerVerify,
      { response, name: "Late", currentPassword: passwordOf(user) },
      user,
    );
    expectErrorIncludes(err, "passkey_invalid_challenge");
  });

  test("a passkey login ceremony begun before the credentials changed is refused", async () => {
    const { user, authenticator } = await userWithPasskey(725);
    const payload = await assertionPayload(authenticator);

    await revokeCredentials(user.id);

    await expectLoginError(payload, "passkey_login_failed");
  });
});

describe("credentials epoch around the commit", () => {
  test("a revoke inside a transaction stamps the epoch again after the commit", async () => {
    const user = await seedLoginableUser(730);
    const scheduled: Array<() => Promise<void>> = [];
    const beganBefore = Date.now() - 1;

    await revokeAllUserCredentials(stack.registry, stack.db, user.id, {
      redis: stack.redis.redis,
      afterCommit: (hook) => scheduled.push(hook),
    });

    expect(scheduled).toHaveLength(1);
    await scheduled[0]?.();
    expect(await credentialsChangedSince(stack.redis.redis, user.id, beganBefore)).toBe(true);
  });
});

describe("an account without a password confirms by a code from its mailbox", () => {
  test("the panel is told to ask for the mailed code, not for a password", async () => {
    const user = await seedLoginableUser(740, { passwordless: true });
    expect(await askedConfirmation(user)).toEqual({
      password: false,
      mfa: false,
      mailCode: true,
    });
  });

  test("the mailed code registers the passkey, once", async () => {
    const user = await seedLoginableUser(741, { passwordless: true });
    const { requestId, code } = await mailedCode(user);
    const confirmation = { emailRequestId: requestId, emailCode: code };

    await verifyRegistration(user, createSoftAuthenticator(RP_ID), "Phone", confirmation);
    expect(await passkeyRows(user)).toHaveLength(1);

    const replay = await registerAttempt(user, { name: "Second", ...confirmation });
    expectErrorIncludes(replay, "passkey_code_invalid");
  });

  test("signing in with the passkey is enough to create an access token", async () => {
    const user = await seedLoginableUser(799, { passwordless: true });
    const authenticator = createSoftAuthenticator(RP_ID);
    const { requestId, code } = await mailedCode(user);
    await verifyRegistration(user, authenticator, "Phone", {
      emailRequestId: requestId,
      emailCode: code,
    });
    const create = { name: "n8n", scopes: ["tokens:read"], kind: "api" };
    const refused = await stack.http.writeErr(PatHandlers.create, create, {
      ...user,
      signInMethod: "passkey",
    });
    expect(refused.details).toMatchObject({
      reason: "fresh_sign_in_required",
      signInMethod: "passkey",
    });

    const { token } = await verifyLoginOk(await assertionPayload(authenticator));
    const res = await stack.http.raw(
      "POST",
      "/api/write",
      { type: PatHandlers.create, payload: create },
      { Authorization: `Bearer ${token}` },
    );
    expect(res.status).toBe(200);
  });

  test("no code, a wrong code, or somebody else's code is refused", async () => {
    const user = await seedLoginableUser(742, { passwordless: true });
    const other = await seedLoginableUser(743, { passwordless: true });
    const { requestId, code } = await mailedCode(user);
    const wrong = code === "000000" ? "000001" : "000000";
    const otherCode = await mailedCode(other);

    const withoutCode = await registerAttempt(user, {});
    const wrongCode = await registerAttempt(user, {
      emailRequestId: requestId,
      emailCode: wrong,
    });
    const foreign = await registerAttempt(user, {
      emailRequestId: otherCode.requestId,
      emailCode: otherCode.code,
    });
    for (const err of [withoutCode, wrongCode, foreign]) {
      expectErrorIncludes(err, "passkey_code_invalid");
    }
    expect(await passkeyRows(user)).toHaveLength(0);
  });

  test("an account with a password cannot take the mail shortcut", async () => {
    await expectNoCodeFor(await seedLoginableUser(744), "passkey_reauth_required");
  });

  test("an unconfirmed address gets no code", async () => {
    const user = await seedLoginableUser(745, { passwordless: true, emailVerified: false });
    await expectNoCodeFor(user, "passkey_email_not_verified");
  });

  test("adding a passkey mails the owner", async () => {
    const user = await seedLoginableUser(746);
    emailTransport.sent.length = 0;
    await registerPasskeyFor(user, createSoftAuthenticator(RP_ID), "Work laptop");
    expect(emailTransport.sent).toHaveLength(1);
    expect(emailTransport.sent[0]?.to).toBe("passkey-746@example.com");
    expect(emailTransport.sent[0]?.text).toContain("Work laptop");
  });

  test("without a user time zone the mail uses the tenant's", async () => {
    const user = await seedLoginableUser(747);
    const admin = createTestUser({ id: 9747, roles: ["TenantAdmin"] });
    const setTenantZone = (value: string) =>
      stack.http.writeOk("config:write:set", { key: "tenant:config:timezone", value }, admin);
    await setTenantZone("Asia/Tokyo");
    try {
      emailTransport.sent.length = 0;
      await registerPasskeyFor(user, createSoftAuthenticator(RP_ID), "Work laptop");
      expect(emailTransport.sent[0]?.text).toContain("GMT+9");
    } finally {
      await setTenantZone("UTC");
    }
  });
});

describe("an account whose second factor is the e-mail code", () => {
  async function enrollEmailFactor(user: SessionUser): Promise<void> {
    await seedRowViaEventStore(stack.db, userMfaEmailTable, {
      userId: user.id,
      tenantId: user.tenantId,
      enabledAt: Temporal.Now.instant(),
    });
  }

  test("the panel asks for password and mailed code, not for a typed 2FA code", async () => {
    const user = await seedLoginableUser(750);
    await enrollEmailFactor(user);
    expect(await askedConfirmation(user)).toEqual({ password: true, mfa: false, mailCode: true });
  });

  test("password alone is refused; password plus mailed code registers the passkey", async () => {
    const user = await seedLoginableUser(751);
    await enrollEmailFactor(user);
    const withoutCode = await registerAttempt(user, { currentPassword: passwordOf(user) });
    expectErrorIncludes(withoutCode, "passkey_code_invalid");

    const { requestId, code } = await mailedCode(user);
    await verifyRegistration(user, createSoftAuthenticator(RP_ID), "Phone", {
      currentPassword: passwordOf(user),
      emailRequestId: requestId,
      emailCode: code,
    });
    expect(await passkeyRows(user)).toHaveLength(1);
  });

  test("a passwordless account with the e-mail factor confirms with the mailed code", async () => {
    const user = await seedLoginableUser(752, { passwordless: true });
    await enrollEmailFactor(user);
    const { requestId, code } = await mailedCode(user);
    await verifyRegistration(user, createSoftAuthenticator(RP_ID), "Phone", {
      emailRequestId: requestId,
      emailCode: code,
    });
  });
});
