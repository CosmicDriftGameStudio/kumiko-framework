// An occasion that falls away is withdrawn by its subjectKey: what waits for it is not sent, also
// the mail "only if unread", while a message queued for the same key afterwards goes out.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { createSystemDbView, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  defineWriteHandler,
  type JobContext,
  type NotifyJobDispatcher,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryHandlers, DeliveryJobs } from "../constants.ts";
import { WHEN_UNREAD_WAIT_MS } from "../effective-delivery-mode.ts";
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
const otherTenantId: TenantId = testTenantId(882);
const cipher = createTestEnvelopeCipher();
const OUTAGE = "withdraw-probe:notify:outage";
const SUBJECT = "printer-3-down";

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
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.outages.label": { en: "Outages" },
      "delivery.category.outages.hint": { en: "Outages and their end." },
    },
  });
  // The way an app does it: its own handler, run by a normal user, withdraws through the system role.
  r.writeHandler(
    defineWriteHandler({
      name: "resolve",
      schema: z.object({ subjectKey: z.string() }),
      access: { roles: ["User"] },
      systemScope: true,
      handler: async (event, ctx) => {
        await ctx.dispatch.writeAs(
          createSystemUser(event.user.tenantId),
          DeliveryHandlers.withdraw,
          {
            subjectKey: event.payload.subjectKey,
          },
        );
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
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
let counter = 0;

function jobContext(jobTenantId: TenantId): JobContext {
  return {
    canDefer: true,
    defer: (delayMs: number) => ({ kind: "job-deferral", delayMs }) as const,
    db: stack.db,
    registry: stack.registry,
    services: { extensions: {}, configEncryption: cipher },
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

afterEach(() => setSystemTime());

async function member(mode?: "when-unread"): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `withdraw-${counter}@example.com`,
    displayName: `Withdraw ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  if (mode !== undefined) {
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: OUTAGE, channel: "email", mode },
      createTestUser({ id, tenantId }),
    );
  }
  return id;
}

async function notifyAndQueueMail(
  target: { readonly to: string } | { readonly route: { readonly email: string } },
  options: { readonly subjectKey?: string; readonly inTenant?: TenantId } = {},
): Promise<Record<string, unknown>> {
  const inTenant = options.inTenant ?? tenantId;
  queuedJobs.length = 0;
  mailsSent.length = 0;
  await service.notify(
    OUTAGE,
    {
      ...target,
      ...("route" in target && { recipientId: crypto.randomUUID() }),
      ...(options.subjectKey !== undefined && { subjectKey: options.subjectKey }),
      data: { title: "Printer down", body: "Printer 3 does not answer" },
    },
    createSystemUser(inTenant),
    inTenant,
  );
  const job = queuedJobs.find(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  );
  if (job === undefined) throw new Error("no email job was queued");
  return job.payload;
}

async function withdraw(subjectKey: string, inTenant: TenantId = tenantId): Promise<void> {
  await stack.http.writeOk(
    "withdraw-probe:write:resolve",
    { subjectKey },
    createTestUser({ id: 90, roles: ["User"], tenantId: inTenant }),
  );
}

async function withdrawalRowCount(subjectKey: string): Promise<number> {
  const rows = await selectMany(stack.db, deliveryWithdrawalsTable, { tenantId, subjectKey });
  return rows.length;
}

async function lastMailAttempt(inTenant: TenantId = tenantId): Promise<string | undefined> {
  const rows = await selectMany<{ status: string; error: string | null; channel: string }>(
    stack.db,
    deliveryAttemptsTable,
    { notificationType: OUTAGE, tenantId: inTenant, channel: "email" },
  );
  const row = rows.at(-1);
  return row === undefined ? undefined : `${row.status}${row.error ? `:${row.error}` : ""}`;
}

describe("withdrawing an occasion", () => {
  test("a waiting mail is not sent and the log says withdrawn", async () => {
    const userId = await member();
    const payload = await notifyAndQueueMail({ to: userId }, { subjectKey: SUBJECT });
    expect(payload["subjectKey"]).toBe(SUBJECT);

    await withdraw(SUBJECT);
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await lastMailAttempt()).toBe("skipped:withdrawn");
  });

  test("the mail only if unread is dropped after the wait, as withdrawn and not as already read", async () => {
    const userId = await member("when-unread");
    const payload = await notifyAndQueueMail({ to: userId }, { subjectKey: SUBJECT });

    await withdraw(SUBJECT);
    setSystemTime(new Date(Date.now() + WHEN_UNREAD_WAIT_MS + 60_000));
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await lastMailAttempt()).toBe("skipped:withdrawn");
  });

  test("a message queued for the same key after the withdrawal goes out", async () => {
    const userId = await member();
    await withdraw(SUBJECT);

    setSystemTime(new Date(Date.now() + 60_000));
    const payload = await notifyAndQueueMail({ to: userId }, { subjectKey: SUBJECT });
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([`${userId}@mail.test`]);
    expect(await lastMailAttempt()).toBe("sent");
  });

  test("an address without an account is withdrawn like a member", async () => {
    const address = "reader@subscribers.example";
    const payload = await notifyAndQueueMail(
      { route: { email: address } },
      { subjectKey: SUBJECT },
    );

    await withdraw(SUBJECT);
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await lastMailAttempt()).toBe("skipped:withdrawn");
  });

  test("another tenant with the same key keeps its mail", async () => {
    const address = "reader@other-tenant.example";
    const payload = await notifyAndQueueMail(
      { route: { email: address } },
      { subjectKey: SUBJECT, inTenant: otherTenantId },
    );

    await withdraw(SUBJECT, tenantId);
    await deliverySendJob(payload, jobContext(otherTenantId));

    expect(mailsSent).toEqual([address]);
    expect(await lastMailAttempt(otherTenantId)).toBe("sent");
  });

  test("a message without a subjectKey is not touched", async () => {
    const address = "reader@no-key.example";
    const payload = await notifyAndQueueMail({ route: { email: address } });
    expect(payload["subjectKey"]).toBeUndefined();

    await withdraw(SUBJECT);
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([address]);
    expect(await lastMailAttempt()).toBe("sent");
  });

  test("a subjectKey over 200 characters is refused when sending", async () => {
    await expect(
      service.notify(
        OUTAGE,
        { route: { email: "long@key.example" }, subjectKey: "k".repeat(201) },
        createSystemUser(tenantId),
        tenantId,
      ),
    ).rejects.toThrow();
  });

  test("two withdrawals of a new key at the same time both succeed", async () => {
    await Promise.all([withdraw("race-new-key"), withdraw("race-new-key")]);
    expect(await withdrawalRowCount("race-new-key")).toBe(1);
  });

  test("two withdrawals of an existing key at the same time both succeed", async () => {
    await withdraw("race-existing-key");
    await Promise.all([withdraw("race-existing-key"), withdraw("race-existing-key")]);
    expect(await withdrawalRowCount("race-existing-key")).toBe(1);
  });
});
