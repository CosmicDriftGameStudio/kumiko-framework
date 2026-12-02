import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteErrorInfo } from "@cosmicdrift/kumiko-framework/errors";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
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
import { base32Decode } from "../../auth-mfa/base32.ts";
import { createAuthMfaFeature } from "../../auth-mfa/feature.ts";
import { userMfaEntity } from "../../auth-mfa/schema/user-mfa.ts";
import { userMfaEmailEntity } from "../../auth-mfa/schema/user-mfa-email.ts";
import { currentTotpCode } from "../../auth-mfa/totp.ts";
import { AuthMfaHandlers } from "../../auth-mfa/web/constants.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { createAuthPasskeyFeature } from "../feature.ts";
import { userPasskeyEntity } from "../schema/user-passkey.ts";
import { AuthPasskeyHandlers, AuthPasskeyQueries } from "../web/constants.ts";
import { createSoftAuthenticator, type SoftAuthenticator } from "./soft-authenticator.ts";

const RP_ID = "example.test";
const ORIGIN = "https://login.example.test";
const FOREIGN_ORIGIN = "https://evil.example";

let stack: TestStack;
let sessionCallbacks: ReturnType<typeof createSessionCallbacks>;

type LoginOptionsData = { challengeId: string; options: { challenge: string } };
type PasskeyListData = { rows: { id: string }[] };

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher();
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createAuthMfaFeature({
        setupTokenSecret: "test-mfa-setup-secret-at-least-32-bytes-long!!",
        issuer: "Kumiko Test",
        challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
      }),
      createAuthPasskeyFeature({ rpId: RP_ID, rpName: "Kumiko Test", origins: [ORIGIN] }),
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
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
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

async function seedLoginableUser(idSeed: number): Promise<SessionUser> {
  const user = createTestUser({ id: idSeed, roles: ["User"] });
  await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
    userId: user.id,
    tenantId: user.tenantId,
    roles: JSON.stringify(["User"]),
  });
  await seedRowViaEventStore(stack.db, userTable, {
    id: user.id,
    email: `passkey-${idSeed}@example.com`,
    passwordHash: await hashPassword(`password-${idSeed}-long-enough`),
    displayName: `Passkey User ${idSeed}`,
    locale: "de",
    emailVerified: true,
    roles: "[]",
    status: USER_STATUS.Active,
  });
  return user;
}

async function registerPasskeyFor(
  user: SessionUser,
  authenticator: SoftAuthenticator,
  name = "Test phone",
): Promise<void> {
  const start = await stack.http.writeOk<{ options: { challenge: string } }>(
    AuthPasskeyHandlers.registerOptions,
    {},
    user,
  );
  await stack.http.writeOk(
    AuthPasskeyHandlers.registerVerify,
    { response: authenticator.register(start.options, ORIGIN), name },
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
      { response: authenticator.register(start.options, FOREIGN_ORIGIN), name: "Evil" },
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
    const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: "passkey-708@example.com" },
      user,
    );
    const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: currentTotpCode(base32Decode(secretParam)) },
      user,
    );

    const authenticator = createSoftAuthenticator(RP_ID);
    await registerPasskeyFor(user, authenticator);
    const { challengeId, options } = await loginOptions();
    const res = await verifyLoginOk({
      challengeId,
      response: authenticator.assert(options, { origin: ORIGIN }),
    });
    expect(res.token).toBeTypeOf("string");
    expect(res.user.id).toBe(user.id);
  });
});
