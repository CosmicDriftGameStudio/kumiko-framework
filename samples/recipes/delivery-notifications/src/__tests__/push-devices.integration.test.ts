// Device mode of channel-push: no resolveToken, the signed-in app registers its own push token.
// 1. A user signs in and registers the device token of that session over HTTP
// 2. A ticket is assigned to the user, delivery fans the push out to the registered device
// 3. After logout the device is gone and the next ticket sends nothing

import { beforeAll, expect, test } from "bun:test";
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
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import {
  createSessionCallbacks,
  createSessionsFeature,
  type SessionCallbacks,
} from "@cosmicdrift/kumiko-bundled-features/sessions";
import { sessionCallbacksFromLateBound } from "@cosmicdrift/kumiko-bundled-features/sessions/testing";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLateBoundHolder, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { supportFeature } from "../feature";

const DEVICE_TOKEN = "apns-token-of-the-phone";
const EMAIL = "device@example.com";
const PASSWORD = "super-long-password";

const pushes = createInMemoryPushTransport();
const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
let userId: string;

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createAuthEmailPasswordFeature(),
    createAuthFoundationFeature(),
    createSessionsFeature(),
    createJobsFeature(),
    createDeliveryFeature(),
    createChannelPushFeature({ transport: pushes }),
    supportFeature,
  ],
  extraContext: (deps) => createDeliveryTestContext(deps, { idempotencyRedis: deps.redis }),
  authConfig: {
    ...sessionCallbacksFromLateBound(callbacks).asAuthConfig(),
    membershipQuery: "tenant:query:memberships",
    loginHandler: AuthHandlers.login,
  },
}));

beforeAll(async () => {
  callbacks.set(createSessionCallbacks({ db: stack.db }));
  const passwordHash = await hashPassword(PASSWORD);
  const user = await seedUser(stack.db, { email: EMAIL, passwordHash, displayName: "Support" });
  userId = user.id;
  await seedTenantMembership(stack.db, {
    userId,
    tenantId: testTenantId(1),
    roles: ["Support"],
  });
});

/** Signs the user in, like the app on one phone does, and answers with the calls it makes. */
async function signedInApp() {
  const login = await stack.http.raw("POST", "/api/auth/login", {
    email: EMAIL,
    password: PASSWORD,
  });
  expect(login.status).toBe(200);
  const { token } = (await login.json()) as { token: string };
  const post = async (path: string, body?: unknown) => {
    const response = await stack.http.raw("POST", path, body, { Authorization: `Bearer ${token}` });
    expect(response.status).toBe(200);
  };
  return {
    registerDevice: () =>
      post("/api/write", {
        type: PushDeviceHandlers.registerDevice,
        payload: { platform: "ios", token: DEVICE_TOKEN },
      }),
    assignTicket: (title: string) =>
      post("/api/write", {
        type: "support:write:ticket:create",
        payload: { title, assigneeId: userId, priority: "normal", status: "open" },
      }),
    signOut: () => post("/api/auth/logout"),
  };
}

test("a registered device gets the ticket push until its session is signed out", async () => {
  const phone = await signedInApp();
  await phone.registerDevice();

  await phone.assignTicket("Printer on fire");
  // The text shows on the lock screen, so it does not name the ticket.
  expect(pushes.sent).toMatchObject([
    { token: DEVICE_TOKEN, body: "A ticket was assigned to you." },
  ]);

  const otherSession = await signedInApp();
  await phone.signOut();
  pushes.sent.length = 0;
  await otherSession.assignTicket("Second");
  expect(pushes.sent).toHaveLength(0);
});
