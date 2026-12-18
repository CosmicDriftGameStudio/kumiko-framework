// Withdrawing an occasion marks its in-app messages as resolved: they stop counting as unread and
// the inbox reports resolvedAt. A message the reader already opened stays read.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createSseBroker } from "@cosmicdrift/kumiko-framework/api";
import {
  createSystemUser,
  defineFeature,
  defineWriteHandler,
  tenantChannel,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  IN_APP_NOTIFICATION_RESOLVED_EVENT,
  type InAppInboxResult,
} from "@cosmicdrift/kumiko-types/in-app-notification-types";
import * as z from "zod";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { DeliveryHandlers } from "../../delivery/constants.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { deliveryWithdrawalsTable } from "../../delivery/tables.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createChannelInAppFeature } from "../feature.ts";
import { inAppChannel } from "../in-app-channel.ts";
import { inAppMessagesTable } from "../tables.ts";

const reader = createTestUser({ id: 31, roles: ["User"] });
const otherTenantReader = createTestUser({ id: 32, roles: ["User"], tenantId: testTenantId(931) });

const probe = defineFeature("withdraw-inapp-probe", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "deliver",
      schema: z.object({
        userId: z.string(),
        title: z.string(),
        subjectKey: z.string().optional(),
      }),
      access: { roles: ["User"] },
      handler: async (event, ctx) => {
        const result = await inAppChannel.send(
          event.payload.userId,
          {
            notificationType: "withdraw-inapp-probe:notify:probe",
            title: event.payload.title,
            body: "b",
            data: {},
          },
          {
            db: ctx.db,
            registry: ctx.registry,
            sseBroker: undefined,
            tenantId: event.user.tenantId,
            subjectKey: event.payload.subjectKey,
          },
        );
        return { isSuccess: true as const, data: { status: result.status } };
      },
    }),
  );
});

const resolveApp = defineFeature("withdraw-app", (r) => {
  r.systemScope();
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
});

let stack: TestStack;
const pushed: Array<{ channel: string; type: string; data: Record<string, unknown> }> = [];

beforeAll(async () => {
  const memoryBroker = createSseBroker();
  stack = await setupTestStack({
    sseBroker: {
      ...memoryBroker,
      pushToChannel: async (channel, event) => {
        pushed.push({ channel, type: event.type, data: event.data });
        return memoryBroker.pushToChannel(channel, event);
      },
    },
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      probe,
      resolveApp,
    ],
  });
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    inAppMessagesTable,
    deliveryWithdrawalsTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

const deliver = (title: string, subjectKey?: string) =>
  stack.http.writeOk(
    "withdraw-inapp-probe:write:deliver",
    { userId: reader.id, title, ...(subjectKey !== undefined && { subjectKey }) },
    reader,
  );

const resolve = (subjectKey: string) =>
  stack.http.writeOk("withdraw-app:write:resolve", { subjectKey }, reader);

const inbox = () => stack.http.queryOk<InAppInboxResult>("channel-in-app:query:inbox", {}, reader);

const rowOf = async (title: string) => {
  const row = (await inbox()).rows.find((entry) => entry.title === title);
  if (row === undefined) throw new Error(`no inbox row ${title}`);
  return row;
};

describe("inbox after a withdrawal", () => {
  test("the matching message is resolved and no longer unread, others stay open", async () => {
    await deliver("Printer down", "printer-3");
    await deliver("Other thing", "printer-4");
    await deliver("No key");

    await resolve("printer-3");

    const resolved = await rowOf("Printer down");
    expect(resolved.isRead).toBe(true);
    expect(resolved.resolvedAt).not.toBeNull();
    expect((await rowOf("Other thing")).resolvedAt).toBeNull();
    expect((await rowOf("No key")).resolvedAt).toBeNull();
    const unread = await stack.http.queryOk<InAppInboxResult>(
      "channel-in-app:query:inbox",
      { unreadOnly: true },
      reader,
    );
    expect(unread.rows.map((row) => row.title).sort()).toEqual(["No key", "Other thing"]);
  });

  test("a message the reader already opened is resolved and stays read", async () => {
    await deliver("Opened before", "printer-5");
    const before = await rowOf("Opened before");
    await stack.http.writeOk("channel-in-app:write:mark-read", { id: before.id }, reader);
    expect((await rowOf("Opened before")).isRead).toBe(true);

    await resolve("printer-5");

    const after = await rowOf("Opened before");
    expect(after.isRead).toBe(true);
    expect(after.resolvedAt).not.toBeNull();
  });

  test("the same key in another tenant is untouched", async () => {
    await deliver("Mine", "printer-6");
    await stack.http.writeOk(
      "withdraw-app:write:resolve",
      { subjectKey: "printer-6" },
      otherTenantReader,
    );
    expect((await rowOf("Mine")).resolvedAt).toBeNull();
  });

  test("resolving the same key again leaves the time of the first resolution", async () => {
    await deliver("First alarm", "printer-7");
    await resolve("printer-7");
    const first = (await rowOf("First alarm")).resolvedAt;

    await deliver("Second alarm", "printer-7");
    await resolve("printer-7");

    expect((await rowOf("First alarm")).resolvedAt).toBe(first);
    const second = (await rowOf("Second alarm")).resolvedAt;
    expect(second).not.toBeNull();
    expect(Date.parse(second ?? "")).toBeGreaterThanOrEqual(Date.parse(first ?? ""));
  });

  test("a withdrawal that changes a row signals the reader on the tenant channel, one without a row does not", async () => {
    await deliver("Signalled", "printer-8");
    pushed.length = 0;

    await resolve("no-such-key");
    expect(pushed.filter((frame) => frame.type === IN_APP_NOTIFICATION_RESOLVED_EVENT)).toEqual([]);

    await resolve("printer-8");
    const frames = pushed.filter((frame) => frame.type === IN_APP_NOTIFICATION_RESOLVED_EVENT);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.channel).toBe(tenantChannel(reader.tenantId));
    expect(frames[0]?.data["userId"]).toBe(reader.id);
  });
});
