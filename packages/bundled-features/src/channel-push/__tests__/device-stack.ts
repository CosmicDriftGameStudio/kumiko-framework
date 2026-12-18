// Shared stack for the my-devices and test-alarm suites: real sessions and jobs, an in-memory
// push transport, and an app tenant whose users sign in over the real login route.

import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import type { SessionCreator } from "@cosmicdrift/kumiko-framework/api";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { discardQueuedJobs } from "@cosmicdrift/kumiko-framework/jobs";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createLateBoundHolder,
  createTestEnvelopeCipher,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import {
  createDeliveryFeature,
  DELIVERY_KILL_SWITCH_EXTENSION_KEY,
  deliveryAttemptsTable,
  type KillSwitchResolver,
  notificationPreferencesTable,
} from "../../delivery/index.ts";
import { createJobsFeature } from "../../jobs/feature.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound } from "../../sessions/testing.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { pushDeviceEntity } from "../entity.ts";
import { pushDeviceTable } from "../executor.ts";
import { createChannelPushFeature } from "../feature.ts";
import { createInMemoryPushTransport } from "../types.ts";

export const DEVICE_TENANT = testTenantId(1);
const DEVICE_QUEUE_LABEL = "channel-push-test-alarm";
export const DEVICE_PASSWORD = "pw-long-enough";

// A session user whose session id is known, so tests can compare and revoke by it.
export type SignedInUser = SessionUser & { readonly sid: string };

export type DeviceStack = {
  readonly stack: TestStack;
  readonly h: ReturnType<typeof makeSessionHelpers>;
  readonly transport: ReturnType<typeof createInMemoryPushTransport>;
  // A session in another administration, as if the person had signed in there on another device.
  readonly mintSession: SessionCreator;
  // Runs a job now: dispatch, then wait until the queue is empty.
  readonly runJob: (name: string, payload: Record<string, unknown>) => Promise<void>;
  readonly reset: () => Promise<void>;
};

export async function setupDeviceStack(
  options: { testSound?: boolean; isChannelKilled?: KillSwitchResolver } = {},
): Promise<DeviceStack> {
  const transport = createInMemoryPushTransport();
  const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const bound = sessionCallbacksFromLateBound(callbacks);

  const queueNamePrefix = testRunQueueNamePrefix(DEVICE_QUEUE_LABEL);
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createJobsFeature(),
      createDeliveryFeature(),
      createChannelPushFeature({ transport, testSound: options.testSound }),
    ],
    extraContext: () => ({
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
      ...(options.isChannelKilled && {
        [DELIVERY_KILL_SWITCH_EXTENSION_KEY]: options.isChannelKilled,
      }),
    }),
    authConfig: {
      ...bound.asAuthConfig(),
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
    jobs: {
      consumerLane: "worker",
      queueNamePrefix,
    },
  });
  callbacks.set(createSessionCallbacks({ db: stack.db }));
  const mintSession = bound.asAuthConfig().sessionCreator;
  if (mintSession === undefined) {
    throw new Error("device stack: the session callbacks provide no sessionCreator");
  }
  const jobRunner = stack.jobRunner;
  if (jobRunner === undefined) throw new Error("device stack: the test stack has no job runner");
  const h = makeSessionHelpers(stack, DEVICE_TENANT, mintSession);

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, pushDeviceEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedTenant(stack.db, { id: DEVICE_TENANT, key: "devices", name: "Devices" });

  return {
    stack,
    h,
    transport,
    mintSession,
    runJob: async (name, payload) => {
      await jobRunner.dispatch(name, payload);
      await stack.drainJobs();
    },
    reset: async () => {
      await discardQueuedJobs({ redisUrl: stack.redis.redisUrl, queueNamePrefix });
      transport.sent.length = 0;
      await resetTestTables(stack.db, [
        userTable,
        tenantMembershipsTable,
        userSessionTable,
        pushDeviceTable,
        deliveryAttemptsTable,
      ]);
      await stack.redis.flushNamespace();
    },
  };
}
