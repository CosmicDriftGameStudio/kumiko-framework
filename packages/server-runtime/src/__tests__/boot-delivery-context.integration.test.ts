// What the prod boot hands to the delivery service through buildBootExtraContext: its logger,
// its Redis and the emergency stop from the environment. Real Postgres and Redis, real /api/write.

import { beforeEach, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  DELIVERY_CHANNEL_EXTENSION,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  defineFeature,
  defineWriteHandler,
  type NotifyDispatched,
  type NotifyFn,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { buildBootExtraContext } from "../run-prod-app.ts";

const admin = createTestUser({ roles: ["TenantAdmin"] });
const sentTo: string[] = [];
const errors: string[] = [];
const warnings: string[] = [];
const spyLogger: Logger = {
  info: () => undefined,
  warn: (msg) => void warnings.push(msg),
  debug: () => undefined,
  error: (msg) => void errors.push(msg),
  child: () => spyLogger,
};

const channelsFeature = defineFeature("boot-channels", (r) => {
  r.requires({ features: ["delivery"] });
  for (const entity of ["stoppable", "running"]) {
    r.applyExtension({
      name: DELIVERY_CHANNEL_EXTENSION,
      entity,
      mode: "inline",
      send: async (address) => {
        sentTo.push(address);
        return { status: "sent" };
      },
    });
  }
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "leaky",
    mode: "inline",
    send: async () => {
      throw new Error("POST https://hooks.example.com/services/SECRET123 failed");
    },
  });
});

const probeFeature = defineFeature("boot-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.writeHandler(
    defineWriteHandler({
      name: "ping",
      schema: z.object({
        route: z.record(z.string(), z.string()),
        idempotencyKey: z.string().optional(),
      }),
      access: { roles: ["TenantAdmin"] },
      handler: async ({ payload }, ctx) => {
        const notify = ctx.notify as NotifyFn;
        const data = await notify("app:notify:boot-probe", {
          ...payload,
          data: { title: "ping" },
          immediate: true,
        });
        return { isSuccess: true as const, data };
      },
    }),
  );
});

const features = [
  createConfigFeature(),
  createTenantFeature(),
  createDeliveryFeature(),
  channelsFeature,
  probeFeature,
];

const stack = setupTestStackForSuite(() => ({
  features,
  extraContext: ({ db, registry, redis }) =>
    buildBootExtraContext({
      db,
      features,
      envSource: { KUMIKO_DELIVERY_KILLED_CHANNELS: " stoppable " },
      registry,
      hasAuth: false,
      redis,
      log: spyLogger,
    }),
}));

beforeEach(() => {
  sentTo.length = 0;
});

const ping = (payload: { route: Record<string, string>; idempotencyKey?: string }) =>
  stack.http.writeOk<NotifyDispatched>("boot-probe:write:ping", payload, admin);

test("a failing channel is logged redacted to the boot logger, not the console", async () => {
  const originalError = console.error;
  const onConsole: unknown[][] = [];
  console.error = (...args: unknown[]) => void onConsole.push(args);
  try {
    const { kind, deliveries } = await ping({ route: { leaky: "somewhere" } });

    expect(kind).toBe("dispatched");
    expect(deliveries.map((d) => [d.status, d.error])).toEqual([["failed", "send_failed"]]);
    const line = errors.find((message) => message.includes("send_failed"));
    expect(line).toBeDefined();
    expect(line).not.toContain("SECRET123");
    expect(onConsole).toEqual([]);
  } finally {
    console.error = originalError;
  }
});

test("two notify calls with the same idempotencyKey deliver once", async () => {
  const message = { route: { running: "somewhere" }, idempotencyKey: "boot-idem-1" };
  await ping(message);
  await ping(message);
  expect(sentTo).toEqual(["somewhere"]);
});

test("a stopped channel skips, the others still send, the boot log warns", async () => {
  const { deliveries } = await ping({
    route: { stoppable: "stopped-address", running: "running-address" },
  });
  const byChannel = Object.fromEntries(deliveries.map((d) => [d.channel, [d.status, d.error]]));

  expect(byChannel).toEqual({
    stoppable: ["skipped", "channel_disabled"],
    running: ["sent", null],
  });
  expect(sentTo).toEqual(["running-address"]);
  expect(warnings).toContainEqual(expect.stringMatching(/emergency stop.*stoppable/s));
});
