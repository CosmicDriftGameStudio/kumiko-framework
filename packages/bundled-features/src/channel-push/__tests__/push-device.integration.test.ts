// channel-push devices over the real stack: two logins of one user each register a device, a
// notification fans out to both, a logout removes exactly its device.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createLateBoundHolder,
  createTestEnvelopeCipher,
  resetTestTables,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  deliveryAttemptsTable,
  notificationPreferencesTable,
} from "../../delivery/index.ts";
import { createJobsFeature } from "../../jobs/feature.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound } from "../../sessions/testing.ts";
import { createTenantFeature, TenantQueries } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { PushDeviceHandlers } from "../constants.ts";
import { pushDeviceEntity } from "../entity.ts";
import { pushDeviceTable } from "../executor.ts";
import { createChannelPushFeature } from "../feature.ts";
import { createInMemoryPushTransport, type PushMessage } from "../types.ts";

const TENANT = testTenantId(1);
const PROBE_NOTIFICATION = "push-probe:notify:ping";
const PROBE_NOTIFY_HANDLER = "push-probe:write:ping";
const PASSWORD = "pw-long-enough";

const recording = createInMemoryPushTransport();
const transport = {
  sent: recording.sent,
  failing: false,
  async send(message: PushMessage): Promise<void> {
    if (this.failing) throw new Error(`provider rejected ${message.token}`);
    await recording.send(message);
  },
};

const loggedLines: string[] = [];
const recordingLogger: Logger = {
  info: () => {},
  debug: () => {},
  warn: (msg, data) => {
    loggedLines.push(`${msg} ${JSON.stringify(data ?? {})}`);
  },
  error: (msg, data) => {
    loggedLines.push(`${msg} ${JSON.stringify(data ?? {})}`);
  },
  child: () => recordingLogger,
};

const probeFeature = defineFeature("push-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "ping",
    variables: { text: templateVariable.text({ required: true }) },
    templates: {
      push: (data) => ({ title: "Ping", body: String(data["text"]) }),
    },
  });
  r.writeHandler({
    name: "ping",
    schema: z.object({ userId: z.string() }),
    access: { roles: ["User"] },
    handler: async (event, ctx) => {
      if (ctx.notify === undefined) throw new Error("mount the delivery feature");
      await ctx.notify(PROBE_NOTIFICATION, {
        to: event.payload.userId,
        data: { text: "hello" },
      });
      return { isSuccess: true as const, data: {} };
    },
  });
});

let stack: TestStack;
let h: ReturnType<typeof makeSessionHelpers>;

beforeAll(async () => {
  const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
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
      createChannelPushFeature({ transport }),
      probeFeature,
    ],
    extraContext: (deps) => ({
      configResolver: resolver,
      configEncryption: encryption,
      ...createDeliveryTestContext(deps, {
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        idempotencyRedis: deps.redis,
        log: recordingLogger,
      }),
    }),
    authConfig: {
      ...bound.asAuthConfig(),
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
    jobs: {
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix("channel-push-devices"),
    },
  });
  callbacks.set(createSessionCallbacks({ db: stack.db }));
  h = makeSessionHelpers(stack, TENANT, bound.asAuthConfig().sessionCreator);

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, pushDeviceEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  transport.sent.length = 0;
  transport.failing = false;
  loggedLines.length = 0;
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    userSessionTable,
    pushDeviceTable,
    deliveryAttemptsTable,
    eventsTable,
  ]);
  await stack.redis.flushNamespace();
});

async function registerDevice(token: string, platform: "ios" | "android", device: string) {
  return h.authedPost("/api/write", token, {
    type: PushDeviceHandlers.registerDevice,
    payload: { platform, token: device },
  });
}

async function ping(token: string, userId: string) {
  const res = await h.authedPost("/api/write", token, {
    type: PROBE_NOTIFY_HANDLER,
    payload: { userId },
  });
  expect(res.status).toBe(200);
}

describe("channel-push devices", () => {
  test("a notification reaches every device of the user, a logout removes only its own", async () => {
    const { userId } = await h.seedUser("two-devices@example.com", PASSWORD);
    const phone = await h.login("two-devices@example.com", PASSWORD);
    const tablet = await h.login("two-devices@example.com", PASSWORD);
    expect((await registerDevice(phone.token, "ios", "token-phone")).status).toBe(200);
    expect((await registerDevice(tablet.token, "android", "token-tablet")).status).toBe(200);

    await ping(phone.token, userId);
    expect(transport.sent.map((message) => message.token).sort()).toEqual([
      "token-phone",
      "token-tablet",
    ]);

    // The revoke lives in the /auth/logout route; the logout write handler only acknowledges.
    const logout = await h.authedPost("/api/auth/logout", phone.token);
    expect(logout.status).toBe(200);
    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      await stack.drainJobs();
      const rows = await selectMany<{ sessionId: string }>(stack.db, pushDeviceTable, {});
      expect(rows.map((row) => row.sessionId)).toEqual([tablet.sid]);
    });

    transport.sent.length = 0;
    await ping(tablet.token, userId);
    expect(transport.sent.map((message) => message.token)).toEqual(["token-tablet"]);
  });

  test("registering again from the same session replaces the token", async () => {
    const { userId } = await h.seedUser("replace@example.com", PASSWORD);
    const session = await h.login("replace@example.com", PASSWORD);
    await registerDevice(session.token, "ios", "token-old");
    expect((await registerDevice(session.token, "android", "token-new")).status).toBe(200);

    const rows = await selectMany<{ platform: string }>(stack.db, pushDeviceTable, {});
    expect(rows).toHaveLength(1);
    expect(rows[0]?.platform).toBe("android");

    await ping(session.token, userId);
    expect(transport.sent.map((message) => message.token)).toEqual(["token-new"]);
  });

  test("a second user registers their own device and never touches another user's", async () => {
    const first = await h.seedUser("owner@example.com", PASSWORD);
    const second = await h.seedUser("other@example.com", PASSWORD);
    const firstSession = await h.login("owner@example.com", PASSWORD);
    const secondSession = await h.login("other@example.com", PASSWORD);
    await registerDevice(firstSession.token, "ios", "token-owner");
    await registerDevice(secondSession.token, "ios", "token-other");

    const rows = await selectMany<{ userId: string; sessionId: string }>(
      stack.db,
      pushDeviceTable,
      {},
    );
    expect(rows.map((row) => `${row.userId}:${row.sessionId}`).sort()).toEqual(
      [`${first.userId}:${firstSession.sid}`, `${second.userId}:${secondSession.sid}`].sort(),
    );

    await ping(secondSession.token, first.userId);
    expect(transport.sent.map((message) => message.token)).toEqual(["token-owner"]);
  });

  test("when every transport call fails the attempt is send_failed and no token is logged", async () => {
    const { userId } = await h.seedUser("all-fail@example.com", PASSWORD);
    const session = await h.login("all-fail@example.com", PASSWORD);
    await registerDevice(session.token, "ios", "token-secret-value");
    transport.failing = true;
    await ping(session.token, userId);

    const attempts = await selectMany<Record<string, unknown>>(stack.db, deliveryAttemptsTable, {
      recipientId: userId,
      channel: "push",
    });
    expect(attempts.map((attempt) => [attempt["status"], attempt["error"]])).toEqual([
      ["failed", "send_failed"],
    ]);
    expect(JSON.stringify(attempts)).not.toContain("token-secret-value");
  });

  test("the same token under another user's session removes the previous owner's device", async () => {
    const first = await h.seedUser("handed-over-a@example.com", PASSWORD);
    const second = await h.seedUser("handed-over-b@example.com", PASSWORD);
    const firstSession = await h.login("handed-over-a@example.com", PASSWORD);
    const secondSession = await h.login("handed-over-b@example.com", PASSWORD);
    await registerDevice(firstSession.token, "ios", "token-shared-phone");
    expect((await registerDevice(secondSession.token, "ios", "token-shared-phone")).status).toBe(
      200,
    );

    const rows = await selectMany<{ userId: string }>(stack.db, pushDeviceTable, {});
    expect(rows.map((row) => row.userId)).toEqual([second.userId]);

    await ping(secondSession.token, first.userId);
    expect(transport.sent).toHaveLength(0);
    await ping(secondSession.token, second.userId);
    expect(transport.sent.map((message) => message.token)).toEqual(["token-shared-phone"]);
  });

  test("a failing device is logged with its platform and id, without the token", async () => {
    const { userId } = await h.seedUser("log-fail@example.com", PASSWORD);
    const session = await h.login("log-fail@example.com", PASSWORD);
    await registerDevice(session.token, "android", "token-secret-value");
    transport.failing = true;
    await ping(session.token, userId);

    const rows = await selectMany<{ id: string }>(stack.db, pushDeviceTable, {});
    const logged = loggedLines.join("\n");
    expect(logged).toContain("push device send failed: Error");
    expect(logged).toContain('"platform":"android"');
    expect(logged).toContain(rows[0]?.id ?? "missing-device-row");
    expect(logged).not.toContain("token-secret-value");
  });

  test("two sessions registering the same token at once leave exactly one device", async () => {
    await h.seedUser("race-a@example.com", PASSWORD);
    await h.seedUser("race-b@example.com", PASSWORD);
    const first = await h.login("race-a@example.com", PASSWORD);
    const second = await h.login("race-b@example.com", PASSWORD);

    const [firstResult, secondResult] = await Promise.all([
      registerDevice(first.token, "ios", "token-raced-phone"),
      registerDevice(second.token, "ios", "token-raced-phone"),
    ]);
    expect(firstResult.status).toBe(200);
    expect(secondResult.status).toBe(200);

    const rows = await selectMany<{ sessionId: string }>(stack.db, pushDeviceTable, {});
    expect(rows).toHaveLength(1);
  });

  test("an expired session gets no push and leaves the user without an address", async () => {
    const { userId } = await h.seedUser("expired@example.com", PASSWORD);
    const expired = await h.login("expired@example.com", PASSWORD);
    const live = await h.login("expired@example.com", PASSWORD);
    await registerDevice(expired.token, "ios", "token-expired");
    await registerDevice(live.token, "android", "token-live");
    await updateMany(
      stack.db,
      userSessionTable,
      { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
      { id: expired.sid },
    );

    await ping(live.token, userId);
    expect(transport.sent.map((message) => message.token)).toEqual(["token-live"]);

    await updateMany(
      stack.db,
      userSessionTable,
      { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
      { id: live.sid },
    );
    transport.sent.length = 0;
    const other = await h.login("expired@example.com", PASSWORD);
    await ping(other.token, userId);
    expect(transport.sent).toHaveLength(0);
    const attempts = await selectMany<{ error: string | null }>(stack.db, deliveryAttemptsTable, {
      recipientId: userId,
      channel: "push",
    });
    expect(attempts.map((attempt) => attempt.error)).toContain("no_address");
  });

  test("the dead-session sweep removes the device of an expired session and keeps a live one", async () => {
    await h.seedUser("sweep@example.com", PASSWORD);
    const expired = await h.login("sweep@example.com", PASSWORD);
    const live = await h.login("sweep@example.com", PASSWORD);
    await registerDevice(expired.token, "ios", "token-expired");
    await registerDevice(live.token, "android", "token-live");
    await updateMany(
      stack.db,
      userSessionTable,
      { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
      { id: expired.sid },
    );

    if (!stack.jobRunner) throw new Error("setupTestStack({ jobs }) did not wire a jobRunner");
    await stack.jobRunner.dispatch("channel-push:job:remove-dead-session-devices", {});
    await stack.drainJobs();

    const rows = await selectMany<{ sessionId: string }>(stack.db, pushDeviceTable, {});
    expect(rows.map((row) => row.sessionId)).toEqual([live.sid]);
  });

  test("a user without a device ends in no_address and nothing is sent", async () => {
    const { userId } = await h.seedUser("no-device@example.com", PASSWORD);
    const session = await h.login("no-device@example.com", PASSWORD);
    await ping(session.token, userId);

    expect(transport.sent).toHaveLength(0);
    const attempts = await selectMany<{ channel: string; error: string | null }>(
      stack.db,
      deliveryAttemptsTable,
      { recipientId: userId, channel: "push" },
    );
    expect(attempts.map((attempt) => attempt.error)).toEqual(["no_address"]);
  });
});
