// Delivery stores and returns only fixed error codes. A channel that throws with a
// provider URL (token in the path) and a recipient address in its message must not
// leak either into the attempt row, the event, NotifyResult or the job failure.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  type NotifyDispatched,
  type NotifyFn,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { DELIVERY_CHANNEL_EXTENSION } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { ChannelResult } from "../types.ts";

const LEAKY_MESSAGE =
  "POST https://hooks.example.com/services/SECRET123 failed for ops@example.com";
const admin = createTestUser({ roles: ["TenantAdmin"] });

const logged: string[] = [];
const recordingLogger: Logger = {
  info: () => undefined,
  warn: () => undefined,
  debug: () => undefined,
  error: (msg) => {
    logged.push(msg);
  },
  child: () => recordingLogger,
};

function leakyChannelFeature(name: string, behavior: "send" | "render", mode: "inline" | "queued") {
  return defineFeature(name, (r) => {
    r.requires({ features: ["delivery"] });
    r.applyExtension({
      name: DELIVERY_CHANNEL_EXTENSION,
      entity: name,
      mode,
      render: async () => {
        if (behavior === "render") throw new Error(LEAKY_MESSAGE);
        return { html: "<p>x</p>", subject: "x" };
      },
      send: async (): Promise<ChannelResult> => {
        if (behavior === "send") throw new Error(LEAKY_MESSAGE);
        return { status: "sent" };
      },
    });
  });
}

const sentAttemptIds: string[] = [];

const attemptIdProbeFeature = defineFeature("attempt-id-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "attempt-id-probe",
    mode: "inline",
    send: async (_address, _message, ctx): Promise<ChannelResult> => {
      if (ctx.deliveryAttemptId !== undefined) sentAttemptIds.push(ctx.deliveryAttemptId);
      throw new Error(LEAKY_MESSAGE);
    },
  });
});

const probeFeature = defineFeature("codes-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.writeHandler(
    defineWriteHandler({
      name: "ping",
      schema: z.object({
        channel: z.string(),
        notificationType: z.string(),
        immediate: z.boolean().optional(),
      }),
      access: { roles: ["TenantAdmin"] },
      handler: async (event, ctx) => {
        const notify = ctx.notify as NotifyFn;
        const result = await notify(event.payload.notificationType, {
          route: { [event.payload.channel]: "somewhere" },
          data: { title: "ping" },
          ...(event.payload.immediate && { immediate: true }),
        });
        return { isSuccess: true, data: result };
      },
    }),
  );
});

async function buildStack(withJobs: boolean): Promise<TestStack> {
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createDeliveryFeature({ sendRetryDelayMs: 10 }),
      leakyChannelFeature("leaky-send", "send", "queued"),
      leakyChannelFeature("leaky-render", "render", "queued"),
      attemptIdProbeFeature,
      probeFeature,
    ],
    ...(withJobs && { jobs: { consumerLane: "worker" } }),
    extraContext: (deps) =>
      createDeliveryTestContext(deps, {
        log: recordingLogger,
        addressCipher: createTestEnvelopeCipher(),
      }),
  });
  await unsafePushTables(stack.db, { deliveryAttemptsTable });
  return stack;
}

async function expectNoLeak(stack: TestStack, notificationType: string, code: string) {
  const rows = await selectMany<{ status: string; error: string | null }>(
    stack.db,
    deliveryAttemptsTable,
    { notificationType },
  );
  expect(rows.map((r) => [r.status, r.error])).toEqual([["failed", code]]);
  const events = await selectMany(stack.db, eventsTable, { aggregateType: "deliveryAttempt" });
  const payloads = events.map((e) => JSON.stringify(e["payload"]));
  const mine = payloads.filter((p) => p.includes(notificationType));
  expect(mine.length).toBeGreaterThan(0);
  const serialized = JSON.stringify([rows, mine]);
  expect(serialized).not.toContain("SECRET123");
  expect(serialized).not.toContain("ops@example.com");
}

describe("inline path (no job runner)", () => {
  let stack: TestStack;

  beforeAll(async () => {
    stack = await buildStack(false);
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test.each([
    ["leaky-send", "send_failed"],
    ["leaky-render", "render_failed"],
  ])(
    "%s -> %s in result, row and event; the log names the error class only",
    async (channel, code) => {
      logged.length = 0;
      const notificationType = `app:notify:codes-${channel}`;

      const result = await stack.http.writeOk<NotifyDispatched>(
        "codes-probe:write:ping",
        { channel, notificationType, immediate: true },
        admin,
      );

      expect(result.kind).toBe("dispatched");
      expect(result.deliveries.map((d) => [d.status, String(d.error)])).toEqual([["failed", code]]);
      await expectNoLeak(stack, notificationType, code);
      const logLine = logged.find((l) => l.includes(code));
      expect(logLine).toBeDefined();
      expect(logLine).toContain(`${code}: Error`);
      expect(logLine).not.toContain("hooks.example.com");
      expect(logLine).not.toContain("/services");
      expect(logLine).not.toContain("failed for");
      expect(logLine).not.toContain("SECRET123");
      expect(logLine).not.toContain("ops@example.com");
    },
  );
});

describe("inline failure keeps the attempt id the send was given", () => {
  let stack: TestStack;

  beforeAll(async () => {
    stack = await buildStack(false);
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test("the failed row is stored under the id the channel received", async () => {
    sentAttemptIds.length = 0;
    const notificationType = "app:notify:codes-attempt-id";

    await stack.http.writeOk(
      "codes-probe:write:ping",
      { channel: "attempt-id-probe", notificationType, immediate: true },
      admin,
    );

    expect(sentAttemptIds).toHaveLength(1);
    const rows = await selectMany<{ id: string }>(stack.db, deliveryAttemptsTable, {
      notificationType,
    });
    expect(rows.map((r) => r.id)).toEqual(sentAttemptIds);
  });
});

describe("job path", () => {
  let stack: TestStack;

  beforeAll(async () => {
    stack = await buildStack(true);
  });
  afterAll(async () => {
    await stack.cleanup();
  });

  test.each([
    ["leaky-send", "send_failed"],
    ["leaky-render", "render_failed"],
  ])("%s -> %s on the attempt; the job failure carries no raw text", async (channel, code) => {
    const notificationType = `app:notify:codes-job-${channel}`;
    await stack.http.writeOk("codes-probe:write:ping", { channel, notificationType }, admin);

    const drainError = await stack.drainJobs().then(
      () => undefined,
      (e: unknown) => e,
    );

    expect(drainError).toBeInstanceOf(Error);
    expect(String((drainError as Error).message)).not.toContain("SECRET123");
    expect(String((drainError as Error).message)).not.toContain("ops@example.com");
    await expectNoLeak(stack, notificationType, code);
  });
});
