import { beforeAll, beforeEach } from "bun:test";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type NotifyFactory,
  type SessionUser,
  type TenantId,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { discardQueuedJobs } from "@cosmicdrift/kumiko-framework/jobs";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import {
  createLateBoundHolder,
  outcomeOf,
  probeWriteHandler,
  runJob,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import {
  buildChannelContext,
  createDeliveryFeature,
  createDeliveryTestContext,
  DELIVERY_KILL_SWITCH_EXTENSION_KEY,
  deliveryAttemptsTable,
  withSystemDbFor,
} from "../../delivery/index.ts";
import { createDeliveryNotifyFactory } from "../../delivery/notify-factory.ts";
import { createJobsFeature } from "../../jobs/feature.ts";
import { configContext } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound } from "../../sessions/testing.ts";
import { TenantQueries } from "../../tenant/index.ts";
import { PUSH_TEST_JOB, PushDeviceHandlers, PushDeviceQueries } from "../constants.ts";
import { pushDeviceTable } from "../executor.ts";
import { createChannelPushFeature } from "../feature.ts";
import { createPushChannel } from "../push-channel.ts";
import type { PushMessage } from "../types.ts";

export const PING = "push-probe:notify:ping";
/** In the catalog: the only kind that reaches devices signed in to another tenant. */
export const ALARM = "push-probe:notify:alarm";

export type SignedIn = SessionUser & { readonly sid: string };
export type Person = Awaited<ReturnType<ReturnType<typeof pushSuite>["newPerson"]>>;

type DeviceRow = {
  readonly id: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly platform: string;
  readonly permission: string | null;
  readonly token: string | null;
  readonly tokenHash: string | null;
  readonly lastTestAt: Temporal.Instant | null;
  readonly lastTestOutcome: string | null;
  readonly lastTestAnswer: string | null;
};

type ListedDevice = {
  readonly sessionId: string;
  readonly name: string | null;
  readonly platform: string | null;
  readonly current: boolean;
  readonly notifications: string;
  readonly lastTest: { readonly answer: string | null; readonly answerOpen: boolean } | null;
};

const probeFeature = defineFeature("push-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "ping",
    variables: { text: templateVariable.text({ required: true }) },
    templates: { push: (data) => ({ title: "Ping", body: String(data["text"]) }) },
  });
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
  const message = z.object({
    to: z.string(),
    type: z.string(),
    data: z.record(z.string(), z.unknown()),
  });
  r.writeHandler(
    probeWriteHandler(
      "notify",
      message,
      async ({ notify }, { to, type, data }) => {
        if (notify === undefined) throw new Error("mount the delivery feature");
        await notify(type, { to, data });
      },
      ["User"],
    ),
  );
});

/** Apple and Google in memory: every token works until a test refuses it. */
function createPushProvider() {
  const sent: PushMessage[] = [];
  const attempts: string[] = [];
  const refusals = new Map<string, (attempt: number) => Promise<void>>();
  return {
    sent,
    /** The tokens of all calls, refused ones included. */
    attempts,
    sentTokens: () => sent.map(({ token }) => token).sort(),
    refuse(
      token: string,
      error: Error,
      options: { times?: number; meanwhile?: () => Promise<unknown> } = {},
    ) {
      const { times = Number.POSITIVE_INFINITY, meanwhile } = options;
      refusals.set(token, async (attempt) => {
        await meanwhile?.();
        if (attempt <= times) throw error;
      });
    },
    transport: {
      async send(message: PushMessage) {
        const { token } = message;
        attempts.push(token);
        await refusals.get(token)?.(attempts.filter((tried) => tried === token).length);
        sent.push(message);
      },
    },
    reset() {
      sent.length = 0;
      attempts.length = 0;
      refusals.clear();
    },
  };
}

/** Real sessions, deliveries and jobs in front of an in-memory push provider. */
export function pushSuite(options: { readonly testSound?: boolean } = {}) {
  const provider = createPushProvider();
  const switches = { deliverThroughJobs: false, pushStopped: false };
  const logged: string[] = [];
  const record = (message: string, data?: unknown) =>
    void logged.push(`${message} ${JSON.stringify(data ?? {})}`);
  const log: Logger = {
    info: record,
    debug: record,
    warn: record,
    error: record,
    child: () => log,
  };
  const queueNamePrefix = testRunQueueNamePrefix("channel-push");
  const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");

  const stack = setupTestStackForSuite(() => ({
    features: [
      ...identityFeatures(),
      createAuthEmailPasswordFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createJobsFeature(),
      createDeliveryFeature(),
      createChannelPushFeature({ transport: provider.transport, ...options }),
      probeFeature,
    ],
    extraContext: (deps) => {
      const config = configContext();
      const delivery = {
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        idempotencyRedis: deps.redis,
        log,
      };
      const inline = createDeliveryTestContext(deps, delivery);
      // Without an address cipher the delivery sends inline instead of queueing a job.
      const queued = createDeliveryTestContext(deps, {
        ...delivery,
        addressCipher: config.configEncryption,
      });
      const notifyInline = createDeliveryNotifyFactory(inline.deliveryService);
      const notifyQueued = createDeliveryNotifyFactory(queued.deliveryService);
      return {
        ...inline,
        ...config,
        log,
        [DELIVERY_KILL_SWITCH_EXTENSION_KEY]: async (_tenantId: string, channel: string) =>
          switches.pushStopped && channel === "push",
        _notifyFactory: (...args: Parameters<NotifyFactory>) =>
          (switches.deliverThroughJobs ? notifyQueued : notifyInline)(...args),
      };
    },
    authConfig: {
      ...sessionCallbacksFromLateBound(callbacks).asAuthConfig(),
      membershipQuery: TenantQueries.memberships,
      loginHandler: AuthHandlers.login,
    },
    jobs: { consumerLane: "worker", queueNamePrefix },
  }));
  beforeAll(() => callbacks.set(createSessionCallbacks({ db: stack.db })));
  beforeEach(async () => {
    // A started test alarm waits 10 seconds and would ring in a later test.
    await discardQueuedJobs({ redisUrl: stack.redis.redisUrl, queueNamePrefix });
    provider.reset();
    logged.length = 0;
    Object.assign(switches, { deliverThroughJobs: false, pushStopped: false });
  });

  /** A person who belongs to two tenants of their own, or to `tenants`. */
  async function newPerson(tenants?: readonly [TenantId, TenantId]) {
    const [tenantId, elsewhere] = tenants ?? [await storedTenant(stack), await storedTenant(stack)];
    const account = await storedAccount(stack, { tenants: [tenantId, elsewhere] });
    return { ...account, tenantId, elsewhere };
  }

  /** One more session, as if signed in on another device. */
  async function signIn(person: SessionUser, tenantId = person.tenantId): Promise<SignedIn> {
    const user = { id: person.id, tenantId, roles: ["User"] };
    const sid = await callbacks.get().sessionCreator(user, { ip: "127.0.0.1", userAgent: "test" });
    return { ...user, sid };
  }

  const register = (session: SignedIn, device: object) =>
    stack.http.writeOk(PushDeviceHandlers.registerDevice, { platform: "ios", ...device }, session);

  /** Signs in on a phone or tablet that allows notifications. */
  async function signInWithToken(person: SessionUser, token: string, tenantId?: TenantId) {
    const session = await signIn(person, tenantId);
    await register(session, { token });
    return session;
  }

  return {
    stack,
    provider,
    switches,
    logged: () => logged.join("\n"),
    newPerson,
    signIn,
    register,
    signInWithToken,

    writeOutcome: async (session: SignedIn, type: string, payload: object = {}) =>
      outcomeOf(await stack.http.write(type, payload, session)),
    async expire({ sid }: SignedIn): Promise<void> {
      const expiresAt = Temporal.Now.instant().subtract({ hours: 1 });
      await updateMany(stack.db, userSessionTable, { expiresAt }, { id: sid });
    },
    /** The sessions that were not signed out, sorted. */
    async liveSidsOf({ id }: SessionUser): Promise<readonly string[]> {
      const sessions = { userId: id, revokedAt: null };
      const rows = await selectMany<{ id: string }>(stack.db, userSessionTable, sessions);
      return rows.map((row) => row.id).sort();
    },

    /** The stored devices of the people, as rows. */
    devicesOf: (...people: readonly SessionUser[]) =>
      selectMany<DeviceRow>(stack.db, pushDeviceTable, { userId: people.map(({ id }) => id) }),
    async deviceOf({ sid }: SignedIn): Promise<DeviceRow> {
      const [row] = await selectMany<DeviceRow>(stack.db, pushDeviceTable, { sessionId: sid });
      if (!row) throw new Error(`session ${sid} has no device`);
      return row;
    },
    /** What the "my devices" list shows in this session. */
    async listFor(session: SignedIn): Promise<readonly ListedDevice[]> {
      const list = await stack.http.queryOk<{ rows: ListedDevice[] }>(
        PushDeviceQueries.myDevices,
        {},
        session,
      );
      return list.rows;
    },

    /** Notifies the person in their first tenant, through a write handler. */
    async notify(person: SessionUser, type = PING, data: object = { text: "hello" }) {
      const message = { to: person.id, type, data };
      await stack.http.writeOk("push-probe:write:notify", message, await signIn(person));
    },
    /** Status and error of each push attempt for the person. */
    async attemptsOf({ id }: SessionUser) {
      const attempts = { recipientId: id, channel: "push" };
      return selectMany<Record<string, unknown>>(stack.db, deliveryAttemptsTable, attempts);
    },
    /** One send of the push channel itself, with retries that do not wait. */
    send(
      person: SessionUser,
      options: { type?: string; tenantId?: TenantId; ownTenantOnly?: boolean } = {},
    ) {
      const { type = ALARM, tenantId = person.tenantId, ownTenantOnly = false } = options;
      const { db, registry } = stack;
      const plain = buildChannelContext(db, registry, undefined, tenantId, undefined, undefined, {
        log,
      });
      const channel = createPushChannel({
        transport: provider.transport,
        retryDelaysMs: [0, 0],
      });
      return channel.send(
        person.id,
        { notificationType: type, title: "Alarm", body: "down", data: {} },
        ownTenantOnly ? plain : withSystemDbFor(plain, db, "push"),
      );
    },
    /** Runs the job of the test alarm; the real handler schedules it 10 seconds ahead. */
    ringTestAlarm(person: SessionUser, latenessMs = 1): Promise<void> {
      const sendAtMs = Temporal.Now.instant().epochMilliseconds - latenessMs;
      return runJob(stack, PUSH_TEST_JOB, { userId: person.id, locale: "en", sendAtMs });
    },
  };
}
