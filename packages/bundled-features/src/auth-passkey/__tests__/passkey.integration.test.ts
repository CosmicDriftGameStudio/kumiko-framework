import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteErrorInfo } from "@cosmicdrift/kumiko-framework/errors";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { base32Decode } from "../../auth-mfa/base32.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { mfaVerifierFromFeature } from "../../auth-mfa/feature-exports.ts";
import { userMfaEntity } from "../../auth-mfa/schema/user-mfa.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../../auth-mfa/schema/user-mfa-email.ts";
import { currentTotpCode } from "../../auth-mfa/totp.ts";
import { AuthMfaHandlers } from "../../auth-mfa/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenEntity } from "../../personal-access-tokens/schema/api-token.ts";
import { PatHandlers, PatQueries } from "../../personal-access-tokens/web/constants.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { credentialsChangedSince, hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { createAuthPasskeyFeature } from "../feature.ts";
import { userPasskeyEntity } from "../schema/user-passkey.ts";
import { createSoftAuthenticator, type SoftAuthenticator } from "../testing.ts";
import { AuthPasskeyHandlers, AuthPasskeyQueries } from "../web/constants.ts";

const RP_ID = "example.test";
const ORIGIN = "https://login.example.test";
const FOREIGN_ORIGIN = "https://evil.example";

const emailTransport = createInMemoryTransport();

let stack: TestStack;
let sessionCallbacks: ReturnType<typeof createSessionCallbacks>;

type LoginOptionsData = { challengeId: string; options: { challenge: string } };
type PasskeyListData = { rows: { id: string }[] };

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher();
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: "test-mfa-setup-secret-at-least-32-bytes-long!!",
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
  });
  const mfaVerifier = mfaVerifierFromFeature(authMfaFeature);
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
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
  });
  sessionCallbacks = createSessionCallbacks({ db: stack.db });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
  await unsafeCreateEntityTable(stack.db, userPasskeyEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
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

async function registerPasskeyFor(
  user: SessionUser,
  authenticator: SoftAuthenticator,
  name = "Test phone",
  mfaCode?: string,
): Promise<void> {
  const start = await stack.http.writeOk<{ options: { challenge: string } }>(
    AuthPasskeyHandlers.registerOptions,
    {},
    user,
  );
  await stack.http.writeOk(
    AuthPasskeyHandlers.registerVerify,
    {
      response: authenticator.register(start.options, ORIGIN),
      name,
      currentPassword: passwordOf(user),
      ...(mfaCode !== undefined && { mfaCode }),
    },
    user,
  );
}

async function registerAttempt(
  user: SessionUser,
  authenticator: SoftAuthenticator,
  reauth: { readonly currentPassword: string; readonly mfaCode?: string },
): Promise<WriteErrorInfo> {
  const start = await stack.http.writeOk<{ options: { challenge: string } }>(
    AuthPasskeyHandlers.registerOptions,
    {},
    user,
  );
  return stack.http.writeErr(
    AuthPasskeyHandlers.registerVerify,
    { response: authenticator.register(start.options, ORIGIN), name: "Phone", ...reauth },
    user,
  );
}

async function postJson(path: string, payload: unknown): Promise<Response> {
  return stack.http.raw("POST", path, payload);
}

async function loginOptions(): Promise<LoginOptionsData> {
  const res = await postJson("/api/auth/passkey/login-options", {});
  expect(res.status).toBe(200);
  return (await res.json()) as LoginOptionsData;
}

type LoginVerifyBody = { token: string; user: { id: string; tenantId: string } };

async function verifyLoginOk(payload: unknown): Promise<LoginVerifyBody> {
  const res = await postJson("/api/auth/passkey/login-verify", payload);
  expect(res.status).toBe(200);
  expect(res.headers.get("set-cookie")).toContain("kumiko_auth");
  return (await res.json()) as LoginVerifyBody;
}

async function verifyLoginErr(payload: unknown): Promise<WriteErrorInfo> {
  const res = await postJson("/api/auth/passkey/login-verify", payload);
  expect(res.status).not.toBe(200);
  const body = (await res.json()) as { error: WriteErrorInfo };
  return body.error;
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

describe("passkey registration and login", () => {
  test("register, then sign in with the passkey returns a session for the user", async () => {
    const user = await seedLoginableUser(701);
    const authenticator = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(user, authenticator);

    const { challengeId, options } = await loginOptions();
    const res = await verifyLoginOk({
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
    expect(res.token).toBeTypeOf("string");
    expect(res.user.id).toBe(user.id);
    expect(res.user.tenantId).toBe(user.tenantId);
  });

  test("a malformed login-verify body is rejected before any handler runs", async () => {
    const res = await postJson("/api/auth/passkey/login-verify", { challengeId: "x" });
    expect(res.status).toBe(400);
  });

  test("an assertion for a foreign origin is rejected", async () => {
    const user = await seedLoginableUser(703);
    const authenticator = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(user, authenticator);

    const { challengeId, options } = await loginOptions();
    const err = await verifyLoginErr({
      challengeId,
      response: authenticator.assert(options, { origin: FOREIGN_ORIGIN }),
    });
    expectErrorIncludes(err, "passkey_login_failed");
  });

  test("registration for a foreign origin is rejected", async () => {
    const user = await seedLoginableUser(704);
    const authenticator = createSoftAuthenticator(RP_ID);
    const start = await stack.http.writeOk<{ options: { challenge: string } }>(
      AuthPasskeyHandlers.registerOptions,
      {},
      user,
    );
    const err = await stack.http.writeErr(
      AuthPasskeyHandlers.registerVerify,
      {
        response: authenticator.register(start.options, FOREIGN_ORIGIN),
        name: "Evil",
        currentPassword: passwordOf(user),
      },
      user,
    );
    expectErrorIncludes(err, "passkey_registration_failed");
  });

  test("a login challenge works once", async () => {
    const user = await seedLoginableUser(705);
    const authenticator = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(user, authenticator);

    const { challengeId, options } = await loginOptions();
    await verifyLoginOk({
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
    const err = await verifyLoginErr({
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
    expectErrorIncludes(err, "passkey_invalid_challenge");
  });

  test("a signature counter that goes backwards is rejected", async () => {
    const user = await seedLoginableUser(706);
    const authenticator = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(user, authenticator);

    const first = await loginOptions();
    await verifyLoginOk({
      challengeId: first.challengeId,
      response: authenticator.assert(first.options, { origin: ORIGIN, counter: 5 }),
    });
    const second = await loginOptions();
    const err = await verifyLoginErr({
      challengeId: second.challengeId,
      response: authenticator.assert(second.options, { origin: ORIGIN, counter: 3 }),
    });
    expectErrorIncludes(err, "passkey_login_failed");
  });

  test("deleting a passkey stops its login and signs out the other sessions", async () => {
    const user = await seedLoginableUser(707);
    const authenticator = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(user, authenticator);

    const currentSid = await sessionCallbacks.sessionCreator(user, {
      ip: "127.0.0.1",
      userAgent: "test",
    });
    const otherSid = await sessionCallbacks.sessionCreator(user, {
      ip: "127.0.0.1",
      userAgent: "test",
    });
    const caller = createTestUser({ id: user.id, sid: currentSid });

    const list = await stack.http.queryOk<PasskeyListData>(AuthPasskeyQueries.list, {}, caller);
    expect(list.rows).toHaveLength(1);
    const passkeyId = list.rows[0]?.id;
    if (passkeyId === undefined) throw new Error("passkey not listed");

    await stack.http.writeOk(AuthPasskeyHandlers.remove, { id: passkeyId }, caller);

    const current = await sessionCallbacks.sessionChecker(currentSid, user.id);
    const other = await sessionCallbacks.sessionChecker(otherSid, user.id);
    expect(typeof current === "string" ? current : current.status).toBe("live");
    expect(typeof other === "string" ? other : other.status).toBe("revoked");

    const { challengeId, options } = await loginOptions();
    const err = await verifyLoginErr({
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
    expectErrorIncludes(err, "passkey_login_failed");
  });

  test("a user with TOTP enabled still gets a session straight from the passkey", async () => {
    const user = await seedLoginableUser(708);
    const secret = await enableTotp(user, "passkey-708@example.com");

    const authenticator = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(user, authenticator, "Test phone", nextStepCode(secret));
    const { challengeId, options } = await loginOptions();
    const res = await verifyLoginOk({
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
    expect(res.token).toBeTypeOf("string");
    expect(res.user.id).toBe(user.id);
  });
});

describe("adding a passkey needs a fresh confirmation", () => {
  test("a wrong password is refused and nothing is saved", async () => {
    const user = await seedLoginableUser(720);
    const err = await registerAttempt(user, createSoftAuthenticator(RP_ID), {
      currentPassword: "not-the-password",
    });
    expectErrorIncludes(err, "passkey_reauth_required");

    const list = await stack.http.queryOk<PasskeyListData>(AuthPasskeyQueries.list, {}, user);
    expect(list.rows).toHaveLength(0);
  });

  test("an unconfirmed email address cannot add a passkey", async () => {
    const user = await seedLoginableUser(721, { emailVerified: false });
    const err = await registerAttempt(user, createSoftAuthenticator(RP_ID), {
      currentPassword: passwordOf(user),
    });
    expectErrorIncludes(err, "passkey_email_not_verified");
  });

  test("with TOTP enabled the password alone is not enough, the current code completes it", async () => {
    const user = await seedLoginableUser(722);
    const secret = await enableTotp(user, "passkey-722@example.com");

    const withoutCode = await registerAttempt(user, createSoftAuthenticator(RP_ID), {
      currentPassword: passwordOf(user),
    });
    expectErrorIncludes(withoutCode, "passkey_reauth_required");

    await registerPasskeyFor(user, createSoftAuthenticator(RP_ID), "Laptop", nextStepCode(secret));
    const list = await stack.http.queryOk<PasskeyListData>(AuthPasskeyQueries.list, {}, user);
    expect(list.rows).toHaveLength(1);
  });

  test("a second factor enrolled in another tenant of the user still confirms the registration", async () => {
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

    const asked = await stack.http.queryOk<{ mfa: boolean }>(
      AuthPasskeyQueries.registerConfirmation,
      {},
      userInB,
    );
    expect(asked.mfa).toBe(true);

    const withoutCode = await registerAttempt(userInB, createSoftAuthenticator(RP_ID), {
      currentPassword: passwordOf(userInB),
    });
    expectErrorIncludes(withoutCode, "passkey_reauth_required");

    await registerPasskeyFor(
      userInB,
      createSoftAuthenticator(RP_ID),
      "Laptop",
      nextStepCode(secret),
    );
    const list = await stack.http.queryOk<PasskeyListData>(AuthPasskeyQueries.list, {}, userInA);
    expect(list.rows).toHaveLength(1);
  });

  test("adding a passkey keeps the other sessions signed in", async () => {
    const user = await seedLoginableUser(723);
    const otherSid = await sessionCallbacks.sessionCreator(user, {
      ip: "127.0.0.1",
      userAgent: "test",
    });

    await registerPasskeyFor(user, createSoftAuthenticator(RP_ID));

    const other = await sessionCallbacks.sessionChecker(otherSid, user.id);
    expect(typeof other === "string" ? other : other.status).toBe("live");
  });

  test("a registration ceremony begun before the credentials changed is refused", async () => {
    const user = await seedLoginableUser(724);
    const authenticator = createSoftAuthenticator(RP_ID);
    const start = await stack.http.writeOk<{ options: { challenge: string } }>(
      AuthPasskeyHandlers.registerOptions,
      {},
      user,
    );

    await revokeAllUserCredentials(stack.registry, stack.db, user.id, {
      redis: stack.redis.redis,
    });

    const err = await stack.http.writeErr(
      AuthPasskeyHandlers.registerVerify,
      {
        response: authenticator.register(start.options, ORIGIN),
        name: "Late",
        currentPassword: passwordOf(user),
      },
      user,
    );
    expectErrorIncludes(err, "passkey_invalid_challenge");
  });

  test("a passkey login ceremony begun before the credentials changed is refused", async () => {
    const user = await seedLoginableUser(725);
    const authenticator = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(user, authenticator);
    const { challengeId, options } = await loginOptions();

    await revokeAllUserCredentials(stack.registry, stack.db, user.id, {
      redis: stack.redis.redis,
    });

    const err = await verifyLoginErr({
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
    expectErrorIncludes(err, "passkey_login_failed");
  });
});

describe("credentials epoch around the commit", () => {
  test("a revoke inside a transaction stamps the epoch again once the commit is through", async () => {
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
  async function mailedConfirmCode(
    user: SessionUser,
  ): Promise<{ requestId: string; code: string }> {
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

  async function ceremonyFor(user: SessionUser, authenticator: SoftAuthenticator) {
    const start = await stack.http.writeOk<{ options: { challenge: string } }>(
      AuthPasskeyHandlers.registerOptions,
      {},
      user,
    );
    return authenticator.register(start.options, ORIGIN);
  }

  test("the panel is told to ask for the mailed code, not for a password", async () => {
    const user = await seedLoginableUser(740, { passwordless: true });
    const asked = await stack.http.queryOk<{ password: boolean; mfa: boolean; mailCode: boolean }>(
      AuthPasskeyQueries.registerConfirmation,
      {},
      user,
    );
    expect(asked).toEqual({ password: false, mfa: false, mailCode: true });
  });

  test("the mailed code registers the passkey, once", async () => {
    const user = await seedLoginableUser(741, { passwordless: true });
    const authenticator = createSoftAuthenticator(RP_ID);
    const { requestId, code } = await mailedConfirmCode(user);

    await stack.http.writeOk(
      AuthPasskeyHandlers.registerVerify,
      {
        response: await ceremonyFor(user, authenticator),
        name: "Phone",
        emailRequestId: requestId,
        emailCode: code,
      },
      user,
    );
    const list = await stack.http.queryOk<PasskeyListData>(AuthPasskeyQueries.list, {}, user);
    expect(list.rows).toHaveLength(1);

    const replay = await stack.http.writeErr(
      AuthPasskeyHandlers.registerVerify,
      {
        response: await ceremonyFor(user, createSoftAuthenticator(RP_ID)),
        name: "Second",
        emailRequestId: requestId,
        emailCode: code,
      },
      user,
    );
    expectErrorIncludes(replay, "passkey_code_invalid");
  });

  test("signing in with the passkey is enough to create an access token", async () => {
    const user = await seedLoginableUser(799, { passwordless: true });
    const authenticator = createSoftAuthenticator(RP_ID);
    const { requestId, code } = await mailedConfirmCode(user);
    await stack.http.writeOk(
      AuthPasskeyHandlers.registerVerify,
      {
        response: await ceremonyFor(user, authenticator),
        name: "Phone",
        emailRequestId: requestId,
        emailCode: code,
      },
      user,
    );
    const create = { name: "n8n", scopes: ["tokens:read"], kind: "api" };
    const refused = await stack.http.writeErr(PatHandlers.create, create, {
      ...user,
      signInMethod: "passkey",
    });
    expect(refused.details).toMatchObject({
      reason: "fresh_sign_in_required",
      signInMethod: "passkey",
    });

    const { challengeId, options } = await loginOptions();
    const { token } = await verifyLoginOk({
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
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
    const { requestId, code } = await mailedConfirmCode(user);
    const wrong = code === "000000" ? "000001" : "000000";
    const otherCode = await mailedConfirmCode(other);

    const withoutCode = await stack.http.writeErr(
      AuthPasskeyHandlers.registerVerify,
      { response: await ceremonyFor(user, createSoftAuthenticator(RP_ID)), name: "Phone" },
      user,
    );
    const wrongCode = await stack.http.writeErr(
      AuthPasskeyHandlers.registerVerify,
      {
        response: await ceremonyFor(user, createSoftAuthenticator(RP_ID)),
        name: "Phone",
        emailRequestId: requestId,
        emailCode: wrong,
      },
      user,
    );
    const foreign = await stack.http.writeErr(
      AuthPasskeyHandlers.registerVerify,
      {
        response: await ceremonyFor(user, createSoftAuthenticator(RP_ID)),
        name: "Phone",
        emailRequestId: otherCode.requestId,
        emailCode: otherCode.code,
      },
      user,
    );
    for (const err of [withoutCode, wrongCode, foreign]) {
      expectErrorIncludes(err, "passkey_code_invalid");
    }
    const list = await stack.http.queryOk<PasskeyListData>(AuthPasskeyQueries.list, {}, user);
    expect(list.rows).toHaveLength(0);
  });

  test("an account with a password cannot take the mail shortcut", async () => {
    const user = await seedLoginableUser(744);
    const err = await stack.http.writeErr(AuthPasskeyHandlers.registerCodeRequest, {}, user);
    expectErrorIncludes(err, "passkey_reauth_required");
  });

  test("an unconfirmed address gets no code", async () => {
    const user = await seedLoginableUser(745, { passwordless: true, emailVerified: false });
    const err = await stack.http.writeErr(AuthPasskeyHandlers.registerCodeRequest, {}, user);
    expectErrorIncludes(err, "passkey_email_not_verified");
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

  test("the panel is told to ask for the password and the mailed code, not for a typed 2FA code", async () => {
    const user = await seedLoginableUser(750);
    await enrollEmailFactor(user);
    const asked = await stack.http.queryOk<{ password: boolean; mfa: boolean; mailCode: boolean }>(
      AuthPasskeyQueries.registerConfirmation,
      {},
      user,
    );
    expect(asked).toEqual({ password: true, mfa: false, mailCode: true });
  });

  test("the password alone is refused; password plus the mailed code registers the passkey", async () => {
    const user = await seedLoginableUser(751);
    await enrollEmailFactor(user);
    const withoutCode = await registerAttempt(user, createSoftAuthenticator(RP_ID), {
      currentPassword: passwordOf(user),
    });
    expectErrorIncludes(withoutCode, "passkey_code_invalid");

    const { requestId, code } = await mailedCode(user);
    const authenticator = createSoftAuthenticator(RP_ID);
    const start = await stack.http.writeOk<{ options: { challenge: string } }>(
      AuthPasskeyHandlers.registerOptions,
      {},
      user,
    );
    await stack.http.writeOk(
      AuthPasskeyHandlers.registerVerify,
      {
        response: authenticator.register(start.options, ORIGIN),
        name: "Phone",
        currentPassword: passwordOf(user),
        emailRequestId: requestId,
        emailCode: code,
      },
      user,
    );
    const list = await stack.http.queryOk<PasskeyListData>(AuthPasskeyQueries.list, {}, user);
    expect(list.rows).toHaveLength(1);
  });

  test("a passwordless account with the e-mail factor confirms with the mailed code", async () => {
    const user = await seedLoginableUser(752, { passwordless: true });
    await enrollEmailFactor(user);
    const { requestId, code } = await mailedCode(user);
    const authenticator = createSoftAuthenticator(RP_ID);
    const start = await stack.http.writeOk<{ options: { challenge: string } }>(
      AuthPasskeyHandlers.registerOptions,
      {},
      user,
    );
    await stack.http.writeOk(
      AuthPasskeyHandlers.registerVerify,
      {
        response: authenticator.register(start.options, ORIGIN),
        name: "Phone",
        emailRequestId: requestId,
        emailCode: code,
      },
      user,
    );
  });
});
