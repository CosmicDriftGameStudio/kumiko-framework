// Mount-order guard: APP_FEATURES (incl. auth-mfa + sessions) via composeFeatures must complete
// login and the MFA challenge path. The dev app before it bound database-backed revokers onto the
// same module-level feature instances; after its stop() they must not reach the closed
// connection: MFA enable-confirm calls the bound session and PAT revokers.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  AuthHandlers,
  hashPassword,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { AuthMfaHandlers, base32Decode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { currentTotpCode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa/testing";
import {
  configValuesTable,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantMembershipsTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { UserHandlers } from "@cosmicdrift/kumiko-bundled-features/user";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { composedAppFeatures, devAppStartedAndStopped } from "./app-stage";

const PASSWORD = "super-long-password";

devAppStartedAndStopped();
beforeAll(() => configureEntityFieldEncryption(createTestEnvelopeCipher()));
const stack = setupTestStackForSuite(() => ({
  features: composedAppFeatures(),
  extraContext: () => ({ configResolver: createConfigResolver() }),
  authConfig: {
    membershipQuery: "tenant:query:memberships",
    loginHandler: AuthHandlers.login,
    mfaVerifyHandler: AuthMfaHandlers.verify,
    switchTenantMfaGateHandler: AuthHandlers.switchTenantMfaGate,
  },
}));
beforeAll(() => unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable }));
afterAll(() => configureEntityFieldEncryption(undefined));

async function storedUser(email: string) {
  const user = { email, passwordHash: await hashPassword(PASSWORD), displayName: "Member" };
  const { id } = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    user,
    TestUsers.systemAdmin,
  );
  const { tenantId, roles } = userOfNewTenant(["User"]);
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles });
  return { id, tenantId, roles };
}

async function authPost(path: string, payload: Record<string, unknown>) {
  const response = await stack.http.raw("POST", `/api/auth/${path}`, payload);
  const body: { token?: string; mfaRequired?: boolean; challengeToken?: string } =
    await response.json();
  return { ...body, status: response.status };
}

describe("use-all-bundled identity workflows", () => {
  test("login without MFA returns JWT", async () => {
    await storedUser("plain@use-all.test");
    const login = await authPost("login", { email: "plain@use-all.test", password: PASSWORD });
    expect(login).toMatchObject({ status: 200, token: expect.any(String) });
    expect(login.mfaRequired).toBeUndefined();
  });

  test("MFA enrolled → challenge → verify mints JWT", async () => {
    const email = "mfa@use-all.test";
    const user = await storedUser(email);
    const { setupToken, otpauthUri } = await stack.http.writeOk<Record<string, string>>(
      AuthMfaHandlers.enableStart,
      { accountLabel: email },
      user,
    );
    const secret = base32Decode(new URL(otpauthUri ?? "").searchParams.get("secret") ?? "");
    const confirmation = { setupToken, code: currentTotpCode(secret) };
    await stack.http.writeOk(AuthMfaHandlers.enableConfirm, confirmation, user);

    const { challengeToken, ...login } = await authPost("login", { email, password: PASSWORD });
    expect(login).toMatchObject({ status: 200, mfaRequired: true });
    expect(login.token).toBeUndefined();

    const answer = { challengeToken, code: currentTotpCode(secret) };
    expect(await authPost("mfa/verify", answer)).toMatchObject({
      status: 200,
      token: expect.any(String),
    });
  });
});
