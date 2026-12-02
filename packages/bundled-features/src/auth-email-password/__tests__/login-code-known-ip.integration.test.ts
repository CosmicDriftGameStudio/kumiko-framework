// A passwordless owner must stay able to request a sign-in code from a device they have signed in
// from, even when strangers have used up the all-callers mail ceiling of the address.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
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
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS } from "../email-rate-limits.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const emailTransport = createInMemoryTransport();
const TENANT_ID = "00000000-0000-4000-8000-000000000001";
const OWNER_EMAIL = "owner@example.com";
const OWNER_IP = "10.90.0.1";

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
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
        loginMethods: ["password", "code"],
        loginCode: { appUrl: "https://app.example.com/login" },
        mfaStatusChecker: async () => ({ required: false }),
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginErrorStatusMap: { [AuthErrors.invalidLoginCode]: 422 },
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
  await resetTestTables(stack.db, [userTable, tenantMembershipsTable, eventsTable]);
  await stack.redis.flushNamespace();
  emailTransport.sent.length = 0;
});

async function seedOwner(): Promise<void> {
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email: OWNER_EMAIL, displayName: "Owner" },
    TestUsers.systemAdmin,
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT_ID,
    roles: ["User"],
  });
}

async function requestCode(ip: string): Promise<string | undefined> {
  const res = await stack.http.raw(
    "POST",
    "/api/auth/request-login-code",
    { email: OWNER_EMAIL },
    { "x-forwarded-for": ip },
  );
  const body = (await res.json()) as { requestId?: string };
  return res.status === 200 ? body.requestId : undefined;
}

function lastCode(): string {
  const text = emailTransport.sent.at(-1)?.text ?? "";
  const match = /\b(\d{6})\b/.exec(text);
  if (!match?.[1]) throw new Error("no 6-digit code in the mail");
  return match[1];
}

async function signInFrom(ip: string): Promise<void> {
  const requestId = await requestCode(ip);
  if (requestId === undefined) throw new Error("request refused");
  const res = await stack.http.raw(
    "POST",
    "/api/auth/login-with-code",
    { requestId, code: lastCode() },
    { "x-forwarded-for": ip },
  );
  expect(res.status).toBe(200);
}

async function exhaustAddressCeilingFromStrangers(): Promise<void> {
  for (let i = 0; i < AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS + 2; i += 1) {
    await requestCode(`10.91.0.${i + 1}`);
  }
}

test("the owner gets a code from a known IP while strangers have used up the address ceiling", async () => {
  await seedOwner();
  await signInFrom(OWNER_IP);
  await exhaustAddressCeilingFromStrangers();

  const mailsBefore = emailTransport.sent.length;
  expect(await requestCode(OWNER_IP)).toBeDefined();

  expect(emailTransport.sent.length).toBe(mailsBefore + 1);
});

test("an IP that never signed in stays behind the ceiling", async () => {
  await seedOwner();
  await signInFrom(OWNER_IP);
  await exhaustAddressCeilingFromStrangers();

  const mailsBefore = emailTransport.sent.length;
  expect(await requestCode("10.92.0.1")).toBeUndefined();

  expect(emailTransport.sent.length).toBe(mailsBefore);
});
