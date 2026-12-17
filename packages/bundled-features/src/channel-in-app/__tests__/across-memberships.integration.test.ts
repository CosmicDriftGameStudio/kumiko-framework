// channel-in-app with acrossMemberships: one list over every active administration of the person,
// each row naming its tenant; nothing of ended memberships, third tenants or other people.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { defineFeature, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createChannelInAppFeature } from "../feature.ts";
import { inAppChannel } from "../in-app-channel.ts";
import { inAppMessagesTable } from "../tables.ts";

const FIRST = testTenantId(31);
const SECOND = testTenantId(32);
const THIRD = testTenantId(33);

const anna = createTestUser({ id: 41, roles: ["User"], tenantId: FIRST });
const bert = createTestUser({ id: 42, roles: ["User"], tenantId: FIRST });

type Row = { id: number; title: string; tenantId: string; tenantName: string | null };
type Inbox = { rows: Row[]; total: number };

const probe = defineFeature("across-probe", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "deliver",
      schema: z.object({ userId: z.string(), title: z.string(), key: z.string().optional() }),
      access: { roles: ["User"] },
      handler: async (event, ctx) => {
        await inAppChannel.send(
          event.payload.userId,
          {
            notificationType: "across-probe:notify:probe",
            title: event.payload.title,
            body: "b",
            data: {},
          },
          {
            db: ctx.db,
            registry: ctx.registry,
            sseBroker: undefined,
            tenantId: event.user.tenantId,
            ...(event.payload.key !== undefined && { idempotencyKey: event.payload.key }),
          },
        );
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature({ acrossMemberships: true }),
      probe,
    ],
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    inAppMessagesTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    tenantTable,
    tenantMembershipsTable,
    inAppMessagesTable,
    eventsTable,
  ]);
  await seedTenant(stack.db, { id: FIRST, key: "first", name: "First Admin" });
  await seedTenant(stack.db, { id: SECOND, key: "second", name: "Second Admin" });
  await seedTenant(stack.db, { id: THIRD, key: "third", name: "Third Admin" });
  await seedTenantMembership(stack.db, { userId: anna.id, tenantId: FIRST, roles: ["User"] });
  await seedTenantMembership(stack.db, { userId: anna.id, tenantId: SECOND, roles: ["User"] });
  await seedTenantMembership(stack.db, { userId: bert.id, tenantId: FIRST, roles: ["User"] });
});

function deliverIn(tenantId: typeof FIRST, to: string, title: string, key?: string) {
  const sender = createTestUser({ id: 50, roles: ["User"], tenantId });
  return stack.http.writeOk(
    "across-probe:write:deliver",
    { userId: to, title, ...(key !== undefined && { key }) },
    sender,
  );
}

const inbox = (user: typeof anna) =>
  stack.http.queryOk<Inbox>("channel-in-app:query:inbox", {}, user);
const unread = (user: typeof anna) =>
  stack.http.queryOk<{ count: number }>("channel-in-app:query:unread-count", {}, user);

describe("channel-in-app across memberships", () => {
  test("one list shows the messages of both administrations, each naming its tenant", async () => {
    await deliverIn(FIRST, anna.id, "From first");
    await deliverIn(SECOND, anna.id, "From second");

    const list = await inbox(anna);
    expect(list.total).toBe(2);
    const byTitle = new Map(list.rows.map((row) => [row.title, row]));
    expect(byTitle.get("From first")).toMatchObject({ tenantId: FIRST, tenantName: "First Admin" });
    expect(byTitle.get("From second")).toMatchObject({
      tenantId: SECOND,
      tenantName: "Second Admin",
    });
    expect((await unread(anna)).count).toBe(2);
  });

  test("a message of a tenant the person does not belong to, or of another person, stays out", async () => {
    await deliverIn(THIRD, anna.id, "Third tenant");
    await deliverIn(FIRST, bert.id, "For Bert");
    await deliverIn(FIRST, anna.id, "Mine");

    expect((await inbox(anna)).rows.map((row) => row.title)).toEqual(["Mine"]);
    expect((await inbox(bert)).rows.map((row) => row.title)).toEqual(["For Bert"]);
  });

  test("the read state by key still answers, for the caller's tenant only", async () => {
    await deliverIn(FIRST, anna.id, "From first", "key-first");
    await deliverIn(SECOND, anna.id, "From second", "key-second");
    const operator = createTestUser({ id: 60, roles: ["SystemAdmin"], tenantId: FIRST });
    const result = await stack.http.queryOk<{ rows: { key: string; readAt: unknown }[] }>(
      "channel-in-app:query:read-state-by-keys",
      { keys: ["key-first", "key-second"] },
      operator,
    );
    expect(result.rows).toEqual([{ key: "key-first", readAt: null }]);
  });

  test("mark-read and mark-all-read reach both administrations but not foreign messages", async () => {
    await deliverIn(FIRST, anna.id, "From first");
    await deliverIn(SECOND, anna.id, "From second");
    await deliverIn(FIRST, bert.id, "For Bert");
    await deliverIn(THIRD, anna.id, "Third tenant");

    const second = (await inbox(anna)).rows.find((row) => row.title === "From second");
    await stack.http.writeOk("channel-in-app:write:mark-read", { id: second?.id }, anna);
    expect((await unread(anna)).count).toBe(1);

    const bertRow = (await inbox(bert)).rows[0];
    await expect(
      stack.http.writeOk("channel-in-app:write:mark-read", { id: bertRow?.id }, anna),
    ).rejects.toThrow();

    await stack.http.writeOk("channel-in-app:write:mark-all-read", {}, anna);
    expect((await unread(anna)).count).toBe(0);
    expect((await unread(bert)).count).toBe(1);
  });
});
