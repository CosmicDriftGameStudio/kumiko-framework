// An app whose loginMethods has no "password": signup creates the account without a hash,
// the mailed code signs in, and every password route is absent.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthErrors, AuthHandlers, AuthQueries } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const emailTransport = createInMemoryTransport();
const APP_ACTIVATION_URL = "https://app.example.com/signup/complete";
const EMAIL = "pia@example.com";

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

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
      createAuthEmailPasswordFeature({
        loginMethods: ["code"],
        signup: { tokenTtlMinutes: 60, appUrl: APP_ACTIVATION_URL },
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: resolver,
      configEncryption: encryption,
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginErrorStatusMap: { [AuthErrors.invalidLoginCode]: 422 },
      signup: {
        requestHandler: AuthHandlers.signupRequest,
        confirmHandler: AuthHandlers.signupConfirm,
      },
      loginCode: {
        requestHandler: AuthHandlers.requestLoginCode,
        loginHandler: AuthHandlers.loginWithCode,
      },
    },
    trustedProxyHops: 1,
  });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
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
  await resetTestTables(stack.db, [userTable, tenantMembershipsTable, tenantTable, eventsTable]);
  emailTransport.sent.length = 0;
  await stack.redis.flushNamespace();
});

function lastMail(): { text: string } {
  const sent = emailTransport.sent[emailTransport.sent.length - 1];
  if (!sent) throw new Error("no email sent");
  return { text: sent.text ?? "" };
}

function signupTokenFromMail(): string {
  const match = /[?&]token=([^&"'<\s\]]+)/.exec(lastMail().text);
  if (!match?.[1]) throw new Error("no signup token in the mail");
  return decodeURIComponent(match[1]);
}

function codeFromMail(): string {
  const match = /\b(\d{3}) (\d{3})\b/.exec(lastMail().text);
  if (!match?.[1] || !match[2]) throw new Error("no grouped 6-digit code in the mail");
  return `${match[1]}${match[2]}`;
}

describe("passwordless app (loginMethods: [code])", () => {
  test("signup creates the account without a password, then the mailed code signs in", async () => {
    const request = await stack.http.raw(
      "POST",
      "/api/auth/signup-request",
      { email: EMAIL },
      { "x-forwarded-for": EMAIL },
    );
    expect(request.status).toBe(200);
    // There is no password to choose after the link, so the mail must not promise one.
    expect(lastMail().text).toContain("confirm your");
    expect(lastMail().text.toLowerCase()).not.toContain("password");

    const confirm = await stack.http.raw("POST", "/api/auth/signup-confirm", {
      token: signupTokenFromMail(),
    });
    expect(confirm.status).toBe(200);
    expect(confirm.headers.get("set-cookie") ?? "").toContain("kumiko_auth=");

    const users = await selectMany(stack.db, userTable, { email: EMAIL });
    expect(users).toHaveLength(1);
    expect(users[0]?.["emailVerified"]).toBe(true);
    expect(users[0]?.["passwordHash"] ?? "").toBe("");

    const codeRequest = await stack.http.raw(
      "POST",
      "/api/auth/request-login-code",
      { email: EMAIL },
      { "x-forwarded-for": EMAIL },
    );
    const { requestId } = (await codeRequest.json()) as { requestId: string };
    const login = await stack.http.raw("POST", "/api/auth/login-with-code", {
      requestId,
      code: codeFromMail(),
    });

    expect(login.status).toBe(200);
    const body = (await login.json()) as { isSuccess: boolean; user: { id: string } };
    expect(body.isSuccess).toBe(true);
    expect(body.user.id).toBe(String(users[0]?.["id"]));
    expect(login.headers.get("set-cookie") ?? "").toContain("kumiko_auth=");
  });

  test("a password sent along with the signup confirmation is not stored", async () => {
    await stack.http.raw(
      "POST",
      "/api/auth/signup-request",
      { email: EMAIL },
      { "x-forwarded-for": EMAIL },
    );

    const confirm = await stack.http.raw("POST", "/api/auth/signup-confirm", {
      token: signupTokenFromMail(),
      password: "a-long-unused-password-1",
    });

    expect(confirm.status).toBe(200);
    const users = await selectMany(stack.db, userTable, { email: EMAIL });
    expect(users[0]?.["passwordHash"] ?? "").toBe("");
  });

  test("the password routes are not mounted", async () => {
    for (const path of ["/api/auth/login", "/api/auth/request-password-reset"]) {
      const res = await stack.http.raw("POST", path, { email: EMAIL, password: "irrelevant-1234" });
      expect(res.status).toBe(404);
    }
  });

  test("login-options reports code as the only method", async () => {
    const options = await stack.http.queryOk<{
      loginMethods: string[];
      passwordReset: boolean;
      accountUnlock: boolean;
      passkey: boolean;
    }>(AuthQueries.loginOptions, {}, TestUsers.systemAdmin);
    expect(options.loginMethods).toEqual(["code"]);
    expect(options.passwordReset).toBe(false);
    expect(options.accountUnlock).toBe(false);
    expect(options.passkey).toBe(false);
  });
});
