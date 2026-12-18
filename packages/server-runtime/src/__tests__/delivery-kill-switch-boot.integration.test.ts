// The prod boot reads KUMIKO_DELIVERY_KILLED_CHANNELS: a stopped channel skips the message with the
// stop's reason, and the boot log says the stop is active.
// Real Postgres, real /api/write call, notify wired through buildBootExtraContext.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  DELIVERY_CHANNEL_EXTENSION,
  deliveryAttemptsTable,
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
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { buildBootExtraContext } from "../run-prod-app.ts";

const admin = createTestUser({ roles: ["TenantAdmin"] });
const sentTo: string[] = [];
const warnings: string[] = [];
const spyLogger: Logger = {
  info: () => undefined,
  warn: (msg) => {
    warnings.push(msg);
  },
  debug: () => undefined,
  error: () => undefined,
  child: () => spyLogger,
};

const stoppableChannelFeature = defineFeature("stoppable-inline", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "stoppable",
    mode: "inline",
    send: async (address) => {
      sentTo.push(address);
      return { status: "sent" };
    },
  });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "running",
    mode: "inline",
    send: async (address) => {
      sentTo.push(address);
      return { status: "sent" };
    },
  });
});

const probeFeature = defineFeature("kill-switch-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.writeHandler(
    defineWriteHandler({
      name: "ping",
      schema: z.object({}),
      access: { roles: ["TenantAdmin"] },
      handler: async (_event, ctx) => {
        const notify = ctx.notify as NotifyFn;
        const result = await notify("app:notify:kill-switch", {
          route: { stoppable: "stopped-address", running: "running-address" },
          data: { title: "ping" },
          immediate: true,
        });
        return { isSuccess: true as const, data: result };
      },
    }),
  );
});

const features = [
  createConfigFeature(),
  createTenantFeature(),
  createDeliveryFeature(),
  stoppableChannelFeature,
  probeFeature,
];

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features,
    extraContext: (deps) =>
      buildBootExtraContext({
        db: deps.db,
        features,
        envSource: { KUMIKO_DELIVERY_KILLED_CHANNELS: " stoppable " },
        registry: deps.registry,
        hasAuth: false,
        log: spyLogger,
      }),
  });
  await unsafePushTables(stack.db, { deliveryAttemptsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

test("a stopped channel skips with channel_disabled, the others still send, the boot log warns", async () => {
  const result = await stack.http.writeOk<NotifyDispatched>(
    "kill-switch-probe:write:ping",
    {},
    admin,
  );

  const byChannel = Object.fromEntries(
    result.deliveries.map((d) => [d.channel, [d.status, d.error]]),
  );
  expect(byChannel["stoppable"]).toEqual(["skipped", "channel_disabled"]);
  expect(byChannel["running"]).toEqual(["sent", null]);
  expect(sentTo).toEqual(["running-address"]);
  expect(
    warnings.some((line) => line.includes("emergency stop") && line.includes("stoppable")),
  ).toBe(true);
});
