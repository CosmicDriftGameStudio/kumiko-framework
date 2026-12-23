// runProdApp and runWorkerApp wire ctx.notify to the delivery job pipeline and to the tenant
// secrets: a chat channel addressed via `route` reaches its (local) provider stub without any
// app-side wiring, and a mail sent by a worker job follows the worker's `unsubscribe` and
// `defaultLocale` options. Real Postgres + Redis, real BullMQ worker, real /api/write calls.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createChannelInAppFeature,
  inAppMessagesTable,
} from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import { createChannelSlackFeature } from "@cosmicdrift/kumiko-bundled-features/channel-slack";
import { createChannelTelegramFeature } from "@cosmicdrift/kumiko-bundled-features/channel-telegram";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  type ChannelMessage,
  createDeliveryFeature,
  DELIVERY_CHANNEL_EXTENSION,
  deliveryAttemptsTable,
  deliveryHoldsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPreferencesTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import {
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import {
  createTenantFeature,
  tenantEntity,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, emitEvent, type NotifyFn } from "@cosmicdrift/kumiko-framework/engine";
import { getStreamVersion } from "@cosmicdrift/kumiko-framework/event-store";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { makeDispatchSystemWrite } from "../extra-routes-deps.ts";
import type { ProdAppHandle } from "../run-prod-app.ts";
import type { RunWorkerAppOptions } from "../run-worker-app.ts";
import { bootSuite, call, TENANT_ID } from "./boot-stage.ts";

const suite = bootSuite({
  entities: [tenantEntity],
  tables: {
    configValuesTable,
    tenantMembershipsTable,
    inAppMessagesTable,
    notificationPreferencesTable,
    tenant_secrets: tenantSecretsTable,
    store_delivery_attempts: deliveryAttemptsTable,
    deliveryHoldsTable,
    notificationAddressBlocksTable,
    notificationAddressOptOutsTable,
  },
});

function wiredNotify(ctx: { readonly notify?: NotifyFn }): NotifyFn {
  if (!ctx.notify) throw new Error("the boot wired no ctx.notify");
  return ctx.notify;
}

describe("runProdApp: channels deliver without app wiring", () => {
  // Chat provider stand-in.
  let chatStub: ReturnType<typeof Bun.serve>;
  let origin: string;
  const postedPaths: string[] = [];

  beforeEach(() => {
    postedPaths.length = 0;
    chatStub = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        await req.text();
        postedPaths.push(new URL(req.url).pathname);
        return new Response("ok");
      },
    });
    origin = `http://127.0.0.1:${chatStub.port}`;
  });
  afterEach(() => chatStub.stop(true));

  const OPS_NOTIFICATION = "ops:notify:announcement";
  const opsFeature = defineFeature("ops", (r) => {
    r.requires({ features: ["delivery"] });
    r.writeHandler({
      name: "announce",
      schema: z.object({
        route: z.record(z.string(), z.string()),
        immediate: z.boolean().optional(),
      }),
      access: { roles: ["TenantAdmin"] },
      handler: async (event, ctx) => ({
        isSuccess: true as const,
        data: await wiredNotify(ctx)(OPS_NOTIFICATION, {
          route: event.payload.route,
          data: { title: "Deploy done" },
          ...(event.payload.immediate && { immediate: true }),
        }),
      }),
    });
    r.writeHandler({
      name: "announce-tenant",
      schema: z.object({}),
      access: { roles: ["TenantAdmin"] },
      handler: async (_event, ctx) => ({
        isSuccess: true as const,
        data: await wiredNotify(ctx)(OPS_NOTIFICATION, {
          to: { tenant: TENANT_ID },
          data: { title: "Maintenance tonight" },
        }),
      }),
    });
  });

  const bootWithChannels = () => {
    const local = { allowedHosts: ["127.0.0.1"], requireHttps: false };
    return suite.bootProd({
      features: [
        createConfigFeature(),
        createSecretsFeature(),
        createTenantFeature(),
        createDeliveryFeature(),
        createChannelInAppFeature(),
        createChannelSlackFeature(local),
        createChannelTelegramFeature({ apiBaseUrl: origin, ...local }),
        opsFeature,
      ],
      allowPlaintextPii: "test: chat delivery wiring, not crypto",
      masterKey: createEnvMasterKeyProvider({
        env: {
          KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
          KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
        },
      }),
      jobs: { queueNamePrefix: testRunQueueNamePrefix("test-delivery") },
    });
  };

  async function write(
    app: ProdAppHandle,
    type: string,
    payload: Record<string, unknown>,
    role = "TenantAdmin",
  ): Promise<unknown> {
    const { status, body } = await call(app, "write", type, payload, { roles: [role] });
    expect(status).toBe(200);
    return body["data"];
  }

  const attemptsOf = (channel: string) =>
    selectMany<{ id: string; status: string; error: string | null }>(
      suite.db,
      deliveryAttemptsTable,
      { channel },
    );

  test.each([
    {
      channel: "slack",
      key: "channel-slack:webhooks.ops",
      secret: () => `${origin}/slack-hook`,
      address: "ops",
      path: "/slack-hook",
    },
    {
      channel: "telegram",
      key: "channel-telegram:secret:bot-token",
      secret: () => "123:TESTTOKEN-0123456789",
      address: "424242",
      path: "/bot123:TESTTOKEN-0123456789/sendMessage",
    },
  ])(
    "$channel: ctx.notify(route) queues, the job posts exactly once with the tenant secret",
    async ({ channel, key, secret, address, path }) => {
      const app = await bootWithChannels();
      await write(app, "secrets:write:set", { key, value: secret() });
      // The deferred notify returns no attempt id: the attempt is the channel row that was not
      // there before.
      const before = new Set((await attemptsOf(channel)).map((row) => row.id));
      const created = async () => (await attemptsOf(channel)).filter((row) => !before.has(row.id));

      expect(await write(app, "ops:write:announce", { route: { [channel]: address } })).toEqual({
        kind: "deferred",
      });

      await waitFor(async () => (await created()).some((row) => row.status === "sent"));
      const attempts = await created();
      expect(attempts).toMatchObject([{ status: "sent", error: null }]);
      expect(postedPaths).toEqual([path]);
      expect(await getStreamVersion(suite.db, attempts[0]?.id ?? "", TENANT_ID)).toBe(2);
    },
  );

  test("immediate: delivers inline with the tenant secret and reports sent", async () => {
    const app = await bootWithChannels();
    const value = `${origin}/slack-hook`;
    await write(app, "secrets:write:set", { key: "channel-slack:webhooks.ops", value });

    const announced = { route: { slack: "ops" }, immediate: true };
    expect(await write(app, "ops:write:announce", announced)).toMatchObject({
      kind: "dispatched",
      deliveries: [{ channel: "slack", status: "sent" }],
    });
    expect(postedPaths).toEqual(["/slack-hook"]);
  });

  test("immediate without a stored secret reports failed + missing_credentials", async () => {
    const app = await bootWithChannels();

    const announced = { route: { slack: "unconfigured" }, immediate: true };
    expect(await write(app, "ops:write:announce", announced)).toMatchObject({
      kind: "dispatched",
      deliveries: [{ channel: "slack", status: "failed", error: "missing_credentials" }],
    });
    expect(postedPaths).toEqual([]);
  });

  test("tenant broadcast reaches every member without an explicit tenantUserIdsQuery", async () => {
    const app = await bootWithChannels();
    const memberIds = [
      "00000000-0000-4000-8000-0000000000a1",
      "00000000-0000-4000-8000-0000000000a2",
    ];
    const tenant = { key: "broadcast", name: "Broadcast Tenant" };
    await write(app, "tenant:write:create", tenant, "SystemAdmin");
    for (const userId of memberIds) {
      const member = { userId, tenantId: TENANT_ID, roles: ["User"] };
      await write(app, "tenant:write:add-member", member, "SystemAdmin");
    }

    expect(await write(app, "ops:write:announce-tenant", {})).toEqual({ kind: "deferred" });

    const rows = await selectMany<{ userId: string }>(suite.db, inAppMessagesTable, {});
    expect(rows.map((row) => row.userId).sort()).toEqual(memberIds);
  });
});

describe("runWorkerApp: a mail sent by a worker job", () => {
  const APP_ORIGIN = "https://app.example";
  const sentMessages: ChannelMessage[] = [];

  const captureEmailChannelFeature = defineFeature("channel-email", (r) => {
    r.requires({ features: ["delivery"] });
    r.applyExtension({
      name: DELIVERY_CHANNEL_EXTENSION,
      entity: "email",
      mode: "inline",
      send: async (address, message) => {
        sentMessages.push(message);
        return { status: "sent", address };
      },
    });
  });

  const digestFeature = defineFeature("digest-probe", (r) => {
    r.requires({ features: ["delivery"] });
    r.notification({
      name: "digest",
      unsubscribe: true,
      templates: { email: (data, { locale }) => ({ ...data, writtenIn: locale }) },
    });
    const triggered = r.defineEvent("triggered", z.object({}), { piiFields: "none" });
    r.writeHandler({
      name: "trigger",
      schema: z.object({}),
      access: { roles: ["SystemAdmin"] },
      handler: async (_event, ctx) => {
        await emitEvent(ctx, triggered, {
          aggregateId: crypto.randomUUID(),
          expectedVersion: 0,
          aggregateType: "digest-request",
          payload: {},
        });
        return { isSuccess: true as const, data: {} };
      },
    });
    r.job({
      name: "send-digest",
      trigger: { on: "triggered" },
      runIn: "worker",
      handler: async (_payload, ctx) => {
        await wiredNotify(ctx)("digest-probe:notify:digest", {
          route: { email: "reader@external.test" },
          data: { title: "Digest" },
          immediate: true,
        });
      },
    });
  });

  test.each<[string, Partial<RunWorkerAppOptions>, { link: boolean; writtenIn: string }]>([
    [
      "carries a signed link when the worker got the unsubscribe option",
      { unsubscribe: { secret: randomBytes(32).toString("hex") } },
      { link: true, writtenIn: "en" },
    ],
    [
      "without a stored language uses the defaultLocale option",
      { defaultLocale: "de" },
      { link: false, writtenIn: "de" },
    ],
    [
      "without both options has no unsubscribe link and is written in English",
      {},
      { link: false, writtenIn: "en" },
    ],
  ])("%s", async (_name, options, expected) => {
    sentMessages.length = 0;
    const worker = await suite.bootWorker({
      features: [
        createConfigFeature(),
        createTenantFeature(),
        createDeliveryFeature(),
        captureEmailChannelFeature,
        digestFeature,
      ],
      blindIndexKey: randomBytes(32).toString("base64"),
      allowPlaintextPii: "test: unsubscribe wiring focus, not PII crypto",
      jobs: { queueNamePrefix: testRunQueueNamePrefix("test-worker-unsub") },
      env: { APP_BASE_URL: APP_ORIGIN },
      ...options,
    });

    const triggered = await makeDispatchSystemWrite(worker.entrypoint.dispatcher)({
      handlerQn: "digest-probe:write:trigger",
      payload: {},
      tenantId: TENANT_ID,
    });
    expect(triggered.isSuccess).toBe(true);
    await waitFor(() => sentMessages.length > 0, { delays: Array(80).fill(100) });

    const data = sentMessages[0]?.data;
    expect(data?.["writtenIn"]).toBe(expected.writtenIn);
    expect(data?.["unsubscribeUrl"]).toEqual(
      expected.link
        ? expect.stringContaining(`${APP_ORIGIN}/api/delivery/unsubscribe?token=`)
        : undefined,
    );
  });
});
