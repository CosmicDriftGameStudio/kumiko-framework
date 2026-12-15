// With an active PII-KMS the user row holds ciphertext, so a mailed link must be bound to the
// decrypted address: an update that keeps the address leaves the link valid, an address change
// kills it, and a destroyed subject key (erasure) can never redeem one.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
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
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { seedUser } from "../seeding.ts";
import { AuthErrors, AuthHandlers, LOGIN_LINK_SESSION_EXCHANGE_METHOD } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

const BIDX_KEY = Buffer.alloc(32, 7).toString("base64");
const EMAIL = "kms-link@example.com";

const emailTransport = createInMemoryTransport();
let stack: TestStack;
let userId: string;
let kms: InMemoryKmsAdapter;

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
        loginLink: { appUrl: "https://app.example.com/login/link" },
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver(),
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginErrorStatusMap: { [AuthErrors.invalidLoginLink]: 422 },
      loginLink: { requestHandler: AuthHandlers.requestLoginLink },
      sessionExchangeHandlers: {
        [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: AuthHandlers.loginWithLink,
      },
    },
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
  // KMS and blind-index key must be set before seeding so the rows are encrypted like in production.
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
  configureBlindIndexKey(BIDX_KEY);
  await resetTestTables(stack.db, [userTable, tenantMembershipsTable, tenantTable, eventsTable]);
  await stack.redis.flushNamespace();
  emailTransport.sent.length = 0;

  const tenantId = crypto.randomUUID() as `${string}-${string}-${string}-${string}-${string}`;
  await seedTenant(stack.db, { id: tenantId, key: `kms-${tenantId.slice(0, 8)}`, name: "KMS" });
  ({ id: userId } = await seedUser(stack.db, {
    email: EMAIL,
    displayName: "Kms",
    emailVerified: true,
  }));
  await seedTenantMembership(stack.db, { userId, tenantId, roles: ["User"] });
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

async function requestedToken(): Promise<string> {
  const res = await stack.http.raw("POST", "/api/auth/request-login-link", { email: EMAIL });
  expect(res.status).toBe(200);
  const text = emailTransport.sent.at(-1)?.text ?? "";
  const token = /[?&]token=([\w.-]+)/.exec(text)?.[1];
  if (!token) throw new Error("no token in mail");
  return token;
}

function redeem(token: string): Promise<Response> {
  return stack.http.raw("POST", "/api/auth/session-exchange", {
    method: LOGIN_LINK_SESSION_EXCHANGE_METHOD,
    payload: { token },
  });
}

describe("mailed login link with an encrypted address", () => {
  test("a row update that keeps the address leaves the link valid", async () => {
    const token = await requestedToken();

    await updateUserViaEventStore(stack.db, userId, { email: EMAIL, displayName: "Renamed" });

    expect((await redeem(token)).status).toBe(200);
  });

  test("an address change makes the link invalid", async () => {
    const token = await requestedToken();

    await updateUserViaEventStore(stack.db, userId, { email: "moved-kms@example.com" });

    expect((await redeem(token)).status).toBe(422);
  });

  test("a destroyed subject key makes the link invalid instead of failing", async () => {
    const token = await requestedToken();

    await kms.eraseKey({ kind: "user", userId });

    expect((await redeem(token)).status).toBe(422);
  });
});
