// Device mode of channel-push: no resolveToken, the signed-in app registers its own push token.
// 1. A user signs in and registers the device token of that session over HTTP
// 2. A ticket is assigned to the user, delivery fans the push out to the registered device
// 3. After logout the device is gone and the next ticket sends nothing

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  AuthHandlers,
  createAuthEmailPasswordFeature,
  hashPassword,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  createChannelPushFeature,
  createInMemoryPushTransport,
  PushDeviceHandlers,
} from "@cosmicdrift/kumiko-bundled-features/channel-push";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  notificationPreferencesTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import {
  createSessionCallbacks,
  createSessionsFeature,
  type SessionCallbacks,
} from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  sessionCallbacksFromLateBound,
  withMintedSession,
} from "@cosmicdrift/kumiko-bundled-features/sessions/testing";
import {
  createTenantFeature,
  TenantQueries,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature, UserHandlers } from "@cosmicdrift/kumiko-bundled-features/user";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLateBoundHolder } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { supportFeature, ticketTable } from "../feature";

const TENANT = testTenantId(1);
const DEVICE_TOKEN = "apns-token-of-the-phone";
const PASSWORD = "super-long-password";

const pushTransport = createInMemoryPushTransport();
const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");

let stack: TestStack;

beforeAll(async () => {
  const bound = sessionCallbacksFromLateBound(callbacks);
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createJobsFeature(),
      createDeliveryFeature(),
      createChannelPushFeature({ transport: pushTransport }),
      supportFeature,
    ],
    extraContext: (deps) =>
      createDeliveryTestContext(deps, {
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        idempotencyRedis: deps.redis,
      }),
    authConfig: {
      ...bound.asAuthConfig(),
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
  });
  callbacks.set(createSessionCallbacks({ db: stack.db }));
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    ticketTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

async function createSupportUser(email: string): Promise<string> {
  const actor = await withMintedSession(
    (user, meta) => callbacks.get().sessionCreator(user, meta),
    TestUsers.systemAdmin,
  );
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email, passwordHash: await hashPassword(PASSWORD), displayName: "Support" },
    actor,
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT,
    roles: ["Support"],
  });
  return created.id;
}

async function login(email: string): Promise<string> {
  const res = await stack.http.raw("POST", "/api/auth/login", { email, password: PASSWORD });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

describe("channel-push device mode", () => {
  test("a registered device gets the ticket push until its session is signed out", async () => {
    const userId = await createSupportUser("device@example.com");
    const token = await login("device@example.com");

    const registered = await stack.http.raw(
      "POST",
      "/api/write",
      {
        type: PushDeviceHandlers.registerDevice,
        payload: { platform: "ios", token: DEVICE_TOKEN },
      },
      bearer(token),
    );
    expect(registered.status).toBe(200);

    const assign = (title: string) =>
      stack.http.raw(
        "POST",
        "/api/write",
        {
          type: "support:write:ticket:create",
          payload: { title, assigneeId: userId, priority: "normal", status: "open" },
        },
        bearer(token),
      );

    expect((await assign("Printer on fire")).status).toBe(200);
    expect(pushTransport.sent.map((message) => message.token)).toEqual([DEVICE_TOKEN]);
    expect(pushTransport.sent[0]?.body).toBe("A ticket was assigned to you.");
    expect(pushTransport.sent[0]?.body).not.toContain("Printer on fire");

    const second = await login("device@example.com");
    expect(
      (await stack.http.raw("POST", "/api/auth/logout", undefined, bearer(token))).status,
    ).toBe(200);
    pushTransport.sent.length = 0;
    const afterLogout = await stack.http.raw(
      "POST",
      "/api/write",
      {
        type: "support:write:ticket:create",
        payload: { title: "Second", assigneeId: userId, priority: "normal", status: "open" },
      },
      bearer(second),
    );
    expect(afterLogout.status).toBe(200);
    expect(pushTransport.sent).toHaveLength(0);
  });
});
