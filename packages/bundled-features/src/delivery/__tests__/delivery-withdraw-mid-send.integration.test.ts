// Without a job runner notify() sends one recipient after the other, so a test can act in between.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { inAppChannel } from "../../channel-in-app/in-app-channel.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { seedUser } from "../../user/seeding.ts";
import { buildChannelContext } from "../channel-context.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import {
  mailHooks,
  mailsSent,
  OUTAGE,
  outageCipher,
  type QueuedOutageStack,
  setupQueuedOutageStack,
} from "./queued-outage-harness.ts";

const tenantId: TenantId = testTenantId(883);
const data = { title: "Printer down", body: "Printer 3 does not answer" };

let outage: QueuedOutageStack;
let counter = 0;

beforeAll(async () => {
  outage = await setupQueuedOutageStack();
  await seedTenant(outage.stack.db, { id: tenantId, key: "t-mid-send", name: "Tenant" });
});

afterAll(async () => {
  await outage.stack.cleanup();
});

afterEach(() => {
  mailHooks.afterSend = undefined;
  mailHooks.addressless = undefined;
  mailsSent.length = 0;
});

async function member(): Promise<string> {
  counter += 1;
  const { id } = await seedUser(outage.stack.db, {
    email: `mid-send-${counter}@example.com`,
    displayName: `Mid send ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(outage.stack.db, { userId: id, tenantId, roles: ["Member"] });
  return id;
}

async function withdraw(subjectKey: string): Promise<void> {
  await outage.stack.http.writeOk(
    "withdraw-probe:write:resolve",
    { subjectKey },
    createTestUser({ id: 90, roles: ["User"], tenantId }),
  );
}

function notifyNow(to: string[], subjectKey: string) {
  return outage.service.notify(
    OUTAGE,
    { to, subjectKey, data, immediate: true },
    createSystemUser(tenantId),
    tenantId,
  );
}

const inboxOf = (userId: string) =>
  selectMany<{ isRead: boolean; resolvedAt: unknown }>(outage.stack.db, inAppMessagesTable, {
    userId,
  });

describe("withdrawing while notify() is still sending", () => {
  test("those not served yet get nothing, and a later notify() goes out", async () => {
    const first = await member();
    const second = await member();
    mailHooks.afterSend = async () => {
      mailHooks.afterSend = undefined;
      await withdraw("mid-send");
    };

    const result = await notifyNow([first, second], "mid-send");

    expect(mailsSent).toEqual([`${first}@mail.test`]);
    expect(
      result.deliveries
        .filter((delivery) => delivery.recipientId === second)
        .map((delivery) => delivery.error),
    ).toEqual(["withdrawn", "withdrawn"]);
    expect(await inboxOf(second)).toEqual([]);
    expect((await inboxOf(first)).map((row) => row.resolvedAt !== null)).toEqual([true]);

    await notifyNow([second], "mid-send");

    expect(mailsSent).toEqual([`${first}@mail.test`, `${second}@mail.test`]);
    expect((await inboxOf(second)).map((row) => row.resolvedAt)).toEqual([null]);
  });

  test("a direct route is logged as withdrawn and without its address", async () => {
    // The kill switch is asked right before the withdrawal check.
    const service = createDeliveryService({
      db: outage.stack.db,
      registry: outage.stack.registry,
      channels: collectChannels(outage.stack.registry),
      addressCipher: outageCipher,
      isChannelKilled: async () => {
        await withdraw("mid-send-route");
        return false;
      },
    });

    const result = await service.notify(
      OUTAGE,
      { route: { email: "direct@mail.test" }, subjectKey: "mid-send-route", data },
      createSystemUser(tenantId),
      tenantId,
    );

    expect(mailsSent).toEqual([]);
    expect(result.deliveries.map(({ status, error }) => [status, error])).toEqual([
      ["skipped", "withdrawn"],
    ]);
    const attempts = await selectMany<{ recipientAddress: string | null }>(
      outage.stack.db,
      deliveryAttemptsTable,
      { tenantId, id: result.deliveries[0]?.deliveryAttemptId ?? "" },
    );
    expect(attempts.map((row) => row.recipientAddress)).toEqual([null]);
  });

  test("an in-app row written after the withdrawal is stored as done", async () => {
    const userId = await member();
    const notifiedAtEpochMs = Date.now();
    await withdraw("insert-race");

    await inAppChannel.send(
      userId,
      { notificationType: OUTAGE, title: data.title, body: data.body, data },
      buildChannelContext(
        outage.stack.db,
        outage.stack.registry,
        undefined,
        tenantId,
        undefined,
        undefined,
        { subjectKey: "insert-race", notifiedAtEpochMs },
      ),
    );

    const rows = await inboxOf(userId);
    expect(rows.map((row) => [row.isRead, row.resolvedAt !== null])).toEqual([[true, true]]);
  });
});

describe("the hourly limit", () => {
  test("counts only messages that can go out", async () => {
    const withoutAddress = await member();
    const reachable = await member();
    mailHooks.addressless = withoutAddress;
    const service = createDeliveryService({
      db: outage.stack.db,
      registry: outage.stack.registry,
      channels: collectChannels(outage.stack.registry),
      addressCipher: outageCipher,
      rateLimit: {
        redis: outage.stack.redis.redis,
        maxPerHour: 1,
        keyPrefix: "test:mid-send:rate",
      },
    });

    const result = await service.notify(
      OUTAGE,
      { to: [withoutAddress, reachable], channels: ["email"], data },
      createSystemUser(tenantId),
      tenantId,
    );

    expect(
      result.deliveries.map((delivery) => [delivery.recipientId, delivery.status, delivery.error]),
    ).toEqual([
      [withoutAddress, "skipped", "no_address"],
      [reachable, "sent", null],
    ]);
  });

  test("a withdrawn recipient does not use it up", async () => {
    const first = await member();
    const second = await member();
    const service = createDeliveryService({
      db: outage.stack.db,
      registry: outage.stack.registry,
      channels: collectChannels(outage.stack.registry),
      addressCipher: outageCipher,
      rateLimit: {
        redis: outage.stack.redis.redis,
        maxPerHour: 2,
        keyPrefix: "test:mid-send:withdrawn-rate",
      },
    });
    const emailTo = (to: string[]) =>
      service.notify(
        OUTAGE,
        { to, channels: ["email"], subjectKey: "mid-send-rate", data, immediate: true },
        createSystemUser(tenantId),
        tenantId,
      );
    mailHooks.afterSend = async () => {
      mailHooks.afterSend = undefined;
      await withdraw("mid-send-rate");
    };

    await emailTo([first, second]);
    const later = await emailTo([second]);

    expect(later.deliveries.map((delivery) => [delivery.status, delivery.error])).toEqual([
      ["sent", null],
    ]);
    expect(mailsSent).toEqual([`${first}@mail.test`, `${second}@mail.test`]);
  });
});
