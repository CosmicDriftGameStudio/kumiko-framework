// Per-recipient limit on request-password-reset (additionalRateLimits): the
// public /api/auth route answers { isSuccess: true } for every outcome, so the
// cap on mails per address is only observable at the mail transport.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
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
import { createSessionsFeature, userSessionTable } from "../../sessions/index.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import { userEntity } from "../../user/schema/user.ts";
import {
  AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS,
  AUTH_EMAIL_ADDRESS_HOURLY_WINDOW_SECONDS,
  AUTH_EMAIL_RATE_LIMIT_MAX_REQUESTS,
  AUTH_EMAIL_RATE_LIMIT_WINDOW_SECONDS,
} from "../email-rate-limits.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthHandlers } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const emailTransport = createInMemoryTransport();
const MAILS_PER_ADDRESS = AUTH_EMAIL_RATE_LIMIT_MAX_REQUESTS;
const REQUESTS = MAILS_PER_ADDRESS + 1;

let stack: TestStack;
let nowMs = 1_700_000_000_000;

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
        passwordReset: {
          hmacSecret: randomBytes(32).toString("base64"),
          tokenTtlMinutes: 15,
          appUrl: "https://app.example.com/reset",
        },
      }),
      createAuthFoundationFeature(),
      createSessionsFeature(),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      passwordReset: {
        requestHandler: AuthHandlers.requestPasswordReset,
        confirmHandler: AuthHandlers.resetPassword,
      },
    },
    trustedProxyHops: 1,
    rateLimitNowMs: () => nowMs,
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    userSessionTable,
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  await stack.cleanup();
});

async function seedResettableUser(email: string): Promise<void> {
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    {
      email,
      passwordHash: await hashPassword("initial-pw!"),
      displayName: "Flooded",
    },
    TestUsers.systemAdmin,
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: "00000000-0000-4000-8000-000000000001",
    roles: ["User"],
  });
}

async function requestReset(email: string, ip: string): Promise<void> {
  const res = await stack.http.raw(
    "POST",
    "/api/auth/request-password-reset",
    { email },
    { "x-forwarded-for": ip },
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ isSuccess: true });
}

function mailsTo(email: string): number {
  return emailTransport.sent.filter((mail) => mail.to === email).length;
}

test("one caller is capped per address, and another caller still reaches the owner", async () => {
  const email = "flooded-reset@example.com";
  await seedResettableUser(email);

  for (let i = 0; i < REQUESTS; i += 1) await requestReset(email, "10.84.0.1");
  expect(mailsTo(email)).toBe(MAILS_PER_ADDRESS);

  await requestReset(email, "10.84.0.2");
  expect(mailsTo(email)).toBe(MAILS_PER_ADDRESS + 1);

  nowMs += AUTH_EMAIL_RATE_LIMIT_WINDOW_SECONDS * 1000;
  await requestReset(email, "10.84.0.1");
  expect(mailsTo(email)).toBe(MAILS_PER_ADDRESS + 2);
});

test("rotating IPs are stopped by the hourly ceiling per address", async () => {
  const email = "rotated-reset@example.com";
  await seedResettableUser(email);

  for (let i = 0; i < AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS + 2; i += 1) {
    await requestReset(email, `10.85.0.${i + 1}`);
  }
  expect(mailsTo(email)).toBe(AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS);

  nowMs += AUTH_EMAIL_ADDRESS_HOURLY_WINDOW_SECONDS * 1000;
  await requestReset(email, "10.85.1.1");
  expect(mailsTo(email)).toBe(AUTH_EMAIL_ADDRESS_HOURLY_MAX_REQUESTS + 1);
});
