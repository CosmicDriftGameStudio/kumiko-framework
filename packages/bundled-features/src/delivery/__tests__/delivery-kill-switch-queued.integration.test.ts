// The emergency stop of a channel also stops what was queued before it was set: the send job asks
// the resolver again right before sending.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createSystemDbView, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type NotifyJobDispatcher,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import {
  DELIVERY_CHANNEL_EXTENSION,
  DELIVERY_KILL_SWITCH_EXTENSION_KEY,
  DeliveryJobs,
} from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import {
  deliveryAttemptsTable,
  deliveryHoldsTable,
  deliveryWithdrawalsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { ChannelResult, DeliveryService } from "../types.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const tenantId: TenantId = testTenantId(881);
const cipher = createTestEnvelopeCipher();
const OUTAGE = "withdraw-probe:notify:outage";

const mailsSent: string[] = [];
const mailProbe = defineFeature("withdraw-mail-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) => `${userId}@mail.test`,
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (address: string): Promise<ChannelResult> => {
      mailsSent.push(address);
      return { status: "sent" };
    },
  });
});

const catalogFeature = defineFeature("withdraw-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.outages.label": { en: "Outages" },
      "delivery.category.outages.hint": { en: "Outages and their end." },
    },
  });
  r.notification({
    name: "outage",
    catalog: {
      kind: "notice",
      category: "outages",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
});

const queuedJobs: { name: string; payload: Record<string, unknown> }[] = [];
const runner: NotifyJobDispatcher = {
  async dispatch(name, payload) {
    queuedJobs.push({ name, payload });
    return "stub-job-id";
  },
};

const silentLog: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLog,
};

let stack: TestStack;
let service: DeliveryService;
let killed = false;
const isChannelKilled = async () => killed;

function jobContext(jobTenantId: TenantId): JobContext {
  return {
    canDefer: true,
    defer: (delayMs: number) => ({ kind: "job-deferral", delayMs }) as const,
    db: stack.db,
    registry: stack.registry,
    services: {
      extensions: { [DELIVERY_KILL_SWITCH_EXTENSION_KEY]: isChannelKilled },
      configEncryption: cipher,
    },
    lifecycle: {},
    obs: { log: silentLog },
    systemDb: createSystemDbView(
      createTenantDb({
        db: stack.db,
        tenantId: jobTenantId,
        mode: "system",
        reason: "test: job context mirrors the systemScope() grant",
        grants: { unsafeRaw: { reason: "test: job context", grants: ["unsafeRaw"] } },
      }),
    ),
  } as unknown as JobContext; // @cast-boundary test-seam — fields the delivery jobs read
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      mailProbe,
      catalogFeature,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: runner as never, // @cast-boundary test-seam — the service only calls dispatch()
        addressCipher: cipher,
        isChannelKilled,
      });
      service = scopedForTest(ctx.deliveryService);
      return ctx;
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
    notificationAddressBlocksTable,
    deliveryHoldsTable,
    deliveryWithdrawalsTable,
    inAppMessagesTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

const address = "reader@kill-switch.example";

async function queueMail(): Promise<Record<string, unknown>> {
  queuedJobs.length = 0;
  mailsSent.length = 0;
  await service.notify(
    OUTAGE,
    {
      route: { email: address },
      recipientId: crypto.randomUUID(),
      data: { title: "Printer down", body: "Printer 3 does not answer" },
    },
    createSystemUser(tenantId),
    tenantId,
  );
  const job = queuedJobs.find(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  );
  if (job === undefined) throw new Error("no email job was queued");
  return job.payload;
}

async function lastMailAttempt(): Promise<string | undefined> {
  const rows = await selectMany<{ status: string; error: string | null }>(
    stack.db,
    deliveryAttemptsTable,
    { notificationType: OUTAGE, tenantId, channel: "email" },
  );
  const row = rows.at(-1);
  return row === undefined ? undefined : `${row.status}${row.error ? `:${row.error}` : ""}`;
}

describe("the emergency stop of a channel", () => {
  test("stops a message that was already waiting and the log names the reason", async () => {
    killed = false;
    const payload = await queueMail();

    killed = true;
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await lastMailAttempt()).toBe("skipped:channel_disabled");
  });

  test("a waiting message goes out while no stop is set", async () => {
    killed = false;
    const payload = await queueMail();

    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([address]);
    expect(await lastMailAttempt()).toBe("sent");
  });
});
