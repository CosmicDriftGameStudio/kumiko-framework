// What a send that fails leaves behind: the idempotency key is free again only when nothing went
// out, nothing is sent twice because the log could not be written, and result, log row, event
// and logs carry fixed codes instead of the text of the provider.

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type NotifyDelivery,
  type NotifyDispatched,
  type Registry,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import {
  probeWriteHandler,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createChannelSlackFeature } from "../../channel-slack/feature.ts";
import { createChannelTeamsFeature } from "../../channel-teams/feature.ts";
import { createSecretsFeature } from "../../secrets/feature.ts";
import { createSecretsContext } from "../../secrets/secrets-context.ts";
import {
  DELIVERY_ATTEMPT_AGGREGATE_TYPE,
  DELIVERY_CHANNEL_EXTENSION,
  DeliveryJobs,
  DeliveryQueries,
  deliveryIdempotencyRedisKey,
} from "../constants.ts";
import { releaseIdempotencyIfNothingDelivered } from "../delivery-idempotency.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { deliverySendJob } from "../jobs.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import type { ChannelContext, ChannelResult } from "../types.ts";
import { startProviderStub } from "./chat-channel-harness.ts";
import { type AttemptRow, deliverySuite, outcomeOfAttempt } from "./delivery-stage.ts";

const PING = "app:notify:ping";
const DUPLICATE = "skipped:duplicate_idempotency_key";

const PROVIDER_TEXT =
  "POST https://hooks.example.com/services/SECRET123 failed for ops@example.com, " +
  "Max Mustermann +49 170 1234567";
/** The parts of the provider text that `text` gives away. */
const leaksIn = (text: string) =>
  [
    "hooks.example.com",
    "/services",
    "SECRET123",
    "failed for",
    "ops@example.com",
    "Mustermann",
    "1234567",
  ].filter((part) => text.includes(part));
const providerError = () => Object.assign(new TypeError(PROVIDER_TEXT), { code: "ECONNRESET" });

/** How a probe channel fails: while it renders, while it sends, or by reporting the failure. */
type Fault = "render" | "send" | "reported";
let faults: Record<string, Fault> = {};
let tries = 0;
let sent: { channel: string; attemptId: string | undefined }[] = [];
let failedAttemptId: string | undefined;

const probeChannel = (channel: string, mode: "inline" | "queued") =>
  defineFeature(`probe-${channel}`, (r) => {
    r.requires({ features: ["delivery"] });
    r.applyExtension({
      name: DELIVERY_CHANNEL_EXTENSION,
      entity: channel,
      mode,
      render: async () => {
        if (faults[channel] === "render") throw providerError();
        return { html: "<p>x</p>", subject: "x" };
      },
      send: async (
        _address: string,
        _message: unknown,
        { deliveryAttemptId }: ChannelContext,
      ): Promise<ChannelResult> => {
        tries += 1;
        if (faults[channel] !== undefined) failedAttemptId = deliveryAttemptId;
        if (faults[channel] === "send") throw providerError();
        if (faults[channel] === "reported") return { status: "failed", error: "send_failed" };
        sent.push({ channel, attemptId: deliveryAttemptId });
        return { status: "sent" };
      },
    });
  });

const appFeature = defineFeature("app", (r) => {
  r.requires({ features: ["delivery"] });
  const message = z.object({
    route: z.record(z.string(), z.string()).optional(),
    idempotencyKey: z.string().optional(),
    immediate: z.boolean().optional(),
  });
  r.writeHandler(
    probeWriteHandler("ping", message, async (ctx, { route, ...options }, { tenantId }) => {
      const target = route === undefined ? { to: { tenant: tenantId } } : { route };
      return ctx.notify?.(PING, { ...target, ...options, data: { title: "Ping" } });
    }),
  );
});

let logged: string[] = [];
let logSinkDown = false;
const record = (message: string, data?: Record<string, unknown>) => {
  logged.push(`${message} ${JSON.stringify(data ?? {})}`);
};
const log: Logger = {
  info: record,
  warn: record,
  debug: record,
  error: (message, data) => {
    if (logSinkDown) throw new Error("log sink down");
    record(message, data);
  },
  child: () => log,
};

const provider = startProviderStub();
afterAll(() => provider.stop());

const toProvider = { allowedHosts: ["127.0.0.1"], requireHttps: false, timeoutMs: 2000 };
const masterKeyProvider = createEnvMasterKeyProvider({
  env: {
    KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
    KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
  },
});
const secretsOf = ({ db, registry }: Pick<TestStack, "db" | "registry">) =>
  createSecretsContext({ db, masterKeyProvider, registry });

const options: Parameters<typeof deliverySuite>[0] = {
  delivery: { sendRetryDelayMs: 10 },
  features: [
    createSecretsFeature(),
    createChannelSlackFeature(toProvider),
    createChannelTeamsFeature(toProvider),
    probeChannel("inline", "inline"),
    probeChannel("backup", "inline"),
    probeChannel("queued", "queued"),
    appFeature,
  ],
  service: (deps) => ({ log, secrets: secretsOf(deps) }),
};

beforeEach(() => {
  faults = {};
  tries = 0;
  sent = [];
  failedAttemptId = undefined;
  logged = [];
  logSinkDown = false;
});

const outcomesOf = (deliveries: readonly NotifyDelivery[]) => deliveries.map(outcomeOfAttempt);
const routeTo = (channels: readonly string[]) =>
  Object.fromEntries(channels.map((channel) => [channel, "somewhere"]));

/** An app that calls `ctx.notify` in a new tenant, always with the same idempotency key. */
function caller(stack: TestStack) {
  const admin = userOfNewTenant();
  const idempotencyKey = crypto.randomUUID();
  const ping = (channels: readonly string[], immediate = true) =>
    stack.http.writeOk<NotifyDispatched>(
      "app:write:ping",
      { route: routeTo(channels), idempotencyKey, immediate },
      admin,
    );
  return {
    admin,
    idempotencyKey,
    ping,
    pingNow: async (channels: readonly string[]) => outcomesOf((await ping(channels)).deliveries),
    async keyIsTaken() {
      const key = deliveryIdempotencyRedisKey(admin.tenantId, idempotencyKey);
      return (await stack.redis.redis.exists(key)) === 1;
    },
  };
}

/** Everything the log of the tenant stores about its attempts. */
async function storedLog(stack: TestStack, tenantId: TenantId) {
  const where = { tenantId };
  const rows = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, where);
  const aggregateType = DELIVERY_ATTEMPT_AGGREGATE_TYPE;
  const events = await storedEvents(stack.db, { ...where, aggregateType });
  return {
    rows,
    events,
    outcomes: rows.map(outcomeOfAttempt),
    text: JSON.stringify([rows, events.map(({ payload }) => payload)]),
  };
}

describe("a send while notify runs", () => {
  const { stack, send, cipher, jobContext, takeSendJobs } = deliverySuite(options);

  const oneFails: Record<string, Fault> = { inline: "send" };
  test.each([
    ["taken after a delivery", {}, ["inline"], ["sent"], true, [DUPLICATE]],
    [
      "taken when one of two channels delivered",
      oneFails,
      ["backup", "inline"],
      ["failed:send_failed", "sent"],
      true,
      [DUPLICATE],
    ],
    [
      "free after a failure, so the next call delivers",
      oneFails,
      ["inline"],
      ["failed:send_failed"],
      false,
      ["sent"],
    ],
  ])("the key is %s", async (_title, failing, channels, first, taken, second) => {
    const { pingNow, keyIsTaken } = caller(stack);
    faults = failing;
    expect((await pingNow(channels)).sort()).toEqual(first);
    expect(await keyIsTaken()).toBe(taken);

    faults = {};
    expect(await pingNow(channels)).toEqual(second);
    expect(sent).toHaveLength(1);
  });

  test("the key is free after notify threw before any channel, and the call fails", async () => {
    const { admin, idempotencyKey, keyIsTaken } = caller(stack);
    // Without a route it goes to everyone in the tenant, which this app never set up.
    const toEveryone = { idempotencyKey, immediate: true };
    const error = await stack.http.writeErr("app:write:ping", toEveryone, admin);
    expect(error.httpStatus).toBeGreaterThanOrEqual(500);
    expect(await keyIsTaken()).toBe(false);
  });

  test("the key stays taken when notify throws after a channel delivered", async () => {
    const { admin, idempotencyKey, keyIsTaken } = caller(stack);
    const brokenQueue = {
      dispatch: async () => {
        throw new Error("queue down");
      },
    };
    // The failed hand-over is caught and logged, so only the log itself can still throw.
    logSinkDown = true;
    const message = { route: routeTo(["inline", "queued"]), idempotencyKey };
    const notifying = send(admin.tenantId, PING, message, brokenQueue);
    await expect(notifying).rejects.toThrow("log sink down");
    expect(sent).toHaveLength(1);
    expect(await keyIsTaken()).toBe(true);
  });

  test("a key that cannot be freed is logged by error class only", async () => {
    const redis = new Proxy(stack.redis.redis, {
      get(target, property, receiver) {
        if (property !== "del") return Reflect.get(target, property, receiver);
        return async () => {
          throw providerError();
        };
      },
    });
    await releaseIdempotencyIfNothingDelivered({
      redis,
      log,
      tenantId: userOfNewTenant().tenantId,
      key: "key",
      deliveries: [],
      notificationType: PING,
    });
    const text = logged.join("\n");
    expect(text).toContain("idempotency key release failed: TypeError (ECONNRESET)");
    expect(leaksIn(text)).toEqual([]);
  });

  test.each<[Fault, string]>([
    ["send", "send_failed"],
    ["render", "render_failed"],
  ])("a throwing %s is %s in result, row, event and log", async (fault, code) => {
    const { admin, ping } = caller(stack);
    faults = { queued: fault };
    const { kind, deliveries } = await ping(["queued"]);
    expect(kind).toBe("dispatched");
    expect(outcomesOf(deliveries)).toEqual([`failed:${code}`]);

    const { rows, events, outcomes, text } = await storedLog(stack, admin.tenantId);
    expect(outcomes).toEqual([`failed:${code}`]);
    expect(events).toHaveLength(1);
    const lines = logged.filter((line) => line.includes(code));
    expect(lines.join("\n")).toContain(`${code}: TypeError`);
    expect(leaksIn(JSON.stringify(deliveries) + text + lines.join("\n"))).toEqual([]);
    // The row has the id the channel was given for its call to the provider.
    if (fault === "send") expect(rows.map(({ id }) => id)).toEqual([failedAttemptId ?? ""]);
  });

  /** The registry, which breaks once something was sent: only the log write reads it then. */
  const brokenOnceSent = (registry: Registry) =>
    new Proxy(registry, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (sent.length === 0 || typeof value !== "function") return value;
        return () => {
          throw new Error(PROVIDER_TEXT);
        };
      },
    });

  type ServiceOptions = Parameters<typeof createDeliveryService>[0];
  /** A delivery service without the job runner, secrets and limit of the stack. */
  const serviceWith = (changes: Partial<ServiceOptions> = {}) =>
    createDeliveryService({
      db: stack.db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      idempotencyRedis: stack.redis.redis,
      addressCipher: cipher,
      log,
      ...changes,
    });

  describe("when the log cannot be written after the send", () => {
    test("the call counts as sent, and its key blocks a second send", async () => {
      const { admin, idempotencyKey } = caller(stack);
      const service = serviceWith({ registry: brokenOnceSent(stack.registry) });
      const message = { route: routeTo(["inline"]), idempotencyKey, immediate: true };
      const first = await service.notify(PING, message, admin, admin.tenantId);
      expect(outcomesOf(first.deliveries)).toEqual(["sent"]);
      expect(first.deliveries[0]?.deliveryAttemptId).toBeUndefined();

      sent = [];
      const second = await service.notify(PING, message, admin, admin.tenantId);
      expect(outcomesOf(second.deliveries)).toEqual([DUPLICATE]);
      expect(sent).toEqual([]);
    });

    test("the job is done, so it never sends again, and logs the error class only", async () => {
      const { tenantId } = userOfNewTenant();
      await send(tenantId, PING, { route: routeTo(["queued"]) });
      const context = jobContext(tenantId);
      const registry = brokenOnceSent(context.registry);
      const [job = {}] = takeSendJobs();
      await deliverySendJob(job, { ...context, registry, obs: { ...context.obs, log } });
      expect(sent).toHaveLength(1);
      const text = logged.join("\n");
      expect(text).toContain("sent but attempt log failed: Error");
      expect(leaksIn(text)).toEqual([]);
    });
  });

  test("a job whose send throws fails with the code and logs the error class only", async () => {
    const { tenantId } = userOfNewTenant();
    faults = { queued: "send" };
    await send(tenantId, PING, { route: routeTo(["queued"]) });
    const context = jobContext(tenantId);
    const [job = {}] = takeSendJobs();
    const running = deliverySendJob(job, { ...context, obs: { ...context.obs, log } });
    await expect(running).rejects.toThrow(/^send_failed$/);
    const text = logged.join("\n");
    expect(text).toContain("send_failed: TypeError (ECONNRESET)");
    expect(leaksIn(text)).toEqual([]);
  });

  describe("the result of notify", () => {
    const recordingDispatcher = () => {
      const names: string[] = [];
      const dispatch = async (name: string) => {
        names.push(name);
        return "job";
      };
      return { names, dispatch };
    };
    /** A tenant with a Slack webhook "ops" at the provider. */
    async function slackTenant() {
      const admin = userOfNewTenant();
      const path = `/hooks/${admin.tenantId}`;
      const secret = { key: "channel-slack:webhooks.ops", value: `${provider.origin}${path}` };
      await stack.http.writeOk("secrets:write:set", secret, admin);
      return { admin, posts: () => provider.hitsOn(path).length };
    }
    const toOps = { route: { slack: "ops" }, data: { title: "Hello" } };

    test("without a job runner Slack gets the post at once", async () => {
      const { admin, posts } = await slackTenant();
      const service = serviceWith({ secrets: secretsOf(stack) });
      const { deliveries } = await service.notify(PING, toOps, admin, admin.tenantId);
      expect(deliveries).toMatchObject([
        { channel: "slack", recipientId: null, status: "sent", error: null },
      ]);
      expect(posts()).toBe(1);
    });

    test("the job runner of the call queues the post", async () => {
      const { admin, posts } = await slackTenant();
      const runner = recordingDispatcher();
      const service = serviceWith({ secrets: secretsOf(stack) });
      const { deliveries } = await service.notify(PING, toOps, admin, admin.tenantId, runner);
      expect(outcomesOf(deliveries)).toEqual(["queued"]);
      expect(deliveries[0]?.deliveryAttemptId).toBeDefined();
      expect(runner.names).toEqual([DeliveryJobs.send]);
      expect(posts()).toBe(0);
    });

    test("an immediate post passes both job runners and says what is missing", async () => {
      const { admin } = await slackTenant();
      const runner = recordingDispatcher();
      const service = serviceWith({ secrets: secretsOf(stack), jobRunner: runner });
      const unknown = { ...toOps, route: { slack: "unconfigured" }, immediate: true };
      const { deliveries } = await service.notify(PING, unknown, admin, admin.tenantId, runner);
      expect(deliveries.map(({ channel }) => channel)).toEqual(["slack"]);
      expect(outcomesOf(deliveries)).toEqual(["failed:missing_credentials"]);
      expect(runner.names).toEqual([]);
    });

    test("a service without secrets cannot read the webhook", async () => {
      const { admin, posts } = await slackTenant();
      const { deliveries } = await serviceWith().notify(PING, toOps, admin, admin.tenantId);
      expect(outcomesOf(deliveries)).toEqual(["failed:missing_credentials"]);
      expect(posts()).toBe(0);
    });

    test("is empty for a route no channel serves", async () => {
      const { deliveries } = await send(userOfNewTenant().tenantId, PING, {
        route: { nonexistent: "x" },
      });
      expect(deliveries).toEqual([]);
    });
  });

  describe("an hourly limit of one", () => {
    const limitedSend = (redis: TestStack["redis"]["redis"]) => {
      const admin = userOfNewTenant();
      const rateLimit = { redis, maxPerHour: 1, keyPrefix: "test:failures:rate" };
      const service = serviceWith({ rateLimit });
      return async (priority: "critical" | "normal") => {
        const message = { route: routeTo(["inline"]), priority };
        const { deliveries } = await service.notify(PING, message, admin, admin.tenantId);
        return outcomesOf(deliveries);
      };
    };

    test("neither stops nor counts a security message", async () => {
      const sendAs = limitedSend(stack.redis.redis);
      expect(await sendAs("critical")).toEqual(["sent"]);
      expect(await sendAs("normal")).toEqual(["sent"]);
      expect(await sendAs("normal")).toEqual(["skipped:rate_limited"]);
      expect(await sendAs("critical")).toEqual(["sent"]);
    });

    test("costs nobody a message while Redis is down", async () => {
      // A closed connection rejects every command, like a Redis that went away.
      const unreachable = stack.redis.redis.duplicate();
      unreachable.disconnect();
      const sendAs = limitedSend(unreachable);
      expect(await sendAs("normal")).toEqual(["sent"]);
      expect(await sendAs("normal")).toEqual(["sent"]);
    });
  });
});

describe("a send in its job", () => {
  const { stack } = deliverySuite({ ...options, jobs: "worker" });

  /** The error the jobs since the last call ended with. */
  const failureOfJobs = () =>
    stack.drainJobs().then(
      () => undefined,
      (error: unknown) => error,
    );

  test("a delivery keeps the key: the second call neither queues nor sends", async () => {
    const { ping, pingNow, keyIsTaken } = caller(stack);
    await ping(["queued"], false);
    await stack.drainJobs();
    expect(sent).toHaveLength(1);
    expect(await keyIsTaken()).toBe(true);

    expect(await pingNow(["queued"])).toEqual([DUPLICATE]);
    await stack.drainJobs();
    expect(tries).toBe(1);
  });

  // delivery.send has 7 retries: only the eighth and last try gives up the key.
  test.each<[string, Fault, number, boolean]>([
    ["only after its last try", "send", 8, true],
    ["at once when the channel reports the failure", "reported", 1, false],
  ])("a failing send frees the key %s", async (_title, fault, expectedTries, jobFails) => {
    const { ping, keyIsTaken } = caller(stack);
    faults = { queued: fault };
    await ping(["queued"], false);
    if (jobFails) expect(await keyIsTaken()).toBe(true);
    expect((await failureOfJobs()) instanceof Error).toBe(jobFails);
    expect(tries).toBe(expectedTries);
    expect(sent).toEqual([]);
    expect(await keyIsTaken()).toBe(false);

    faults = {};
    await ping(["queued"], false);
    await stack.drainJobs();
    expect(sent).toHaveLength(1);
  });

  test.each<[Fault, string]>([
    ["send", "send_failed"],
    ["render", "render_failed"],
  ])("a throwing %s is %s in row, event and job failure", async (fault, code) => {
    const { admin, ping } = caller(stack);
    faults = { queued: fault };
    await ping(["queued"], false);
    const failure = await failureOfJobs();
    expect(failure).toBeInstanceOf(Error);
    const { outcomes, events, text } = await storedLog(stack, admin.tenantId);
    expect(outcomes).toEqual([`failed:${code}`]);
    expect(events.length).toBeGreaterThan(0);
    expect(leaksIn(String(failure) + text)).toEqual([]);
  });

  // Teams answers 202 when it only took the message, 200 "1" when it posted it.
  test.each([
    ["in its job, answered with 202", "ACCEPTED202", false, ["queued", "sent"], false],
    ["in its job, answered with 200", "ONE200", false, ["queued", "sent"], null],
    ["at once, answered with 202", "ACCEPTED202", true, ["sent"], false],
  ])(
    "a post sent %s: how far it is confirmed",
    async (_title, path, immediate, statuses, state) => {
      const admin = userOfNewTenant();
      const secret = {
        key: "channel-teams:webhooks.ops",
        value: `${provider.origin}/hooks/${path}`,
      };
      await stack.http.writeOk("secrets:write:set", secret, admin);
      await stack.http.writeOk("app:write:ping", { route: { teams: "ops" }, immediate }, admin);
      await stack.drainJobs();

      const { rows, events } = await storedLog(stack, admin.tenantId);
      expect(rows).toMatchObject([{ status: "sent", confirmed: state }]);
      expect(events.map(({ payload }) => payload["status"])).toEqual(statuses);
      const page = await stack.http.queryOk(DeliveryQueries.log, { limit: 50 }, admin);
      expect(page).toMatchObject({ rows: [{ type: PING, confirmed: state }] });
    },
  );
});
