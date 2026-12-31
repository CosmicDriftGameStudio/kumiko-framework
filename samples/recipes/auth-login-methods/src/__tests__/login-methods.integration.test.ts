import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  AuthHandlers,
  AuthQueries,
  hashPassword,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  AuthMfaHandlers,
  AuthMfaQueries,
  base32Decode,
} from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { currentTotpCode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa/testing";
import { AuthPasskeyHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-passkey";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import {
  createTenantFeature,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature, UserHandlers } from "@cosmicdrift/kumiko-bundled-features/user";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { loginFeatures } from "../login-methods.ts";

let stack: TestStack;

beforeAll(async () => {
  configureEntityFieldEncryption(createTestEnvelopeCipher());
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createTemplateResolverFeature(),
      createDeliveryFeature(),
      ...loginFeatures,
    ],
    anonymousAccess: { defaultTenantId: testTenantId(1) },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      mfaVerifyHandler: AuthMfaHandlers.verify,
      switchTenantMfaGateHandler: AuthHandlers.switchTenantMfaGate,
    },
    validateBoot: "full",
  });
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
  configureEntityFieldEncryption(undefined);
});

test("the login page is offered password, code and passkey sign-in", async () => {
  expect(await stack.http.queryOk(AuthQueries.loginOptions, {}, TestUsers.user)).toMatchObject({
    loginMethods: ["password", "code"],
    passkey: true,
  });
});

test("the authenticator app is offered as second factor", async () => {
  expect(await stack.http.queryOk(AuthMfaQueries.mfaOptions, {}, TestUsers.user)).toEqual({
    factors: ["totp"],
  });
});

test("a passkey sign-in starts for the configured domain", async () => {
  const response = await stack.http.raw("POST", "/api/write", {
    type: AuthPasskeyHandlers.loginOptions,
    payload: {},
  });
  expect(await response.json()).toMatchObject({ data: { options: { rpId: "app.example.eu" } } });
});

test("a password alone does not sign in an account with an authenticator app", async () => {
  const email = "mfa@example.com";
  const password = "super-long-password";
  const tenantId = testTenantId(1);
  const { id } = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash: await hashPassword(password), displayName: "Mfa" },
    TestUsers.systemAdmin,
  );
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["User"] });
  const user = { ...TestUsers.user, id, tenantId };
  const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
    AuthMfaHandlers.enableStart,
    { accountLabel: email },
    user,
  );
  const secret = new URL(start.otpauthUri).searchParams.get("secret") ?? "";
  await stack.http.writeOk(
    AuthMfaHandlers.enableConfirm,
    { setupToken: start.setupToken, code: currentTotpCode(base32Decode(secret)) },
    user,
  );

  const response = await stack.http.raw("POST", "/api/auth/login", { email, password });
  const body = (await response.json()) as { token?: string; mfaRequired?: boolean };
  expect(body.mfaRequired).toBe(true);
  expect(body.token).toBeUndefined();
});
