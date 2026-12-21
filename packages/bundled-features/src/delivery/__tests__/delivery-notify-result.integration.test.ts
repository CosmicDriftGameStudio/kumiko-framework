// notify() contract: per-channel result, secrets for inline delivery, per-call
// job dispatcher and `immediate`. Real stack + real secrets write path; a local
// HTTP stub stands in for Slack.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import { createChannelSlackFeature } from "../../channel-slack/feature.ts";
import { DELIVERY_ATTEMPT_AGGREGATE_TYPE, DeliveryJobs, DeliveryQueries } from "../constants.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import {
  type ChatHarness,
  type ProviderStub,
  setupChatHarness,
  startProviderStub,
  tenantAdmin,
} from "./chat-channel-harness.ts";

const SLACK_SECRET_KEY = "channel-slack:webhooks.ops";
const WEBHOOK_PATH = "/hooks/ops";

let harness: ChatHarness;
let stub: ProviderStub;

beforeAll(async () => {
  stub = startProviderStub();
  harness = await setupChatHarness(
    createChannelSlackFeature({ allowedHosts: ["127.0.0.1"], requireHttps: false, timeoutMs: 500 }),
  );
});

afterAll(async () => {
  stub.stop();
  await harness.cleanup();
});

type Dispatched = { readonly name: string; readonly payload: Record<string, unknown> };

function recordingDispatcher(): {
  readonly dispatched: Dispatched[];
  dispatch(name: string, payload: Record<string, unknown>): Promise<string>;
} {
  const dispatched: Dispatched[] = [];
  return {
    dispatched,
    async dispatch(name, payload) {
      dispatched.push({ name, payload });
      return "job-id";
    },
  };
}

const cipher = createTestEnvelopeCipher();

function serviceWith(options: {
  withSecrets: boolean;
  jobRunner?: ReturnType<typeof recordingDispatcher>;
  maxPerHour?: number;
  rateLimitRedis?: ChatHarness["stack"]["redis"]["redis"];
}) {
  return createDeliveryService({
    db: harness.stack.db,
    registry: harness.stack.registry,
    channels: collectChannels(harness.stack.registry),
    addressCipher: cipher,
    ...(options.withSecrets && { secrets: harness.secrets }),
    ...(options.jobRunner && { jobRunner: options.jobRunner }),
    ...(options.maxPerHour !== undefined && {
      rateLimit: {
        redis: options.rateLimitRedis ?? harness.stack.redis.redis,
        maxPerHour: options.maxPerHour,
        keyPrefix: "test:notify-result:rate",
      },
    }),
  });
}

describe("DeliveryService.notify result and delivery paths", () => {
  test("without a job dispatcher the inline path delivers with secrets and reports sent", async () => {
    await harness.setSecret(SLACK_SECRET_KEY, `${stub.origin}${WEBHOOK_PATH}`);
    const hitsBefore = stub.hitsOn(WEBHOOK_PATH).length;

    const result = await serviceWith({ withSecrets: true }).notify(
      "app:notify:inline",
      { route: { slack: "ops" }, data: { title: "hello" } },
      tenantAdmin,
      tenantAdmin.tenantId,
    );

    expect(result.deliveries).toHaveLength(1);
    expect(result.deliveries[0]).toMatchObject({
      channel: "slack",
      recipientId: null,
      status: "sent",
      error: null,
    });
    expect(stub.hitsOn(WEBHOOK_PATH)).toHaveLength(hitsBefore + 1);
  });

  test("a per-call job dispatcher queues the attempt and hands the job over", async () => {
    const dispatcher = recordingDispatcher();
    const hitsBefore = stub.hitsOn(WEBHOOK_PATH).length;

    const result = await serviceWith({ withSecrets: true }).notify(
      "app:notify:queued",
      { route: { slack: "ops" }, data: { title: "hello" } },
      tenantAdmin,
      tenantAdmin.tenantId,
      dispatcher,
    );

    expect(result.deliveries).toHaveLength(1);
    expect(result.deliveries[0]?.status).toBe("queued");
    expect(result.deliveries[0]?.deliveryAttemptId).toBeDefined();
    expect(dispatcher.dispatched.map((d) => d.name)).toEqual([DeliveryJobs.send]);
    expect(stub.hitsOn(WEBHOOK_PATH)).toHaveLength(hitsBefore);
  });

  test("immediate ignores the dispatcher and reports failed + missing_credentials without a secret", async () => {
    const dispatcher = recordingDispatcher();

    const result = await serviceWith({ withSecrets: true, jobRunner: dispatcher }).notify(
      "app:notify:immediate",
      { route: { slack: "unconfigured" }, data: { title: "hello" }, immediate: true },
      tenantAdmin,
      tenantAdmin.tenantId,
      dispatcher,
    );

    expect(result.deliveries).toHaveLength(1);
    expect(result.deliveries[0]).toMatchObject({
      channel: "slack",
      status: "failed",
      error: "missing_credentials",
    });
    expect(dispatcher.dispatched).toHaveLength(0);
  });

  test("an inline service without secrets cannot read the credential", async () => {
    const result = await serviceWith({ withSecrets: false }).notify(
      "app:notify:no-secrets",
      { route: { slack: "ops" }, data: { title: "hello" } },
      tenantAdmin,
      tenantAdmin.tenantId,
    );

    expect(result.deliveries[0]).toMatchObject({ status: "failed", error: "missing_credentials" });
  });

  test("a route address no channel serves yields an empty result", async () => {
    const result = await serviceWith({ withSecrets: true }).notify(
      "app:notify:no-channel",
      { route: { nonexistent: "x" } },
      tenantAdmin,
      tenantAdmin.tenantId,
    );

    expect(result.deliveries).toEqual([]);
  });

  test("the hourly limit neither stops nor counts a security message", async () => {
    await harness.setSecret(SLACK_SECRET_KEY, `${stub.origin}${WEBHOOK_PATH}`);
    const service = serviceWith({ withSecrets: true, maxPerHour: 1 });
    const send = async (priority: "critical" | "normal") => {
      const result = await service.notify(
        "app:notify:limited",
        { route: { slack: "ops" }, data: { title: "hello" }, priority },
        tenantAdmin,
        tenantAdmin.tenantId,
      );
      return result.deliveries.map((delivery) => [delivery.status, delivery.error]);
    };

    expect(await send("critical")).toEqual([["sent", null]]);
    expect(await send("normal")).toEqual([["sent", null]]);
    expect(await send("normal")).toEqual([["skipped", "rate_limited"]]);
    expect(await send("critical")).toEqual([["sent", null]]);
  });

  test("a Redis failure at the hourly limit does not cost anyone the message", async () => {
    await harness.setSecret(SLACK_SECRET_KEY, `${stub.origin}${WEBHOOK_PATH}`);
    // A closed connection rejects every command, like a Redis that went away.
    const unreachable = harness.stack.redis.redis.duplicate();
    unreachable.disconnect();
    const service = serviceWith({ withSecrets: true, maxPerHour: 1, rateLimitRedis: unreachable });
    const send = async () => {
      const result = await service.notify(
        "app:notify:limiter-down",
        { route: { slack: "ops" }, data: { title: "hello" } },
        tenantAdmin,
        tenantAdmin.tenantId,
      );
      return result.deliveries.map((d) => [d.status, d.error]);
    };

    // With a working limiter the second one would be rate_limited.
    expect(await send()).toEqual([["sent", null]]);
    expect(await send()).toEqual([["sent", null]]);
  });

  test("the delivery log listens to the attempt stream and a notify signals it", async () => {
    const { stack } = harness;
    expect(stack.registry.getQueryHandler(DeliveryQueries.log)?.liveSources).toEqual([
      DELIVERY_ATTEMPT_AGGREGATE_TYPE,
    ]);
    await stack.eventDispatcher?.runOnce();
    const before = stack.events.sse.length;

    await serviceWith({ withSecrets: true }).notify(
      "app:notify:live",
      { route: { slack: "ops" }, data: { title: "hello" } },
      tenantAdmin,
      tenantAdmin.tenantId,
    );
    await stack.eventDispatcher?.runOnce();

    const signals = stack.events.sse
      .slice(before)
      .filter((event) => event.data["aggregateType"] === DELIVERY_ATTEMPT_AGGREGATE_TYPE);
    expect(signals.length).toBeGreaterThan(0);
  });
});
