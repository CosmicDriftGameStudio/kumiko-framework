// signup-request limits each client IP per hour. Over the limit the route still answers 200
// (anti-enumeration), so the cap is only observable at the mail transport.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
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
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { SIGNUP_REQUEST_IP_RATE_LIMIT } from "../handlers/signup-request.write.ts";
import { AuthHandlers } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const APP_ACTIVATION_URL = "https://app.example.com/signup/complete";
const IP_LIMIT = SIGNUP_REQUEST_IP_RATE_LIMIT.limit;
const REFILL_SECONDS = SIGNUP_REQUEST_IP_RATE_LIMIT.windowSeconds / IP_LIMIT;
const FIRST_IP = "10.90.0.1";
const OTHER_IP = "10.90.0.2";

const emailTransport = createInMemoryTransport();

let stack: TestStack;
let nowMs = 1_700_000_000_000;

beforeAll(async () => {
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
        signup: { tokenTtlMinutes: 60, appUrl: APP_ACTIVATION_URL },
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver(),
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      signup: {
        requestHandler: AuthHandlers.signupRequest,
        confirmHandler: AuthHandlers.signupConfirm,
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
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  emailTransport.sent.length = 0;
  await stack.redis.flushNamespace();
});

async function requestSignup(email: string, ip: string): Promise<void> {
  const res = await stack.http.raw(
    "POST",
    "/api/auth/signup-request",
    { email },
    { "x-forwarded-for": ip },
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ isSuccess: true });
}

function emailOf(index: number): string {
  return `visitor-${index}@example.com`;
}

test("one IP gets its allowance at once, then requests stay silent until the bucket refills", async () => {
  for (let i = 0; i < IP_LIMIT; i += 1) await requestSignup(emailOf(i), FIRST_IP);
  expect(emailTransport.sent).toHaveLength(IP_LIMIT);

  await requestSignup(emailOf(IP_LIMIT), FIRST_IP);
  expect(emailTransport.sent).toHaveLength(IP_LIMIT);

  // Past the old one-minute window: the old limit would have refilled completely here.
  nowMs += 61 * 1000;
  await requestSignup(emailOf(IP_LIMIT + 1), FIRST_IP);
  expect(emailTransport.sent).toHaveLength(IP_LIMIT);

  nowMs += (REFILL_SECONDS + 1) * 1000 - 61 * 1000;
  await requestSignup(emailOf(IP_LIMIT + 2), FIRST_IP);
  expect(emailTransport.sent).toHaveLength(IP_LIMIT + 1);
  await requestSignup(emailOf(IP_LIMIT + 3), FIRST_IP);
  expect(emailTransport.sent).toHaveLength(IP_LIMIT + 1);
});

test("another IP is served at once while the first one is exhausted", async () => {
  for (let i = 0; i < IP_LIMIT + 1; i += 1) await requestSignup(emailOf(i), FIRST_IP);
  expect(emailTransport.sent).toHaveLength(IP_LIMIT);

  await requestSignup("other-visitor@example.com", OTHER_IP);
  expect(emailTransport.sent).toHaveLength(IP_LIMIT + 1);
  expect(emailTransport.sent.at(-1)?.to).toBe("other-visitor@example.com");
});
