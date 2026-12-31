import { afterAll, beforeAll, expect, test } from "bun:test";
import { AuthQueries } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { AuthMfaQueries } from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { AuthPasskeyHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-passkey";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { loginFeatures } from "../login-methods.ts";

let stack: TestStack;

beforeAll(async () => {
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
    validateBoot: "full",
  });
});

afterAll(async () => {
  await stack.cleanup();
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
