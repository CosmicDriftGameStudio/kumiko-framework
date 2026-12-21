// channel-push devices over the real stack: two logins of one user each register a device, a
// notification fans out to both, a logout removes exactly its device.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import type { SessionCreator } from "@cosmicdrift/kumiko-framework/api";
import { createTenantDb, selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type NotifyFactory,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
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
  buildChannelContext,
  createDeliveryFeature,
  createDeliveryTestContext,
  deliveryAttemptsTable,
  notificationPreferencesTable,
  withSystemDbFor,
} from "../../delivery/index.ts";
import { createDeliveryNotifyFactory } from "../../delivery/notify-factory.ts";
import { createJobsFeature } from "../../jobs/feature.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound } from "../../sessions/testing.ts";
import {
  createTenantFeature,
  TenantHandlers,
  TenantQueries,
  tenantInvitationEntity,
} from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { PushDeviceHandlers, PushDeviceQueries } from "../constants.ts";
import { pushDeviceEntity } from "../entity.ts";
import { pushDeviceTable } from "../executor.ts";
import { createChannelPushFeature } from "../feature.ts";
import { createPushChannel } from "../push-channel.ts";
import { pushDeviceUserIds, tenantHasPushDevices } from "../tenant-devices.ts";
import { pushTokenHashOf } from "../token-hash.ts";
import { createInMemoryPushTransport, type PushMessage, PushPermanentError } from "../types.ts";

const TENANT = testTenantId(1);
const PROBE_NOTIFICATION = "push-probe:notify:ping";
const PROBE_NOTIFY_HANDLER = "push-probe:write:ping";
const PASSWORD = "pw-long-enough";

const recording = createInMemoryPushTransport();
const transport = {
  sent: recording.sent,
  transientFailuresLeft: 0,
  failure: undefined as "transient" | "permanent" | "unregistered" | undefined,
  async send(message: PushMessage): Promise<void> {
    if (this.transientFailuresLeft > 0) {
      this.transientFailuresLeft -= 1;
      throw new Error(`provider rejected ${message.token}`);
    }
    if (this.failure === "unregistered") throw new PushPermanentError("DeviceNotRegistered");
    if (this.failure === "permanent") throw new PushPermanentError("MessageTooBig");
    if (this.failure === "transient") throw new Error(`provider rejected ${message.token}`);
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
  // The only kind of message that reaches devices signed in to another tenant.
  r.notification({
    name: "alarm",
    templates: {
      push: (data) => ({ title: "Alarm", target: data["target"], pushData: data["pushData"] }),
    },
    catalog: {
      kind: "alarm",
      category: "outages",
      channels: { push: "on" },
      timeToLiveMinutes: 10,
    },
  });
  r.writeHandler({
    name: "raise",
    schema: z.object({ userId: z.string() }),
    access: { roles: ["User"] },
    handler: async (event, ctx) => {
      if (ctx.notify === undefined) throw new Error("mount the delivery feature");
      await ctx.notify("push-probe:notify:alarm", {
        to: event.payload.userId,
        data: {
          customerName: "Ada Lovelace",
          target: { screenId: "push-probe:screen:monitor", entityId: "7" },
          pushData: { screen: "monitors", id: "7", BEFORE_START: true, target: "overwritten" },
        },
      });
      return { isSuccess: true as const, data: {} };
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
let deliverThroughJobs = false;
let h: ReturnType<typeof makeSessionHelpers>;
let mintSession: SessionCreator;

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
    extraContext: (deps) => {
      const deliveryOptions = {
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        idempotencyRedis: deps.redis,
        log: recordingLogger,
      };
      const inline = createDeliveryTestContext(deps, deliveryOptions);
      const inlineFactory = createDeliveryNotifyFactory(inline.deliveryService);
      const jobsFactory = createDeliveryNotifyFactory(
        createDeliveryTestContext(deps, { ...deliveryOptions, addressCipher: encryption })
          .deliveryService,
      );
      return {
        configResolver: resolver,
        configEncryption: encryption,
        ...inline,
        // Without an address cipher the delivery runs a queued channel inline; one test needs the job.
        _notifyFactory: (...args: Parameters<NotifyFactory>) =>
          (deliverThroughJobs ? jobsFactory : inlineFactory)(...args),
      };
    },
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
  const sessionCreator = bound.asAuthConfig().sessionCreator;
  if (sessionCreator === undefined) {
    throw new Error("test setup: the session callbacks provide no sessionCreator");
  }
  mintSession = sessionCreator;
  h = makeSessionHelpers(stack, TENANT, mintSession);

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantInvitationEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, pushDeviceEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  for (const id of [TENANT, testTenantId(2), testTenantId(3)]) {
    await seedTenant(stack.db, { id, key: `t-${id}`, name: "Tenant" });
  }
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  transport.sent.length = 0;
  transport.failure = undefined;
  transport.transientFailuresLeft = 0;
  deliverThroughJobs = false;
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

  test("a catalog push reaches the transport with the named fields next to the unchanged target", async () => {
    const { userId } = await h.seedUser("push-data@example.com", PASSWORD);
    const session = await h.login("push-data@example.com", PASSWORD);
    await registerDevice(session.token, "ios", "token-push-data");

    const res = await h.authedPost("/api/write", session.token, {
      type: "push-probe:write:raise",
      payload: { userId },
    });
    expect(res.status).toBe(200);

    expect(transport.sent.map((message) => message.data)).toEqual([
      {
        screen: "monitors",
        id: "7",
        BEFORE_START: true,
        target: { screenId: "push-probe:screen:monitor", entityId: "7" },
      },
    ]);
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
    transport.failure = "permanent";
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

  test("releasing a token removes the previous owner's device and registers nothing for the caller", async () => {
    const first = await h.seedUser("released-a@example.com", PASSWORD);
    await h.seedUser("released-b@example.com", PASSWORD);
    const firstSession = await h.login("released-a@example.com", PASSWORD);
    const secondSession = await h.login("released-b@example.com", PASSWORD);
    await registerDevice(firstSession.token, "ios", "token-released-phone");
    const released = await h.authedPost("/api/write", secondSession.token, {
      type: PushDeviceHandlers.releaseDeviceToken,
      payload: { token: "token-released-phone" },
    });
    expect(released.status).toBe(200);

    expect(await selectMany(stack.db, pushDeviceTable, {})).toHaveLength(0);
    await ping(secondSession.token, first.userId);
    expect(transport.sent).toHaveLength(0);
  });

  test("releasing a token keeps the caller's own device", async () => {
    const { userId } = await h.seedUser("released-own@example.com", PASSWORD);
    const session = await h.login("released-own@example.com", PASSWORD);
    await registerDevice(session.token, "ios", "token-released-own");
    const released = await h.authedPost("/api/write", session.token, {
      type: PushDeviceHandlers.releaseDeviceToken,
      payload: { token: "token-released-own" },
    });
    expect(released.status).toBe(200);

    const rows = await selectMany<{ userId: string }>(stack.db, pushDeviceTable, {});
    expect(rows.map((row) => row.userId)).toEqual([userId]);
  });

  test("a failing device is logged with its platform and id, without the token", async () => {
    const { userId } = await h.seedUser("log-fail@example.com", PASSWORD);
    const session = await h.login("log-fail@example.com", PASSWORD);
    await registerDevice(session.token, "android", "token-secret-value");
    transport.failure = "permanent";
    await ping(session.token, userId);

    const rows = await selectMany<{ id: string }>(stack.db, pushDeviceTable, {});
    const logged = loggedLines.join("\n");
    expect(logged).toContain("push device send failed: PushPermanentError");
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
  describe("device channel send", () => {
    const alarm = { notificationType: PROBE_NOTIFICATION, title: "Alarm", body: "down", data: {} };

    async function channelSend(userId: string) {
      const ctx = withSystemDbFor(
        buildChannelContext(
          stack.db,
          stack.registry,
          undefined,
          TENANT,
          undefined,
          undefined,
          undefined,
          undefined,
          recordingLogger,
        ),
        stack.db,
        "push",
      );
      return { ctx, send: () => createPushChannel({ transport }).send(userId, alarm, ctx) };
    }

    test("when no device is reached and a failure was transient the send throws so the job tries again", async () => {
      const { userId } = await h.seedUser("retry@example.com", PASSWORD);
      const session = await h.login("retry@example.com", PASSWORD);
      await registerDevice(session.token, "ios", "token-secret-value");
      transport.failure = "transient";
      const { send } = await channelSend(userId);
      const failure = await send().then(
        () => undefined,
        (err: unknown) => err,
      );
      expect(failure).toBeInstanceOf(Error);
      expect(String(failure)).toBe("Error: send_failed");
      expect(String(failure)).not.toContain("token-secret-value");
    });

    async function sendWithFailingTablet(failures: number) {
      const { userId } = await h.seedUser("partial@example.com", PASSWORD);
      const phone = await h.login("partial@example.com", PASSWORD);
      const tablet = await h.login("partial@example.com", PASSWORD);
      await registerDevice(phone.token, "ios", "token-phone");
      await registerDevice(tablet.token, "android", "token-tablet");
      let tabletAttempts = 0;
      const partial = {
        async send(message: PushMessage): Promise<void> {
          if (message.token === "token-tablet") {
            tabletAttempts += 1;
            if (tabletAttempts <= failures) throw new Error("provider down");
          }
          await recording.send(message);
        },
      };
      const { ctx } = await channelSend(userId);
      const result = await createPushChannel({ transport: partial, retryDelaysMs: [0, 0] }).send(
        userId,
        alarm,
        ctx,
      );
      expect(result).toEqual({ status: "sent", address: userId });
      return { tabletAttempts, delivered: transport.sent.map((message) => message.token) };
    }

    test("a device that missed the message gets it on a retry, the others do not get it twice", async () => {
      const { tabletAttempts, delivered } = await sendWithFailingTablet(2);
      expect(delivered).toEqual(["token-phone", "token-tablet"]);
      expect(tabletAttempts).toBe(3);
    });

    test("a device that keeps failing is given up after the retries, the send stays sent", async () => {
      const { tabletAttempts, delivered } = await sendWithFailingTablet(Number.POSITIVE_INFINITY);
      expect(delivered).toEqual(["token-phone"]);
      expect(tabletAttempts).toBe(3);
    });

    test("only permanent failures end as failed without a throw", async () => {
      const { userId } = await h.seedUser("permanent@example.com", PASSWORD);
      const session = await h.login("permanent@example.com", PASSWORD);
      await registerDevice(session.token, "ios", "token-phone");
      transport.failure = "permanent";
      const { send } = await channelSend(userId);
      expect(await send()).toEqual({ status: "failed", error: "send_failed", address: userId });
      expect(await selectMany(stack.db, pushDeviceTable, {})).toHaveLength(1);
    });

    test("a device the transport reports as unregistered is removed, the live one stays", async () => {
      const { userId } = await h.seedUser("dead@example.com", PASSWORD);
      const phone = await h.login("dead@example.com", PASSWORD);
      const tablet = await h.login("dead@example.com", PASSWORD);
      await registerDevice(phone.token, "ios", "token-dead");
      await registerDevice(tablet.token, "android", "token-alive");
      const selective = {
        async send(message: PushMessage): Promise<void> {
          if (message.token === "token-dead") throw new PushPermanentError("DeviceNotRegistered");
          await recording.send(message);
        },
      };
      const { ctx } = await channelSend(userId);
      const result = await createPushChannel({ transport: selective }).send(userId, alarm, ctx);
      expect(result).toEqual({ status: "sent", address: userId });
      const rows = await selectMany<{ sessionId: string }>(stack.db, pushDeviceTable, {});
      expect(rows.map((row) => row.sessionId)).toEqual([tablet.sid]);
      expect(loggedLines.join("\n")).not.toContain("token-dead");
    });
  });

  describe("device list during the retry wait", () => {
    const alarm = { notificationType: PROBE_NOTIFICATION, title: "Alarm", body: "down", data: {} };

    function channelContext() {
      return withSystemDbFor(
        buildChannelContext(
          stack.db,
          stack.registry,
          undefined,
          TENANT,
          undefined,
          undefined,
          undefined,
          undefined,
          recordingLogger,
        ),
        stack.db,
        "push",
      );
    }

    async function seedTwoDevices(email: string) {
      const { userId } = await h.seedUser(email, PASSWORD);
      const phone = await h.login(email, PASSWORD);
      const tablet = await h.login(email, PASSWORD);
      await registerDevice(phone.token, "ios", "token-phone");
      await registerDevice(tablet.token, "android", "token-tablet");
      return { userId, phone, tablet };
    }

    test("a session revoked while the retry waits gets no notification", async () => {
      const { userId, tablet } = await seedTwoDevices("revoked-wait@example.com");
      const calls: string[] = [];
      const flaky = {
        async send(message: PushMessage): Promise<void> {
          calls.push(message.token);
          if (message.token !== "token-tablet") return;
          await updateMany(
            stack.db,
            userSessionTable,
            { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
            { id: tablet.sid },
          );
          throw new Error("provider down");
        },
      };
      const result = await createPushChannel({ transport: flaky, retryDelaysMs: [10] }).send(
        userId,
        alarm,
        channelContext(),
      );
      expect(result).toEqual({ status: "sent", address: userId });
      expect(calls.filter((token) => token === "token-tablet")).toHaveLength(1);
      expect(calls.filter((token) => token === "token-phone")).toHaveLength(1);
    });

    test("a token the device registered during the send is used for the retry", async () => {
      const { userId, tablet } = await seedTwoDevices("new-token-wait@example.com");
      const calls: string[] = [];
      const flaky = {
        async send(message: PushMessage): Promise<void> {
          calls.push(message.token);
          if (message.token !== "token-tablet") return;
          await registerDevice(tablet.token, "android", "token-tablet-new");
          throw new Error("provider down");
        },
      };
      await createPushChannel({ transport: flaky, retryDelaysMs: [10] }).send(
        userId,
        alarm,
        channelContext(),
      );
      expect(calls.filter((token) => token === "token-tablet")).toHaveLength(1);
      expect(calls.filter((token) => token === "token-tablet-new")).toHaveLength(1);
    });

    test("an unregistered report for an old token keeps the row that holds a new token", async () => {
      const { userId, tablet } = await seedTwoDevices("new-token-removal@example.com");
      const stale = {
        async send(message: PushMessage): Promise<void> {
          if (message.token !== "token-tablet") return;
          await registerDevice(tablet.token, "android", "token-tablet-new");
          throw new PushPermanentError("DeviceNotRegistered");
        },
      };
      await createPushChannel({ transport: stale }).send(userId, alarm, channelContext());
      const rows = await selectMany<{ sessionId: string; tokenHash: string }>(
        stack.db,
        pushDeviceTable,
        { sessionId: tablet.sid },
      );
      expect(rows.map((row) => row.tokenHash)).toEqual([pushTokenHashOf("token-tablet-new")]);
    });
  });

  test("a transient failure on the first try ends in one delivery over the real job path", async () => {
    const { userId } = await h.seedUser("job-retry@example.com", PASSWORD);
    const session = await h.login("job-retry@example.com", PASSWORD);
    await registerDevice(session.token, "ios", "token-secret-value");
    transport.transientFailuresLeft = 1;
    deliverThroughJobs = true;
    await ping(session.token, userId);
    await stack.drainJobs();

    expect(transport.sent.map((message) => message.token)).toEqual(["token-secret-value"]);
    const attempts = await selectMany<Record<string, unknown>>(stack.db, deliveryAttemptsTable, {
      recipientId: userId,
      channel: "push",
    });
    expect(attempts.map((attempt) => attempt["status"])).toEqual(["sent"]);
    expect(JSON.stringify(attempts)).not.toContain("token-secret-value");
    expect(loggedLines.join("\n")).not.toContain("token-secret-value");
  });

  test("a device the provider no longer knows is removed by the real send job", async () => {
    const { userId } = await h.seedUser("job-dead@example.com", PASSWORD);
    const session = await h.login("job-dead@example.com", PASSWORD);
    await registerDevice(session.token, "ios", "token-gone");
    transport.failure = "unregistered";
    deliverThroughJobs = true;
    await ping(session.token, userId);
    await stack.drainJobs();

    expect(await selectMany(stack.db, pushDeviceTable, {})).toHaveLength(0);
    expect(loggedLines.join("\n")).not.toContain("push device removal failed");
  });

  test("tenantHasPushDevices tells whether anyone in the tenant registered a device", async () => {
    await h.seedUser("any-device@example.com", PASSWORD);
    const session = await h.login("any-device@example.com", PASSWORD);
    const db = createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" });
    expect(await tenantHasPushDevices(db)).toBe(false);
    await registerDevice(session.token, "ios", "token-phone");
    expect(await tenantHasPushDevices(db)).toBe(true);
    const otherTenant = testTenantId(2);
    const otherDb = createTenantDb({ db: stack.db, tenantId: otherTenant, mode: "tenant" });
    expect(await tenantHasPushDevices(otherDb)).toBe(false);
  });

  test("pushDeviceUserIds names each member with a device once, and only of that tenant", async () => {
    const { userId } = await h.seedUser("device-owner@example.com", PASSWORD);
    await h.seedUser("no-device@example.com", PASSWORD);
    const phone = await h.login("device-owner@example.com", PASSWORD);
    const tablet = await h.login("device-owner@example.com", PASSWORD);
    await registerDevice(phone.token, "ios", "token-phone");
    await registerDevice(tablet.token, "ios", "token-tablet");
    const db = createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" });
    expect([...(await pushDeviceUserIds(db, TENANT))]).toEqual([userId]);
    const otherTenant = testTenantId(2);
    const otherDb = createTenantDb({ db: stack.db, tenantId: otherTenant, mode: "tenant" });
    expect((await pushDeviceUserIds(otherDb, otherTenant)).size).toBe(0);
  });
});

describe("devices without permission", () => {
  async function register(token: string, payload: Record<string, unknown>) {
    return h.authedPost("/api/write", token, {
      type: PushDeviceHandlers.registerDevice,
      payload,
    });
  }

  test("a device reports that notifications are off, stores no token and is skipped on send", async () => {
    const { userId } = await h.seedUser("off@example.com", PASSWORD);
    const phone = await h.login("off@example.com", PASSWORD);
    const tablet = await h.login("off@example.com", PASSWORD);
    await registerDevice(phone.token, "ios", "token-phone");
    const res = await register(tablet.token, {
      platform: "android",
      permission: "denied",
      deviceName: "Kitchen tablet",
    });
    expect(res.status).toBe(200);

    const [row] = await selectMany<Record<string, unknown>>(stack.db, pushDeviceTable, {
      sessionId: tablet.sid,
    });
    expect(row?.["permission"]).toBe("denied");
    expect(row?.["token"]).toBeNull();
    expect(row?.["tokenHash"]).toBeNull();

    await ping(phone.token, userId);
    expect(transport.sent.map((message) => message.token)).toEqual(["token-phone"]);
  });

  test("permission granted without a token is refused, a token with denied is never stored", async () => {
    await h.seedUser("mismatch@example.com", PASSWORD);
    const session = await h.login("mismatch@example.com", PASSWORD);
    const withoutToken = await register(session.token, { platform: "ios", permission: "granted" });
    expect(withoutToken.status).not.toBe(200);
    expect(await selectMany(stack.db, pushDeviceTable, {})).toHaveLength(0);
    const withToken = await register(session.token, {
      platform: "ios",
      token: "token-x",
      permission: "denied",
    });
    expect(withToken.status).toBe(200);
    const [row] = await selectMany<Record<string, unknown>>(stack.db, pushDeviceTable, {});
    expect(row?.["token"]).toBeNull();
    expect(row?.["tokenHash"]).toBeNull();
  });

  test("whoever reports a token of another person only removes it there and learns nothing", async () => {
    const anna = await h.seedUser("token-anna@example.com", PASSWORD);
    const bert = await h.seedUser("token-bert@example.com", PASSWORD);
    const annaSession = await h.login("token-anna@example.com", PASSWORD);
    const bertSession = await h.login("token-bert@example.com", PASSWORD);
    await register(annaSession.token, {
      platform: "ios",
      token: "token-of-anna",
      deviceName: "Anna's phone",
    });
    const res = await register(bertSession.token, {
      platform: "android",
      token: "token-of-anna",
      permission: "denied",
    });
    expect(res.status).toBe(200);

    expect(await selectMany(stack.db, pushDeviceTable, { userId: anna.userId })).toHaveLength(0);
    const [row] = await selectMany<Record<string, unknown>>(stack.db, pushDeviceTable, {
      userId: bert.userId,
    });
    expect(row?.["token"]).toBeNull();
    const list = await h.authedPost("/api/query", bertSession.token, {
      type: PushDeviceQueries.myDevices,
      payload: {},
    });
    expect(list.status).toBe(200);
    expect(await list.text()).not.toContain("Anna");
  });

  test("an old call without permission counts as allowed", async () => {
    await h.seedUser("legacy@example.com", PASSWORD);
    const session = await h.login("legacy@example.com", PASSWORD);
    await registerDevice(session.token, "ios", "token-legacy");
    const [row] = await selectMany<Record<string, unknown>>(stack.db, pushDeviceTable, {});
    expect(row?.["permission"] ?? "granted").toBe("granted");
    expect(row?.["tokenHash"]).toBe(pushTokenHashOf("token-legacy"));
  });

  test("a device that turns permission on later replaces the off state with a token", async () => {
    const { userId } = await h.seedUser("turn-on@example.com", PASSWORD);
    const session = await h.login("turn-on@example.com", PASSWORD);
    await register(session.token, { platform: "ios", permission: "denied" });
    await ping(session.token, userId);
    expect(transport.sent).toHaveLength(0);

    await register(session.token, {
      platform: "ios",
      token: "token-now-on",
      permission: "granted",
    });
    await ping(session.token, userId);
    expect(transport.sent.map((message) => message.token)).toEqual(["token-now-on"]);
    expect(await selectMany(stack.db, pushDeviceTable, { sessionId: session.sid })).toHaveLength(1);
  });
});

describe("push to the devices of every administration", () => {
  const OTHER_TENANT = testTenantId(2);
  const THIRD_TENANT = testTenantId(3);
  const alarm = {
    notificationType: "push-probe:notify:alarm",
    title: "Alarm",
    body: "down",
    data: {},
  };

  function acrossContext(tenantId = TENANT) {
    return withSystemDbFor(
      buildChannelContext(
        stack.db,
        stack.registry,
        undefined,
        tenantId,
        undefined,
        undefined,
        undefined,
        undefined,
        recordingLogger,
      ),
      stack.db,
      "push",
    );
  }

  async function withSession(userId: string, tenantId: typeof TENANT) {
    const user = { id: userId, tenantId, roles: ["User"] };
    const sid = await mintSession(user, { ip: "127.0.0.1", userAgent: "test" });
    return { ...user, sid };
  }

  // The phone is signed in to the first administration, the tablet to the second one.
  async function annaWithTwoAdministrations(email: string) {
    const { userId } = await h.seedUser(email, PASSWORD);
    const phone = await h.login(email, PASSWORD);
    await seedTenantMembership(stack.db, { userId, tenantId: OTHER_TENANT, roles: ["User"] });
    const tabletUser = await withSession(userId, OTHER_TENANT);
    await registerDevice(phone.token, "ios", "token-phone");
    await stack.http.writeOk(
      PushDeviceHandlers.registerDevice,
      { platform: "android", token: "token-tablet" },
      tabletUser,
    );
    return { userId, phone, tabletUser };
  }

  test("a message of the first administration reaches both devices, the other one marked with the tenant of the message", async () => {
    const { userId } = await annaWithTwoAdministrations("two-admins@example.com");
    await createPushChannel({ transport }).send(userId, alarm, acrossContext());

    const byToken = new Map(transport.sent.map((message) => [message.token, message]));
    expect([...byToken.keys()].sort()).toEqual(["token-phone", "token-tablet"]);
    expect(byToken.get("token-phone")?.data?.["tenantId"]).toBeUndefined();
    expect(byToken.get("token-tablet")?.data?.["tenantId"]).toBe(TENANT);
  });

  test("only a channel of a system-scoped feature gets the cross-tenant reader", () => {
    const plain = buildChannelContext(stack.db, stack.registry, undefined, TENANT);
    expect(plain.systemDb).toBeUndefined();
    expect(withSystemDbFor(plain, stack.db, "push").systemDb).toBeDefined();
    expect(withSystemDbFor(plain, stack.db, "inApp").systemDb).toBeUndefined();
    expect(withSystemDbFor(plain, stack.db, "unknown").systemDb).toBeUndefined();
  });

  test("without the cross-tenant reader only the devices of the message tenant are reached", async () => {
    const { userId } = await annaWithTwoAdministrations("one-admin-only@example.com");
    const { systemDb: _systemDb, ...plain } = acrossContext();
    await createPushChannel({ transport }).send(userId, alarm, plain);
    expect(transport.sent.map((message) => message.token)).toEqual(["token-phone"]);
  });

  test("a message without a catalog entry reaches no device in the other administration", async () => {
    const { userId } = await annaWithTwoAdministrations("no-catalog@example.com");
    await createPushChannel({ transport }).send(
      userId,
      { notificationType: PROBE_NOTIFICATION, title: "Ping", body: "hello", data: {} },
      acrossContext(),
    );
    expect(transport.sent.map((message) => message.token)).toEqual(["token-phone"]);
  });

  test("the same device token signed in to both administrations gets the message once", async () => {
    const { userId } = await annaWithTwoAdministrations("same-device@example.com");
    const secondSession = await withSession(userId, OTHER_TENANT);
    await stack.http.writeOk(
      PushDeviceHandlers.registerDevice,
      { platform: "ios", token: "token-phone" },
      secondSession,
    );
    transport.sent.length = 0;
    await createPushChannel({ transport }).send(userId, alarm, acrossContext());
    expect(transport.sent.filter((message) => message.token === "token-phone")).toHaveLength(1);
  });

  test("a signed-out session gets nothing, also in the other administration", async () => {
    const { userId, tabletUser } = await annaWithTwoAdministrations("signed-out@example.com");
    await updateMany(
      stack.db,
      userSessionTable,
      { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
      { id: tabletUser.sid },
    );
    await createPushChannel({ transport }).send(userId, alarm, acrossContext());
    expect(transport.sent.map((message) => message.token)).toEqual(["token-phone"]);
  });

  test("a device that is only signed in to an administration the person was removed from gets nothing", async () => {
    const { userId, tabletUser } = await annaWithTwoAdministrations("removed@example.com");
    await stack.http.writeOk(
      TenantHandlers.removeMember,
      { userId, tenantId: OTHER_TENANT },
      { id: crypto.randomUUID(), tenantId: TENANT, roles: ["SystemAdmin"] },
    );
    const [session] = await selectMany<{ revokedAt: unknown }>(stack.db, userSessionTable, {
      id: tabletUser.sid,
    });
    expect(session?.revokedAt).not.toBeNull();
    transport.sent.length = 0;
    await createPushChannel({ transport }).send(userId, alarm, acrossContext());
    expect(transport.sent.map((message) => message.token)).toEqual(["token-phone"]);
  });

  test("a message of a tenant the person does not belong to reaches nothing", async () => {
    const { userId } = await annaWithTwoAdministrations("third@example.com");
    await createPushChannel({ transport }).send(userId, alarm, acrossContext(THIRD_TENANT));
    expect(transport.sent).toHaveLength(0);
  });

  test("another person's devices are never reached through a person's id", async () => {
    const { userId } = await annaWithTwoAdministrations("anna-x@example.com");
    await h.seedUser("bert-x@example.com", PASSWORD);
    const bertSession = await h.login("bert-x@example.com", PASSWORD);
    await registerDevice(bertSession.token, "ios", "token-bert");
    await createPushChannel({ transport }).send(userId, alarm, acrossContext());
    expect(transport.sent.map((message) => message.token)).not.toContain("token-bert");
  });

  describe("a device that changes hands", () => {
    async function bertOnAnnasOldPhone(denied: boolean) {
      const anna = await h.seedUser("anna-old@example.com", PASSWORD);
      const annaSession = await h.login("anna-old@example.com", PASSWORD);
      await registerDevice(annaSession.token, "ios", "token-old-phone");
      const bert = await h.seedUser("bert-new@example.com", PASSWORD);
      await seedTenant(stack.db, { id: OTHER_TENANT, key: `t-${OTHER_TENANT}`, name: "Tenant" });
      await seedTenantMembership(stack.db, {
        userId: bert.userId,
        tenantId: OTHER_TENANT,
        roles: ["User"],
      });
      const bertSession = await withSession(bert.userId, OTHER_TENANT);
      await stack.http.writeOk(
        PushDeviceHandlers.registerDevice,
        denied
          ? { platform: "ios", token: "token-old-phone", permission: "denied" }
          : { platform: "ios", token: "token-old-phone" },
        bertSession,
      );
      return { anna, bert };
    }

    test("the previous person in another tenant loses the device", async () => {
      const { anna } = await bertOnAnnasOldPhone(false);
      await createPushChannel({ transport }).send(anna.userId, alarm, acrossContext());
      expect(transport.sent).toHaveLength(0);
      const rows = await selectMany<{ userId: string }>(stack.db, pushDeviceTable, {});
      expect(rows.map((row) => row.userId)).not.toContain(anna.userId);
    });

    test("two people registering the same phone at once in two tenants leave exactly one device", async () => {
      await h.seedUser("anna-race@example.com", PASSWORD);
      const annaSession = await h.login("anna-race@example.com", PASSWORD);
      const bert = await h.seedUser("bert-race@example.com", PASSWORD);
      await seedTenant(stack.db, { id: OTHER_TENANT, key: `t-${OTHER_TENANT}`, name: "Tenant" });
      await seedTenantMembership(stack.db, {
        userId: bert.userId,
        tenantId: OTHER_TENANT,
        roles: ["User"],
      });
      const bertSession = await withSession(bert.userId, OTHER_TENANT);

      // Several rounds, because one lucky interleaving would hide a lock that only covers one tenant.
      for (let round = 0; round < 8; round += 1) {
        const token = `token-raced-across-${round}`;
        const [annaResult] = await Promise.all([
          registerDevice(annaSession.token, "ios", token),
          stack.http.writeOk(
            PushDeviceHandlers.registerDevice,
            { platform: "ios", token },
            bertSession,
          ),
        ]);
        expect(annaResult.status).toBe(200);
        expect(await selectMany(stack.db, pushDeviceTable, {})).toHaveLength(1);
      }
    });

    test("also when the new person has notifications off on that device", async () => {
      const { anna } = await bertOnAnnasOldPhone(true);
      await createPushChannel({ transport }).send(anna.userId, alarm, acrossContext());
      expect(transport.sent).toHaveLength(0);
      const rows = await selectMany<{ userId: string; token: string | null }>(
        stack.db,
        pushDeviceTable,
        {},
      );
      expect(rows.map((row) => row.token)).toEqual([null]);
    });
  });

  test("a dead device in another administration is removed in its own tenant", async () => {
    const { userId, tabletUser } = await annaWithTwoAdministrations("dead-other@example.com");
    const selective = {
      async send(message: PushMessage): Promise<void> {
        if (message.token === "token-tablet") throw new PushPermanentError("DeviceNotRegistered");
        await recording.send(message);
      },
    };
    await createPushChannel({ transport: selective }).send(userId, alarm, acrossContext());
    const rows = await selectMany<{ sessionId: string }>(stack.db, pushDeviceTable, {});
    expect(rows.map((row) => row.sessionId)).not.toContain(tabletUser.sid);
    expect(rows).toHaveLength(1);
  });
});
