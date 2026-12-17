// channel-push devices over the real stack: two logins of one user each register a device, a
// notification fans out to both, a logout removes exactly its device.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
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
} from "../../delivery/index.ts";
import { createDeliveryNotifyFactory } from "../../delivery/notify-factory.ts";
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
      const ctx = buildChannelContext(
        stack.db,
        stack.registry,
        undefined,
        TENANT,
        undefined,
        undefined,
        undefined,
        undefined,
        recordingLogger,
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
      return buildChannelContext(
        stack.db,
        stack.registry,
        undefined,
        TENANT,
        undefined,
        undefined,
        undefined,
        undefined,
        recordingLogger,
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

  test("tenantHasPushDevices tells whether anyone in the tenant registered a device", async () => {
    await h.seedUser("any-device@example.com", PASSWORD);
    const session = await h.login("any-device@example.com", PASSWORD);
    const db = createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" });
    expect(await tenantHasPushDevices(db, TENANT)).toBe(false);
    await registerDevice(session.token, "ios", "token-phone");
    expect(await tenantHasPushDevices(db, TENANT)).toBe(true);
    const otherTenant = testTenantId(2);
    const otherDb = createTenantDb({ db: stack.db, tenantId: otherTenant, mode: "tenant" });
    expect(await tenantHasPushDevices(otherDb, otherTenant)).toBe(false);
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
