import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  buildEntityTable,
  createEventStoreExecutor,
  createSystemDbView,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  defineWriteHandler,
  type JobContext,
  type NotifyFn,
  qn,
  type TenantId,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { FrameworkReasons } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createJobRunner, type JobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectSuccess,
  resetBlindIndexKeyForTests,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as jose from "jose";
import * as z from "zod";
import { createInMemoryTransport, type EmailMessage } from "../../channel-email/types.ts";
import { InAppHandlers, InAppQueries } from "../../channel-in-app/constants.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createChannelPushFeature } from "../../channel-push/feature.ts";
import { createInMemoryPushTransport } from "../../channel-push/types.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import {
  addressOptOutAggregateIdForTests,
  hashUnsubscribeAddress,
  MAX_ADDRESS_OPT_OUT_GENERATIONS_FOR_TESTS,
} from "../address-opt-out.ts";
import {
  DELIVERY_ATTEMPT_AGGREGATE_TYPE,
  DELIVERY_RESUBSCRIBE_PATH,
  DELIVERY_UNSUBSCRIBE_PATH,
  DeliveryErrors,
  DeliveryHandlers,
  DeliveryJobs,
  DeliveryQueries,
} from "../constants.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import { maskRecipientAddress } from "../mask-recipient-address.ts";
import {
  deliveryAttemptsTable,
  notificationAddressOptOutEntity,
  notificationAddressOptOutsTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import { createUnsubscribeRoutes } from "../unsubscribe.ts";
import { signAddressUnsubscribeToken, signUnsubscribeToken } from "../unsubscribe-tokens.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";
import { deletePreferencesOfUser } from "./preference-writes.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

// --- Setup ---

let stack: TestStack;
let db: DbConnection;
let deliveryService: DeliveryService;
const UNSUBSCRIBE_SECRET = "test-stack-unsubscribe-secret-32-chars-min!!";

// Mirrors a confirmation-page form submit / RFC-8058 one-click POST: token in
// a form-urlencoded body, same encoding both senders use.
function postUnsubscribe(token: string) {
  return stack.app.request(DELIVERY_UNSUBSCRIBE_PATH, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `token=${encodeURIComponent(token)}`,
  });
}

// Mirrors the unsubscribe-page's "Undo" button: JSON body, never the query.
function postResubscribe(token: string) {
  return stack.app.request(DELIVERY_RESUBSCRIBE_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
}

// The undo token only exists in the answer of a successful unsubscribe: the
// confirmation page carries it as the hidden field of its "Undo" form.
async function unsubscribeAndReadUndoToken(token: string): Promise<string> {
  const res = await postUnsubscribe(token);
  expect(res.status).toBe(200);
  const html = await res.text();
  const undoToken = /<input type="hidden" name="token" value="([^"]+)">/.exec(html)?.[1];
  if (undoToken === undefined) throw new Error("unsubscribe page carries no undo token");
  return undoToken;
}

// Email test infrastructure
const emailTransport = createInMemoryTransport();
const testEmail = (userId: string | number) => `user-${userId}@test.com`;

// Push test infrastructure
const pushTransport = createInMemoryPushTransport();
const testPushToken = (userId: string | number) => `push-token-${userId}`;
const resolveFailsOnceFor = new Set<string>();
const resolveTestEmail = async (userId: string) => {
  if (resolveFailsOnceFor.delete(userId)) throw new Error("transient resolve failure");
  return testEmail(userId);
};

const admin = TestUsers.admin;
const user1 = createTestUser({ id: 2, roles: ["User"] });
const user2 = createTestUser({ id: 3, roles: ["User"] });

// Delivery service builds the rate-limit key as `{prefix}:{tenantId}:{channel}`
// — tests set / clear the key directly, so they need the real UUID value.
const RATE_KEY_EMAIL = `test:delivery:rate:${admin.tenantId}:email`;

// App feature that uses ctx.notify() in a handler
const appFeature = defineFeature("app", (r) => {
  r.requires({ features: ["delivery"] });

  // Declared with a stored template so the async render job does a real mail render.
  r.notification({
    name: "async-e2e",
    variables: {
      title: templateVariable.text({ required: true }),
      body: templateVariable.text({ required: true }),
      subject: templateVariable.text({ required: true }),
    },
    template: {
      en: {
        body: '<h1><span data-variable="title"></span></h1><p><span data-variable="body"></span></p>',
      },
    },
    meta: { en: { subject: "{{subject}}" } },
  });

  r.writeHandler(
    defineWriteHandler({
      name: "assignOrder",
      schema: z.object({
        orderId: z.number(),
        driverId: z.string(),
      }),
      handler: async (event, ctx) => {
        const notify = ctx.notify as NotifyFn;
        await notify(qn("app", "notify", "order-assigned"), {
          to: event.payload.driverId,
          data: {
            title: "Neuer Auftrag",
            body: `Auftrag #${event.payload.orderId} wurde dir zugewiesen`,
            orderId: event.payload.orderId,
          },
        });

        return { isSuccess: true, data: { assigned: true } };
      },
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    }),
  );

  r.writeHandler(
    defineWriteHandler({
      name: "broadcast",
      schema: z.object({
        message: z.string(),
        userIds: z.array(z.string()),
      }),
      handler: async (event, ctx) => {
        const notify = ctx.notify as NotifyFn;
        await notify(qn("app", "notify", "announcement"), {
          to: event.payload.userIds,
          data: {
            title: "Ankuendigung",
            body: event.payload.message,
          },
        });

        return { isSuccess: true, data: { sent: true } };
      },
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    }),
  );

  // Generic notify handler that lets tests pick any notificationType from
  // the request payload. Used by the wildcard-conflict test below so it can
  // exercise the full HTTP→dispatcher→notify path instead of poking the
  // deliveryService directly.
  r.writeHandler(
    defineWriteHandler({
      name: "sendNotification",
      schema: z.object({
        notificationType: z.string(),
        toUserId: z.string(),
        title: z.string(),
        body: z.string(),
      }),
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      handler: async (event, ctx) => {
        const notify = ctx.notify as NotifyFn;
        await notify(event.payload.notificationType, {
          to: event.payload.toUserId,
          data: { title: event.payload.title, body: event.payload.body },
        });
        return { isSuccess: true, data: { sent: true } };
      },
    }),
  );

  // Tenant broadcast handler
  r.writeHandler(
    defineWriteHandler({
      name: "tenantAlert",
      schema: z.object({
        message: z.string(),
        tenantId: z.string(),
      }),
      handler: async (event, ctx) => {
        const notify = ctx.notify as NotifyFn;
        await notify(qn("app", "notify", "tenant-alert"), {
          to: { tenant: event.payload.tenantId },
          data: {
            title: "Tenant-Warnung",
            body: event.payload.message,
          },
        });

        return { isSuccess: true, data: { sent: true } };
      },
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    }),
  );
});

// Feature with CRUD entity + declarative r.notification()
const ticketEntity = createEntity({
  name: "ticket",
  fields: {
    title: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    assigneeId: createTextField({ personal: false, reason: "pseudonymous_fk" }),
    status: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});
const ticketTable = buildEntityTable(ticketEntity);

function ticketExecutor() {
  return createEventStoreExecutor(ticketTable, ticketEntity, { entityName: "ticket" });
}

const ticketFeature = defineFeature("tickets", (r) => {
  r.requires({ features: ["delivery"] });

  r.entity(ticketEntity);

  // Real CRUD handler with CrudExecutor (not stub)
  const createHandler = r.writeHandler({
    name: "ticket:create",
    schema: z.object({
      title: z.string(),
      assigneeId: z.uuid().optional(),
      status: z.string(),
    }),
    handler: async (event, ctx) => ticketExecutor().create(event.payload, event.user, ctx.db),
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });

  // Declarative: notify assignee when ticket is created with assigneeId
  // Uses handler ref + per-channel templates
  r.notification({
    name: "ticket-assigned",
    trigger: { on: createHandler },
    recipient: (result) => {
      const assigneeId = result.data["assigneeId"] as string | undefined;
      return assigneeId ?? null;
    },
    // The data is validated against the template variables, so it carries
    // exactly those; inApp maps them to its own title/body.
    data: (result) => ({
      header: "Neues Ticket",
      text: `Ticket "${result.data["title"]}" wurde dir zugewiesen`,
      ticketId: String(result.id),
      url: `https://app.test/tickets/${result.id}`,
      footer: "Kumiko Notifications",
    }),
    variables: {
      header: templateVariable.text({ required: true }),
      text: templateVariable.text({ required: true }),
      ticketId: templateVariable.text({ required: true }),
      url: templateVariable.link({ required: true }),
      footer: templateVariable.text({ required: true }),
    },
    template: {
      en: {
        body: '<h1><span data-variable="header"></span></h1><p><span data-variable="text"></span></p><p><a data-button href="{{url}}">Ticket oeffnen</a></p><p><span data-variable="footer"></span></p>',
      },
    },
    meta: { en: { subject: "Ticket #{{ticketId}} zugewiesen" } },
    templates: {
      inApp: (data) => ({
        title: data["header"],
        body: data["text"],
      }),
    },
  });

  // Second notification on same trigger — tests multiple notifications per handler
  r.notification({
    name: "ticketCreatedAdmin",
    trigger: { on: createHandler },
    recipient: () => admin.id, // always notify admin
    data: (result) => ({
      title: "Ticket erstellt",
      body: `Neues Ticket: ${result.data["title"]}`,
      ticketId: result.id,
    }),
  });
});

// A tenantUserIdsQuery handler NOT declared r.systemScope() must get the same
// tenant-filtered ctx.db / no ctx.systemDb a real dispatch would give it —
// captured here so the test can assert on it directly.
let capturedNonSystemQueryCtx: { hasSystemDb: boolean; dbMode: string } | undefined;

const nonSystemUserIdsQueryName = "test-non-system-broadcast:query:non-system-user-ids";

const nonSystemBroadcastFeature = defineFeature("test-non-system-broadcast", (r) => {
  r.queryHandler({
    name: "nonSystemUserIds",
    schema: z.object({ tenantId: z.string() }),
    access: { roles: ["Admin"] },
    handler: async (_query, ctx) => {
      capturedNonSystemQueryCtx = { hasSystemDb: ctx.systemDb !== undefined, dbMode: ctx.db.mode };
      const rows = await selectMany<{ userId: string }>(ctx.db, tenantMembershipsTable, {});
      return rows.map((r2) => r2.userId);
    },
  });
});

// The dispatcher grants a systemScope handler's ctx.systemDb.unsafeRaw ungated —
// the grant comes from this feature's own r.systemScope() declaration, not from
// the delivery service caller. ctx.db stays ungated even here.
let capturedSystemQueryCtx:
  | {
      systemDbUnsafeRawWorked: boolean;
      dbUnsafeRawThrew: boolean;
      dbReadTenantIds: readonly string[];
    }
  | undefined;

const systemUserIdsQueryName = "test-system-broadcast:query:system-user-ids";

const systemBroadcastFeature = defineFeature("test-system-broadcast", (r) => {
  r.systemScope();
  r.queryHandler({
    name: "systemUserIds",
    schema: z.object({ tenantId: z.string() }),
    access: { roles: ["Admin"] },
    handler: async (_query, ctx) => {
      let dbUnsafeRawThrew = false;
      try {
        ctx.db.unsafeRawAllTenants();
      } catch {
        dbUnsafeRawThrew = true;
      }
      const runner = ctx.systemDb?.unsafeRaw(
        "test: systemScope handler grants ctx.systemDb.unsafeRaw",
      );
      const rows = runner
        ? await selectMany<{ userId: string }>(runner, tenantMembershipsTable, {
            tenantId: _query.payload.tenantId,
          })
        : undefined;
      const ctxDbRows = await selectMany<{ tenantId: string }>(ctx.db, tenantMembershipsTable, {});
      capturedSystemQueryCtx = {
        systemDbUnsafeRawWorked: rows !== undefined,
        dbUnsafeRawThrew,
        dbReadTenantIds: [...new Set(ctxDbRows.map((r2) => r2.tenantId))],
      };
      return (rows ?? []).map((r2) => r2.userId);
    },
  });
});

const pushTokenResolveCalls: string[] = [];
const configFeature = createConfigFeature();
const tenantFeature = createTenantFeature();
const templateResolverFeature = createTemplateResolverFeature();
const rendererFoundationFeature = createRendererFoundationFeature();
const deliveryFeature = createDeliveryFeature();
const channelInAppFeature = createChannelInAppFeature();
const rendererMailHtmlFeature = createRendererMailHtmlFeature();
const channelEmailFeature = createPlainFallbackEmailFeature({
  transport: emailTransport,
  resolveEmail: resolveTestEmail,
});
const channelPushFeature = createChannelPushFeature({
  transport: pushTransport,
  resolveToken: async (userId) => {
    pushTokenResolveCalls.push(userId);
    return testPushToken(userId);
  },
});
const features = [
  configFeature,
  tenantFeature,
  templateResolverFeature,
  rendererFoundationFeature,
  deliveryFeature,
  channelInAppFeature,
  rendererMailHtmlFeature,
  channelEmailFeature,
  channelPushFeature,
  appFeature,
  ticketFeature,
  nonSystemBroadcastFeature,
  systemBroadcastFeature,
] as const;

beforeAll(async () => {
  stack = await setupTestStack({
    features,
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        rateLimit: { redis: deps.redis, maxPerHour: 100, keyPrefix: "test:delivery:rate" },
        isChannelKilled: async (tenantId, channelName) => {
          const key = `test:delivery:kill:${tenantId}:${channelName}`;
          return (await deps.redis.get(key)) === "1";
        },
      });
      deliveryService = scopedForTest(ctx.deliveryService);
      return ctx;
    },
    extraRoutes: [...createUnsubscribeRoutes({ secret: UNSUBSCRIBE_SECRET })],
  });
  db = stack.db;

  // deliveryAttemptsTable is auto-pushed by setupTestStack as MSP-projection-table;
  // notificationPreferencesTable is an ES-entity, so it still needs explicit
  // push here (entity-tables are not auto-provisioned — only projection ones).
  await unsafePushTables(db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationAddressOptOutsTable,
    inAppMessagesTable,
    ticketTable,
  });

  await seedNotificationTemplates(db, stack.registry);

  // Create tenant entity table + seed memberships for tenant broadcast tests
  const { unsafeCreateEntityTable } = await import("@cosmicdrift/kumiko-testing/stack");
  await unsafeCreateEntityTable(db, tenantEntity, "tenant");

  // Create tenant + members via real API
  await stack.http.writeOk(
    "tenant:write:create",
    { key: "test", name: "Test Tenant" },
    TestUsers.systemAdmin,
  );
  for (const user of [admin, user1, user2]) {
    expectSuccess(
      await stack.dispatcher.write(
        "tenant:write:add-member",
        { userId: user.id, tenantId: "00000000-0000-4000-8000-000000000001", roles: ["User"] },
        createSystemUser(TestUsers.systemAdmin.tenantId, ["SystemAdmin"]),
      ),
    );
  }
});

afterAll(async () => {
  await stack.cleanup();
});

// Reset transient state between tests (DB state persists intentionally —
// tests filter explicitly. Transports + SSE events get cleared.)
beforeEach(() => {
  stack.events.reset();
  emailTransport.sent.length = 0;
  pushTransport.sent.length = 0;
});

// --- Flow 1: Handler → ctx.notify() → InApp in DB + SSE + DeliveryLog ---

describe("flow 1: handler sends notification via ctx.notify()", () => {
  test("notification creates InApp message + SSE event + DeliveryLog entries", async () => {
    const result = await stack.http.writeOk(
      "app:write:assign-order",
      { orderId: 42, driverId: user1.id },
      admin,
    );
    expect(result).toEqual({ assigned: true });

    // InApp message in DB
    const messages = await selectMany(db, inAppMessagesTable, { userId: user1.id });
    expect(messages).toHaveLength(1);
    expect(messages[0]?.["title"]).toBe("Neuer Auftrag");
    expect(messages[0]?.["body"]).toBe("Auftrag #42 wurde dir zugewiesen");
    expect(messages[0]?.["isRead"]).toBe(false);

    // SSE event fired
    const sseEvents = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(sseEvents).toHaveLength(1);
    expect(sseEvents[0]?.data["userId"]).toBe(user1.id);

    // DeliveryLog entries for all 3 channels
    const logs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:order-assigned",
    });
    expect(logs).toHaveLength(3);
    const channels = logs.map((l) => l["channel"]);
    expect(channels).toContain("inApp");
    expect(channels).toContain("email");
    expect(channels).toContain("push");
    expect(logs.every((l) => l["status"] === "sent")).toBe(true);
  });
});

// --- Flow 2: Inbox lifecycle — query, markRead, unreadCount ---

describe("flow 2: inbox lifecycle", () => {
  test("inbox returns user's messages", async () => {
    const result = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      InAppQueries.inbox,
      {},
      user1,
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.["title"]).toBe("Neuer Auftrag");
    expect(result.rows[0]?.["isRead"]).toBe(false);
  });

  test("unreadCount reflects unread messages", async () => {
    const result = await stack.http.queryOk<{ count: number }>(InAppQueries.unreadCount, {}, user1);
    expect(result.count).toBe(1);
  });

  test("markRead marks single message as read", async () => {
    const inbox = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      InAppQueries.inbox,
      {},
      user1,
    );
    const messageId = inbox.rows[0]?.["id"] as number;

    await stack.http.writeOk(InAppHandlers.markRead, { id: messageId }, user1);

    const updated = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      InAppQueries.inbox,
      {},
      user1,
    );
    expect(updated.rows[0]?.["isRead"]).toBe(true);
    expect(updated.rows[0]?.["readAt"]).toBeDefined();
  });

  test("unreadCount is 0 after marking read", async () => {
    const result = await stack.http.queryOk<{ count: number }>(InAppQueries.unreadCount, {}, user1);
    expect(result.count).toBe(0);
  });

  test("other user sees empty inbox", async () => {
    const result = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      InAppQueries.inbox,
      {},
      user2,
    );
    expect(result.rows).toHaveLength(0);
  });

  test("markRead on other user's message returns not_found", async () => {
    const inbox = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      InAppQueries.inbox,
      {},
      user1,
    );
    const messageId = inbox.rows[0]?.["id"] as number;

    const error = await stack.http.writeErr(InAppHandlers.markRead, { id: messageId }, user2);
    expect(error.code).toBe("not_found");
  });
});

// --- Flow 3: Broadcast + markAllRead ---

describe("flow 3: broadcast to multiple users + markAllRead", () => {
  test("broadcast creates messages and fires SSE events for all recipients", async () => {
    await stack.http.writeOk(
      "app:write:broadcast",
      { message: "Wartung heute Nacht", userIds: [user1.id, user2.id] },
      admin,
    );

    // Both users have messages in DB
    for (const user of [user1, user2]) {
      const messages = await selectMany(db, inAppMessagesTable, {
        userId: user.id,
        notificationType: "app:notify:announcement",
      });
      expect(messages).toHaveLength(1);
    }

    // SSE events fired for both users
    const sseEvents = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(sseEvents).toHaveLength(2);
    const userIds = sseEvents.map((e) => e.data["userId"]);
    expect(userIds).toContain(user1.id);
    expect(userIds).toContain(user2.id);
  });

  test("delivery log has entries for all recipients and channels", async () => {
    const logs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:announcement",
    });

    // 2 users × 3 channels (inApp + email + push) = 6 entries
    expect(logs).toHaveLength(6);
    expect(logs.every((l) => l["status"] === "sent")).toBe(true);
  });

  test("markAllRead marks all unread messages", async () => {
    const beforeCount = await stack.http.queryOk<{ count: number }>(
      InAppQueries.unreadCount,
      {},
      user1,
    );
    expect(beforeCount.count).toBe(1); // only announcement is unread

    const result = await stack.http.writeOk<{ marked: number }>(
      InAppHandlers.markAllRead,
      {},
      user1,
    );
    expect(result.marked).toBe(1);

    const afterCount = await stack.http.queryOk<{ count: number }>(
      InAppQueries.unreadCount,
      {},
      user1,
    );
    expect(afterCount.count).toBe(0);
  });

  test("delivery log query returns all entries (admin only)", async () => {
    const result = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "delivery:query:log",
      { limit: 100 },
      admin,
    );

    // 1 orderAssigned × 3 channels + 2 announcement × 3 channels = 9 total
    expect(result.rows.length).toBe(9);
    expect(result.rows[0]?.["type"]).toBe("app:notify:announcement");
  });
});

// --- Flow 4: Declarative r.notification() — auto fires on CRUD handler ---

describe("flow 4: declarative notification via r.notification()", () => {
  test("CRUD create triggers both notifications with SSE events", async () => {
    await stack.http.writeOk(
      "tickets:write:ticket:create",
      { title: "Server down", assigneeId: user1.id, status: "open" },
      admin,
    );

    // user1 gets ticketAssigned, admin gets ticketCreatedAdmin
    const user1Messages = await selectMany(db, inAppMessagesTable, {
      userId: user1.id,
      notificationType: "tickets:notify:ticket-assigned",
    });
    expect(user1Messages).toHaveLength(1);
    expect(user1Messages[0]?.["title"]).toBe("Neues Ticket");
    expect(user1Messages[0]?.["body"]).toContain("Server down");

    const adminMessages = await selectMany(db, inAppMessagesTable, {
      userId: admin.id,
      notificationType: "tickets:notify:ticket-created-admin",
    });
    expect(adminMessages).toHaveLength(1);
    expect(adminMessages[0]?.["title"]).toBe("Ticket erstellt");

    // SSE events for both recipients
    const sseEvents = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(sseEvents).toHaveLength(2);
    const userIds = sseEvents.map((e) => e.data["userId"]);
    expect(userIds).toContain(user1.id);
    expect(userIds).toContain(admin.id);
  });

  test("delivery log entries for both notifications", async () => {
    const logs = await selectMany(db, deliveryAttemptsTable, {
      channel: "inApp",
      recipientId: user1.id,
      notificationType: "tickets:notify:ticket-assigned",
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.["status"]).toBe("sent");
  });
});

// --- Flow 5: recipient returns null → notification skipped ---

describe("flow 5: notification skipped when recipient is null", () => {
  test("ticket without assigneeId skips ticketAssigned but still sends ticketCreatedAdmin", async () => {
    stack.events.reset();

    await stack.http.writeOk(
      "tickets:write:ticket:create",
      { title: "Docs update", status: "open" },
      admin,
    );

    // No ticketAssigned notification (no assignee)
    const assigneeNotifs = await selectMany(db, inAppMessagesTable, {
      notificationType: "tickets:notify:ticket-assigned",
    });
    // Only the one from flow 4 should exist
    expect(assigneeNotifs).toHaveLength(1);

    // But admin still gets ticketCreatedAdmin
    const adminMessages = await selectMany(db, inAppMessagesTable, {
      notificationType: "tickets:notify:ticket-created-admin",
    });
    expect(adminMessages).toHaveLength(2); // flow 4 + flow 5

    // SSE: only 1 event (admin only, no assignee)
    const notifs = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.data["userId"]).toBe(admin.id);
  });
});

// --- Flow 6: User Preferences — disable channel, notification skipped ---

describe("flow 6: user preferences", () => {
  test("setPreference disables inApp for a notification type", async () => {
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: "app:notify:order-assigned", channel: "inApp", enabled: false },
      user1,
    );

    // Verify preference is stored
    const prefs = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      DeliveryQueries.preferences,
      {},
      user1,
    );
    expect(prefs.rows).toHaveLength(1);
    expect(prefs.rows[0]?.["notificationType"]).toBe("app:notify:order-assigned");
    expect(prefs.rows[0]?.["channel"]).toBe("inApp");
    expect(prefs.rows[0]?.["enabled"]).toBe(false);
  });

  test("notification is skipped when channel is disabled by preference", async () => {
    stack.events.reset();

    // Count messages before
    const before = await selectMany(db, inAppMessagesTable, { userId: user1.id });
    const beforeCount = before.length;

    // Send notification to user1 who has disabled inApp for orderAssigned
    await stack.http.writeOk("app:write:assign-order", { orderId: 99, driverId: user1.id }, admin);

    // No new InApp message for user1
    const after = await selectMany(db, inAppMessagesTable, { userId: user1.id });
    expect(after.length).toBe(beforeCount);

    // No SSE event
    const notifs = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(notifs).toHaveLength(0);

    // DeliveryLog shows skipped with preference_disabled
    const logs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:order-assigned",
      recipientId: user1.id,
      status: "skipped",
      error: "preference_disabled",
    });
    expect(logs.length).toBeGreaterThanOrEqual(1);
  });

  test("critical priority ignores preferences", async () => {
    stack.events.reset();

    // user1 still has inApp disabled for orderAssigned
    // But a critical notification should go through
    await deliveryService.notify(
      "app:notify:order-assigned",
      {
        to: user1.id,
        data: { title: "CRITICAL: Order storniert", body: "Sofort reagieren" },
        priority: "critical",
      },
      admin,
      admin.tenantId,
    );

    // Should have created a message despite disabled preference
    const notifs = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(notifs).toHaveLength(1);
    const stored = await selectMany(db, inAppMessagesTable, { userId: user1.id });
    expect(stored.map((message) => message["title"])).toContain("CRITICAL: Order storniert");
  });

  test("re-enable preference restores delivery", async () => {
    stack.events.reset();

    // Re-enable
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: "app:notify:order-assigned", channel: "inApp", enabled: true },
      user1,
    );

    // Send notification again
    await stack.http.writeOk("app:write:assign-order", { orderId: 100, driverId: user1.id }, admin);

    // Should work again
    const notifs = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.data["userId"]).toBe(user1.id);
  });

  test("exact preference overrides wildcard", async () => {
    stack.events.reset();

    // Disable ALL inApp notifications via wildcard
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: "*", channel: "inApp", enabled: false },
      user1,
    );

    // user1 still has { orderAssigned, inApp, enabled: true } from re-enable test
    // Send notification — exact match (enabled: true) should win over wildcard (enabled: false)
    await stack.http.writeOk("app:write:assign-order", { orderId: 200, driverId: user1.id }, admin);

    const notifs = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.data["userId"]).toBe(user1.id);

    // Clean up wildcard preference
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: "*", channel: "inApp", enabled: true },
      user1,
    );
  });
});

// --- Flow 7: Unsubscribe endpoint ---

describe("flow 7: unsubscribe endpoint", () => {
  test("GET renders a confirmation page and writes nothing", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user2.id,
        tenantId: user2.tenantId,
        notificationType: "app:notify:announcement",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );

    const res = await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${token}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<form");
    expect(html).toContain('method="post"');

    const prefs = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      DeliveryQueries.preferences,
      {},
      user2,
    );
    const pref = prefs.rows.find(
      (r) => r["notificationType"] === "app:notify:announcement" && r["channel"] === "inApp",
    );
    expect(pref).toBeUndefined();
  });

  test("POST with a form-urlencoded body disables the preference", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user2.id,
        tenantId: user2.tenantId,
        notificationType: "app:notify:announcement",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );

    const res = await postUnsubscribe(token);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("unsubscribed");

    const prefs = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      DeliveryQueries.preferences,
      {},
      user2,
    );
    const pref = prefs.rows.find(
      (r) => r["notificationType"] === "app:notify:announcement" && r["channel"] === "inApp",
    );
    expect(pref).toBeDefined();
    expect(pref?.["enabled"]).toBe(false);
  });

  test("RFC 8058 one-click POST (token in query, List-Unsubscribe=One-Click body) disables the preference", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user2.id,
        tenantId: user2.tenantId,
        notificationType: "app:notify:one-click",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );

    const res = await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${token}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });
    expect(res.status).toBe(200);

    const prefs = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      DeliveryQueries.preferences,
      {},
      user2,
    );
    const pref = prefs.rows.find(
      (r) => r["notificationType"] === "app:notify:one-click" && r["channel"] === "inApp",
    );
    expect(pref).toBeDefined();
    expect(pref?.["enabled"]).toBe(false);
  });

  test("user unsubscribe tokens carry no expiry and still unsubscribe weeks later", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user2.id,
        tenantId: user2.tenantId,
        notificationType: "app:notify:one-click-old",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );
    const originalClaims = jose.decodeJwt(token);
    expect(originalClaims.exp).toBeUndefined();

    const issuedWeeksAgo = Math.floor(Date.now() / 1000) - 30 * 24 * 3600;
    const oldToken = await new jose.SignJWT({ ...originalClaims })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(issuedWeeksAgo)
      .sign(new TextEncoder().encode(UNSUBSCRIBE_SECRET));

    const res = await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${oldToken}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });
    expect(res.status).toBe(200);

    const prefs = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      DeliveryQueries.preferences,
      {},
      user2,
    );
    const pref = prefs.rows.find(
      (r) => r["notificationType"] === "app:notify:one-click-old" && r["channel"] === "inApp",
    );
    expect(pref?.["enabled"]).toBe(false);
  });

  test("RFC 8058 one-click POST with an expired token answers JSON 400, not a page", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user2.id,
        tenantId: user2.tenantId,
        notificationType: "app:notify:one-click-expired",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );
    const issuedLongAgo = Math.floor(Date.now() / 1000) - 10 * 365 * 24 * 3600;
    const originalClaims = jose.decodeJwt(token);
    const expiredToken = await new jose.SignJWT({ ...originalClaims })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(issuedLongAgo)
      .setExpirationTime(issuedLongAgo + 3600)
      .sign(new TextEncoder().encode(UNSUBSCRIBE_SECRET));

    const res = await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${expiredToken}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });

    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  test("preference row belongs to the token's userId, not the dispatching system user", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user1.id,
        tenantId: user1.tenantId,
        notificationType: "app:notify:flow7-actor-check",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );

    const res = await postUnsubscribe(token);
    expect(res.status).toBe(200);

    const rows = await selectMany(db, notificationPreferencesTable, {
      userId: user1.id,
      notificationType: "app:notify:flow7-actor-check",
      channel: "inApp",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["enabled"]).toBe(false);
  });

  test("POST with a JSON body disables the preference", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user2.id,
        tenantId: user2.tenantId,
        notificationType: "app:notify:json-body",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );

    const res = await stack.app.request(DELIVERY_UNSUBSCRIBE_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    expect(res.status).toBe(200);

    const rows = await selectMany(db, notificationPreferencesTable, {
      userId: user2.id,
      notificationType: "app:notify:json-body",
      channel: "inApp",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["enabled"]).toBe(false);
  });

  test("POST with a JSON body and an invalid token returns 400", async () => {
    const res = await stack.app.request(DELIVERY_UNSUBSCRIBE_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "invalid-jwt-token" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("unsubscribe_token_invalid");
  });

  test("invalid token answers a browser GET and form POST with the 400 link-invalid page", async () => {
    const getRes = await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=invalid-jwt-token`);
    expect(getRes.status).toBe(400);
    expect(getRes.headers.get("content-type")).toContain("text/html");
    expect(await getRes.text()).toContain("<title>Link no longer valid</title>");

    const postRes = await postUnsubscribe("invalid-jwt-token");
    expect(postRes.status).toBe(400);
    const postHtml = await postRes.text();
    expect(postHtml).toContain("<title>Link no longer valid</title>");
    expect(postHtml).not.toContain("<form");
  });

  test("missing token returns 400 for both GET and POST", async () => {
    const getRes = await stack.app.request(DELIVERY_UNSUBSCRIBE_PATH);
    expect(getRes.status).toBe(400);

    const postRes = await stack.app.request(DELIVERY_UNSUBSCRIBE_PATH, { method: "POST" });
    expect(postRes.status).toBe(400);
  });

  test("normal user cannot dispatch the unsubscribe write handlers directly", async () => {
    const error = await stack.http.writeErr(
      DeliveryHandlers.unsubscribeAddress,
      { addressHash: "x".repeat(32), notificationType: "app:notify:direct-call", channel: "email" },
      user1,
    );
    expect(error.code).toBe("access_denied");

    const rows = await selectMany(db, notificationAddressOptOutsTable, {
      notificationType: "app:notify:direct-call",
      channel: "email",
    });
    expect(rows).toHaveLength(0);

    const userError = await stack.http.writeErr(
      DeliveryHandlers.unsubscribeUser,
      { userId: user2.id, notificationType: "app:notify:direct-call", channel: "email" },
      user1,
    );
    expect(userError.code).toBe("access_denied");

    const preferenceRows = await selectMany(db, notificationPreferencesTable, {
      userId: user2.id,
      notificationType: "app:notify:direct-call",
    });
    expect(preferenceRows).toHaveLength(0);
  });

  test("wrong issuer is rejected with the generic invalid-token code, not a jose error text", async () => {
    const tamperedIssuer = await new jose.SignJWT({
      tenantId: user2.tenantId,
      notificationType: "app:notify:wrong-issuer",
      channel: "inApp",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user2.id)
      .setIssuer("not-kumiko:unsubscribe")
      .setIssuedAt()
      .sign(new TextEncoder().encode(UNSUBSCRIBE_SECRET));

    const res = await postUnsubscribe(tamperedIssuer);
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("<title>Link no longer valid</title>");
    expect(html).not.toContain("signature verification failed");
    expect(html).not.toContain("claim");

    const rows = await selectMany(db, notificationPreferencesTable, {
      userId: user2.id,
      notificationType: "app:notify:wrong-issuer",
      channel: "inApp",
    });
    expect(rows).toHaveLength(0);
  });

  test("a real stack session JWT is rejected at the unsubscribe route", async () => {
    const sessionToken = await stack.jwt.sign(user1);
    const res = await postUnsubscribe(sessionToken);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("<title>Link no longer valid</title>");

    const jsonRes = await stack.app.request(DELIVERY_UNSUBSCRIBE_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: sessionToken }),
    });
    expect(jsonRes.status).toBe(400);
    const body = (await jsonRes.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("unsubscribe_token_invalid");
  });
});

// --- Flow 9: Email Channel + Renderer end-to-end ---

describe("flow 9: email channel with renderer", () => {
  test("declarative notification fires on all channels with rendered email", async () => {
    // Create ticket with assignee — triggers ticketAssigned notification
    await stack.http.writeOk(
      "tickets:write:ticket:create",
      { title: "Login kaputt", assigneeId: user1.id, status: "open" },
      admin,
    );

    // Email sent via transport with rendered HTML
    const emails = emailTransport.sent.filter((e) => e.to === testEmail(user1.id));
    expect(emails).toHaveLength(1);
    const email = emails[0] as EmailMessage;
    expect(email.subject).toMatch(/Ticket #[0-9a-f-]+ zugewiesen/);
    expect(email.html).toContain("Neues Ticket");
    expect(email.html).toContain("Login kaputt");
    expect(email.html).toContain("Ticket oeffnen");
    expect(email.html).toContain("/tickets/");
    expect(email.html).toContain("<!doctype html>");
    expect(email.html).toContain("</html>");

    // InApp also fired — ticketAssigned for user1 + ticketCreatedAdmin for admin
    const sseEvents = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(sseEvents.length).toBeGreaterThanOrEqual(1);
  });

  test("delivery log has entries for both channels", async () => {
    const logs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "tickets:notify:ticket-assigned",
    });

    const channels = logs.map((l) => l["channel"]);
    expect(channels).toContain("inApp");
    expect(channels).toContain("email");
  });
});

// --- Flow 10: Complete end-to-end path ---
// CRUD → postSave → r.notification() with templates → both channels → DB + SSE + Email + Log

describe("flow 10: complete end-to-end", () => {
  test("single CRUD operation triggers InApp + Email with per-channel templates", async () => {
    stack.events.reset();
    emailTransport.sent.length = 0;

    // Create ticket with assignee — fires ticketAssigned notification
    // which has both inApp and email templates defined
    await stack.http.writeOk(
      "tickets:write:ticket:create",
      { title: "Datenbank Backup fehlgeschlagen", assigneeId: user2.id, status: "critical" },
      admin,
    );

    // --- InApp Channel ---

    // InApp message in DB with template-transformed data
    const inAppMessages = await selectMany(db, inAppMessagesTable, {
      userId: user2.id,
      notificationType: "tickets:notify:ticket-assigned",
    });
    // Filter to this specific ticket by checking title
    const thisMessage = inAppMessages.find((m) =>
      (m["body"] as string)?.includes("Datenbank Backup"),
    );
    expect(thisMessage).toBeDefined();
    expect(thisMessage?.["title"]).toBe("Neues Ticket");
    expect(thisMessage?.["body"]).toContain("Datenbank Backup fehlgeschlagen");

    // SSE event fired
    const sseNotifs = stack.events.sse.filter(
      (e) =>
        e.type === "channel-in-app:event:delivered" &&
        e.data["userId"] === user2.id &&
        e.data["notificationType"] === "tickets:notify:ticket-assigned",
    );
    expect(sseNotifs.length).toBeGreaterThanOrEqual(1);

    // --- Email Channel ---

    // Email sent via transport with rendered HTML
    const emails = emailTransport.sent.filter((e) => e.to === testEmail(user2.id));
    const thisEmail = emails.find((e) => e.html.includes("Datenbank Backup"));
    expect(thisEmail).toBeDefined();
    // Subject from email template
    expect(thisEmail?.subject).toMatch(/Ticket #[0-9a-f-]+ zugewiesen/);
    // HTML from the mail renderer (DOCTYPE, body from the stored template)
    expect(thisEmail?.html).toContain("<!doctype html>");
    expect(thisEmail?.html).toContain("Neues Ticket"); // header
    expect(thisEmail?.html).toContain("Datenbank Backup fehlgeschlagen"); // text section
    expect(thisEmail?.html).toContain("Ticket oeffnen"); // button label
    expect(thisEmail?.html).toContain("/tickets/"); // button URL
    expect(thisEmail?.html).toContain("Kumiko Notifications"); // footer

    // --- DeliveryLog ---

    const logs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "tickets:notify:ticket-assigned",
      recipientId: user2.id,
    });
    // Filter to logs from this test (there may be prior entries)
    const inAppLog = logs.find((l) => l["channel"] === "inApp");
    const emailLog = logs.find((l) => l["channel"] === "email");
    expect(inAppLog).toBeDefined();
    expect(inAppLog?.["status"]).toBe("sent");
    expect(emailLog).toBeDefined();
    expect(emailLog?.["status"]).toBe("sent");
    expect(emailLog?.["recipientAddress"]).toBe("u***@test.com");
  });
});

// --- Flow 8: Tenant broadcast ---

describe("flow 8: tenant broadcast via to: { tenant }", () => {
  test("broadcasts to all users with SSE events", async () => {
    await stack.http.writeOk(
      "app:write:tenant-alert",
      { message: "Server-Wartung um 22:00", tenantId: "00000000-0000-4000-8000-000000000001" },
      admin,
    );

    // All 3 tenant users get a message
    const messages = await selectMany(db, inAppMessagesTable, {
      notificationType: "app:notify:tenant-alert",
    });
    const recipientIds = messages.map((m) => m["userId"]);
    expect(recipientIds).toContain(admin.id);
    expect(recipientIds).toContain(user1.id);
    expect(recipientIds).toContain(user2.id);

    // SSE events for all 3 users
    const sseEvents = stack.events.sse.filter(
      (e) =>
        e.type === "channel-in-app:event:delivered" &&
        e.data["notificationType"] === "app:notify:tenant-alert",
    );
    expect(sseEvents).toHaveLength(3);
    const userIds = sseEvents.map((e) => e.data["userId"]);
    expect(userIds).toContain(admin.id);
    expect(userIds).toContain(user1.id);
    expect(userIds).toContain(user2.id);
  });

  test("delivery log has entries for all recipients and channels", async () => {
    const logs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:tenant-alert",
    });

    // 3 users × 3 channels (inApp + email + push) = 9
    expect(logs).toHaveLength(9);
    expect(logs.every((l) => l["status"] === "sent")).toBe(true);
  });
});

// --- Flow 11: Push channel end-to-end ---

describe("flow 11: push channel", () => {
  test("notification sends push via transport", async () => {
    pushTransport.sent.length = 0;

    await stack.http.writeOk("app:write:assign-order", { orderId: 500, driverId: user1.id }, admin);

    const pushes = pushTransport.sent.filter((p) => p.token === testPushToken(user1.id));
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.title).toBe("Neuer Auftrag");
  });
});

// --- Flow 12: Rate limiting ---

describe("flow 12: rate limiting", () => {
  test("notifications are skipped after rate limit is reached", async () => {
    // Set a very low rate limit via Redis key manipulation
    // The rate limit key is "test:delivery:rate:{tenantId}:{channel}"
    // Set it to maxPerHour (100) so the next send is over limit
    await stack.redis.redis.set(RATE_KEY_EMAIL, "100");
    await stack.redis.redis.expire(RATE_KEY_EMAIL, 3600);

    stack.events.reset();
    emailTransport.sent.length = 0;

    await stack.http.writeOk("app:write:assign-order", { orderId: 501, driverId: user1.id }, admin);

    // Email should be skipped (rate limited), but inApp + push should work
    const emailLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:order-assigned",
      recipientId: user1.id,
      channel: "email",
      error: "rate_limited",
    });
    expect(emailLogs.length).toBeGreaterThanOrEqual(1);

    // InApp still works
    const sseNotifs = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(sseNotifs.length).toBeGreaterThanOrEqual(1);

    // Clean up
    await stack.redis.redis.del(RATE_KEY_EMAIL);
  });
});

// --- Flow 12b: Rate-limit atomicity under concurrent dispatch ---

describe("flow 12b: rate-limit under concurrent load", () => {
  test("exactly maxPerHour deliveries allowed, rest rejected (no counter drift)", async () => {
    // Fresh counter
    await stack.redis.redis.del(RATE_KEY_EMAIL);

    // Fire 250 concurrent notify calls against an email channel with max=100/h.
    // The atomic Lua check must allow exactly 100 through and reject 150.
    const CONCURRENT = 250;
    const MAX = 100;

    emailTransport.sent.length = 0;
    stack.events.reset();

    await Promise.all(
      Array.from({ length: CONCURRENT }, (_, i) =>
        deliveryService.notify(
          "app:notify:rate-race",
          {
            route: { email: `race-${i}@test.com` },
            data: { title: "Race", body: "Test" },
          },
          admin,
          admin.tenantId,
        ),
      ),
    );

    // Exactly MAX emails actually sent. The real proof of atomicity: if the
    // old non-atomic INCR+DECR had a race, we'd see either MORE than MAX
    // (two checks both seeing count <= max and slipping through) or LESS
    // than MAX (DECR rolling back counts that were legitimately used).
    const raceEmails = emailTransport.sent.filter((e) => e.to.startsWith("race-"));
    expect(raceEmails.length).toBe(MAX);

    // Redis counter must sit at exactly MAX — never above (would mean two
    // INCRs slipped past the check), never below (would mean a DECR rolled
    // back a legitimate hit).
    const counter = Number(await stack.redis.redis.get(RATE_KEY_EMAIL));
    expect(counter).toBe(MAX);

    await stack.redis.redis.del(RATE_KEY_EMAIL);
  });
});

// --- Flow 12c: Idempotency key ---

describe("flow 12c: idempotency key dedup", () => {
  test("same idempotencyKey fires only once even when called twice", async () => {
    emailTransport.sent.length = 0;
    stack.events.reset();
    await stack.redis.redis.del(RATE_KEY_EMAIL);

    const idemKey = `idem-${Date.now()}`;

    // First call: should deliver
    await deliveryService.notify(
      "app:notify:idem-test",
      {
        to: user2.id,
        data: { title: "Idem", body: "First" },
        idempotencyKey: idemKey,
      },
      admin,
      admin.tenantId,
    );

    // Second call with same key: should be deduped → no new delivery
    await deliveryService.notify(
      "app:notify:idem-test",
      {
        to: user2.id,
        data: { title: "Idem", body: "Second (ignored)" },
        idempotencyKey: idemKey,
      },
      admin,
      admin.tenantId,
    );

    const emails = emailTransport.sent.filter((e) => e.to === testEmail(user2.id));
    expect(emails.length).toBe(1);

    // Dup attempt is recorded in the log for audit
    const dupLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:idem-test",
      error: "duplicate_idempotency_key",
    });
    expect(dupLogs.length).toBe(1);
  });

  test("different idempotencyKey fires separately", async () => {
    emailTransport.sent.length = 0;
    stack.events.reset();
    await stack.redis.redis.del(RATE_KEY_EMAIL);

    const a = `idem-a-${Date.now()}`;
    const b = `idem-b-${Date.now()}`;

    await deliveryService.notify(
      "app:notify:idem-separate",
      { to: user2.id, data: { title: "A", body: "A" }, idempotencyKey: a },
      admin,
      admin.tenantId,
    );
    await deliveryService.notify(
      "app:notify:idem-separate",
      { to: user2.id, data: { title: "B", body: "B" }, idempotencyKey: b },
      admin,
      admin.tenantId,
    );

    const emails = emailTransport.sent.filter((e) => e.to === testEmail(user2.id));
    expect(emails.length).toBe(2);
  });
});

// --- Flow 12d: Channel error paths ---

describe("flow 12d: channel error paths", () => {
  test("transport throws → delivery log status=failed with error message", async () => {
    emailTransport.sent.length = 0;
    stack.events.reset();

    // Arm the transport to fail on the next send
    emailTransport.failNext = { message: "smtp_timeout_simulated" };

    await stack.http.writeOk("app:write:assign-order", { orderId: 700, driverId: user1.id }, admin);

    // Email was attempted but not delivered
    const emails = emailTransport.sent.filter((e) => e.to === testEmail(user1.id));
    expect(emails.length).toBe(0);

    // Log shows the failure as a code, never the transport's message
    const failedLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:order-assigned",
      recipientId: user1.id,
      channel: "email",
      status: "failed",
    });
    expect(failedLogs.length).toBeGreaterThanOrEqual(1);
    expect(failedLogs.at(-1)?.["error"]).toBe("send_failed");

    // Other channels still work — one failure does not poison the rest
    const inAppNotifs = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(inAppNotifs.some((e) => e.data["userId"] === user1.id)).toBe(true);
  });

  test("transport failure on one recipient does not block others", async () => {
    emailTransport.sent.length = 0;
    stack.events.reset();

    // Fail the NEXT send — which corresponds to the first recipient processed
    emailTransport.failNext = { message: "smtp_transient" };

    await stack.http.writeOk(
      "app:write:broadcast",
      { message: "Partial outage test", userIds: [user1.id, user2.id] },
      admin,
    );

    // Exactly one email succeeded; the other was logged as failed
    const broadcastEmails = emailTransport.sent.filter(
      (e) => e.to === testEmail(user1.id) || e.to === testEmail(user2.id),
    );
    expect(broadcastEmails.length).toBe(1);

    const failedLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:announcement",
      channel: "email",
      status: "failed",
      error: "send_failed",
    });
    expect(failedLogs.length).toBe(1);
  });
});

// --- Flow 13: Kill switch ---

describe("flow 13: tenant kill switch", () => {
  test("killed channel is never resolved for a batch notify", async () => {
    await stack.redis.redis.set(`test:delivery:kill:${admin.tenantId}:push`, "1");
    pushTokenResolveCalls.length = 0;
    try {
      await deliveryService.notify(
        "app:notify:order-assigned",
        { to: [user1.id, user2.id], data: { title: "Batch", body: "X" } },
        admin,
        admin.tenantId,
      );
      expect(pushTokenResolveCalls).toEqual([]);
    } finally {
      await stack.redis.redis.del(`test:delivery:kill:${admin.tenantId}:push`);
    }
  });

  test("killed channel is skipped with channel_disabled", async () => {
    // Kill the push channel for tenant 1 (UUID key matches what the service builds)
    await stack.redis.redis.set(`test:delivery:kill:${admin.tenantId}:push`, "1");

    stack.events.reset();
    pushTransport.sent.length = 0;

    await stack.http.writeOk("app:write:assign-order", { orderId: 502, driverId: user1.id }, admin);

    // Push should be skipped
    const pushes = pushTransport.sent.filter((p) => p.token === testPushToken(user1.id));
    expect(pushes).toHaveLength(0);

    // DeliveryLog shows channel_disabled
    const pushLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:order-assigned",
      recipientId: user1.id,
      channel: "push",
      error: "channel_disabled",
    });
    expect(pushLogs.length).toBeGreaterThanOrEqual(1);

    // InApp + Email still work
    const sseNotifs = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(sseNotifs.length).toBeGreaterThanOrEqual(1);

    // Clean up
    await stack.redis.redis.del("test:delivery:kill:1:push");
  });
});

// --- Flow 14: Preference wildcard conflict — deny wins ---

describe("flow 14: wildcard-only preference conflicts resolve deterministically", () => {
  test("conflicting wildcards (type=*, false vs channel=*, true) → disabled wins", async () => {
    // Clean slate for user2 on this type/channel
    await deletePreferencesOfUser(db, user2);

    // Wildcard A: disable inApp globally
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: "*", channel: "inApp", enabled: false },
      user2,
    );
    // Wildcard B: enable this specific type on every channel
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: "app:notify:wildcard-conflict", channel: "*", enabled: true },
      user2,
    );

    stack.events.reset();
    await stack.http.writeOk(
      "app:write:send-notification",
      {
        notificationType: "app:notify:wildcard-conflict",
        toUserId: user2.id,
        title: "Konflikt",
        body: "Test",
      },
      admin,
    );

    // No InApp delivery — "disabled wins" over the enabling wildcard
    const inAppEvents = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(inAppEvents.filter((e) => e.data["userId"] === user2.id)).toHaveLength(0);

    const skipped = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:wildcard-conflict",
      recipientId: user2.id,
      channel: "inApp",
      error: "preference_disabled",
    });
    expect(skipped.length).toBeGreaterThanOrEqual(1);
  });

  test("exact-match preference still punches through both wildcards", async () => {
    // Keep the two conflicting wildcards from the previous test, add an exact override
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      {
        notificationType: "app:notify:wildcard-conflict",
        channel: "inApp",
        enabled: true,
      },
      user2,
    );

    stack.events.reset();
    await stack.http.writeOk(
      "app:write:send-notification",
      {
        notificationType: "app:notify:wildcard-conflict",
        toUserId: user2.id,
        title: "Konflikt",
        body: "Override",
      },
      admin,
    );

    const inAppEvents = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(inAppEvents.filter((e) => e.data["userId"] === user2.id)).toHaveLength(1);

    // Clean up for later tests
    await deletePreferencesOfUser(db, user2);
  });
});

describe("flow 14b: preferences of several recipients are evaluated per user", () => {
  const user3 = createTestUser({ id: 917, roles: ["User"] });
  const NOTIFICATION_TYPE = "app:notify:batched-prefs";

  test("each recipient gets their own verdict; a ('*','*') row matches nothing", async () => {
    for (const user of [user1, user2, user3]) await deletePreferencesOfUser(db, user);

    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: NOTIFICATION_TYPE, channel: "inApp", enabled: false },
      user1,
    );
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: "*", channel: "*", enabled: false },
      user2,
    );
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: "*", channel: "inApp", enabled: false },
      user3,
    );

    await deliveryService.notify(
      NOTIFICATION_TYPE,
      { to: [user1.id, user2.id, user3.id], data: { title: "B", body: "B" } },
      admin,
      admin.tenantId,
    );

    const rows = await selectMany(db, deliveryAttemptsTable, {
      notificationType: NOTIFICATION_TYPE,
      channel: "inApp",
    });
    const outcomeOf = (userId: string) => {
      const row = rows.find((r) => r["recipientId"] === userId);
      return { status: row?.["status"], error: row?.["error"] };
    };
    expect(outcomeOf(user1.id)).toEqual({ status: "skipped", error: "preference_disabled" });
    expect(outcomeOf(user2.id)).toEqual({ status: "sent", error: null });
    expect(outcomeOf(user3.id)).toEqual({ status: "skipped", error: "preference_disabled" });

    for (const user of [user1, user2, user3]) await deletePreferencesOfUser(db, user);
  });
});

// --- Flow 15: Idempotency without Redis throws (no silent no-op) ---

describe("flow 15: idempotency requires Redis", () => {
  test("notify() throws when idempotencyKey is used without a Redis handle", async () => {
    // Build a service with no rateLimit and no idempotencyRedis.
    // sseBroker is left off — the throw happens before channel dispatch.
    const bareService = createDeliveryService({
      db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      tenantUserIdsQuery: TenantQueries.resolveUserIds,
    });

    await expect(
      bareService.notify(
        "app:notify:idem-no-redis",
        {
          to: user2.id,
          data: { title: "X", body: "X" },
          idempotencyKey: "key-without-redis",
        },
        admin,
        admin.tenantId,
      ),
    ).rejects.toThrow(/idempotencyRedis/);
  });
});

// --- Flow 15b: escape-hatch audit attribution for tenant-broadcast resolveUserIdsForTenant ---

describe("flow 15b: escape-hatch audit for tenant broadcast", () => {
  test("recording sink receives an acknowledge-cross-tenant event attributed to tenantUserIdsQuery", async () => {
    const recorded: import("@cosmicdrift/kumiko-framework/engine").EscapeHatchUseEvent[] = [];
    const auditedService = createDeliveryService({
      db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      tenantUserIdsQuery: TenantQueries.resolveUserIds,
      escapeHatchAuditSink: async (event) => {
        recorded.push(event);
      },
    });

    // Distinct tenantId (not used by any earlier test in this file) — the
    // module-level escape-hatch dedup window suppresses a repeat report for
    // an identical (handler, kind, reason, tenantId, actor) tuple within 60s,
    // which would otherwise make this assertion flaky depending on test order.
    const auditTenantId = testTenantId(915501);

    await auditedService.notify(
      "app:notify:tenant-alert",
      { to: { tenant: auditTenantId }, data: { title: "X", body: "X" } },
      admin,
      auditTenantId,
    );

    const event = recorded.find((e) => e.kind === "acknowledge-cross-tenant");
    expect(event?.handler).toBe(TenantQueries.resolveUserIds);
    expect(event?.tenantId).toBe(auditTenantId);
  });

  test("a broadcast to another tenant than the caller's throws and leaves no attempt", async () => {
    const callerTenantId = testTenantId(915502);
    const foreignTenantId = testTenantId(915503);
    const service = createDeliveryService({
      db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      tenantUserIdsQuery: TenantQueries.resolveUserIds,
    });

    await expect(
      service.notify(
        "app:notify:tenant-alert",
        { to: { tenant: foreignTenantId }, data: { title: "X", body: "X" } },
        admin,
        callerTenantId,
      ),
    ).rejects.toMatchObject({ details: { reason: FrameworkReasons.notifyForeignTenantBroadcast } });

    const attempts = await selectMany(db, deliveryAttemptsTable, { tenantId: foreignTenantId });
    expect(attempts).toHaveLength(0);
  });
});

// --- Flow 15c: tenantUserIdsQuery that is NOT r.systemScope() ---

describe("flow 15c: tenantUserIdsQuery handler without r.systemScope()", () => {
  test("gets a tenant-mode db and no systemDb, and the broadcast still resolves recipients", async () => {
    const nonSystemService = createDeliveryService({
      db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      tenantUserIdsQuery: nonSystemUserIdsQueryName,
    });

    // Unique title — flow 8 already broadcasts app:notify:tenant-alert to the same
    // admin/user1/user2, so a plain notificationType filter would pass even if this
    // service delivered nothing new. Filtering by this test's own title isolates it.
    const nonSystemBroadcastTitle = "non-system-broadcast-flow-15c";
    await nonSystemService.notify(
      "app:notify:tenant-alert",
      { to: { tenant: admin.tenantId }, data: { title: nonSystemBroadcastTitle, body: "X" } },
      admin,
      admin.tenantId,
    );

    expect(capturedNonSystemQueryCtx).toEqual({ hasSystemDb: false, dbMode: "tenant" });

    const messages = await selectMany(db, inAppMessagesTable, {
      notificationType: "app:notify:tenant-alert",
      title: nonSystemBroadcastTitle,
    });
    const recipientIds = messages.map((m) => m["userId"]);
    expect(recipientIds).toContain(admin.id);
    expect(recipientIds).toContain(user1.id);
    expect(recipientIds).toContain(user2.id);
  });
});

// --- Flow 15d: tenantUserIdsQuery that IS r.systemScope() ---

describe("flow 15d: tenantUserIdsQuery handler with r.systemScope()", () => {
  test("ctx.systemDb.unsafeRaw works, ctx.db.unsafeRaw is denied, broadcast still resolves recipients", async () => {
    const foreignTenantId = "00000000-0000-4000-8000-0000000d15d0";
    const foreignUser = createTestUser({ id: 915, roles: ["User"] });
    expectSuccess(
      await stack.dispatcher.write(
        "tenant:write:add-member",
        { userId: foreignUser.id, tenantId: foreignTenantId, roles: ["User"] },
        createSystemUser(TestUsers.systemAdmin.tenantId, ["SystemAdmin"]),
      ),
    );
    const systemService = createDeliveryService({
      db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      tenantUserIdsQuery: systemUserIdsQueryName,
    });

    const systemBroadcastTitle = "system-broadcast-flow-15d";
    await systemService.notify(
      "app:notify:tenant-alert",
      { to: { tenant: admin.tenantId }, data: { title: systemBroadcastTitle, body: "X" } },
      admin,
      admin.tenantId,
    );

    expect(capturedSystemQueryCtx).toEqual({
      systemDbUnsafeRawWorked: true,
      dbUnsafeRawThrew: true,
      dbReadTenantIds: [admin.tenantId],
    });

    const messages = await selectMany(db, inAppMessagesTable, {
      notificationType: "app:notify:tenant-alert",
      title: systemBroadcastTitle,
    });
    const recipientIds = messages.map((m) => m["userId"]);
    expect(recipientIds).toContain(admin.id);
    expect(recipientIds).toContain(user1.id);
    expect(recipientIds).toContain(user2.id);
    expect(recipientIds).not.toContain(foreignUser.id);
  });
});

// --- Flow 16: Unsubscribe race — ON CONFLICT makes repeated clicks safe ---

describe("flow 16: repeated unsubscribe clicks are idempotent", () => {
  test("clicking the same unsubscribe link twice concurrently does not error", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user1.id,
        tenantId: user1.tenantId,
        notificationType: "app:notify:concurrent-unsub",
        channel: "email",
      },
      UNSUBSCRIBE_SECRET,
    );

    const results = await Promise.all([
      postUnsubscribe(token),
      postUnsubscribe(token),
      postUnsubscribe(token),
    ]);

    // All three requests complete with 200 — no duplicate-key crashes
    for (const res of results) {
      expect(res.status).toBe(200);
    }

    // Exactly one row exists, marked disabled
    const rows = await selectMany(db, notificationPreferencesTable, {
      userId: user1.id,
      notificationType: "app:notify:concurrent-unsub",
      channel: "email",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["enabled"]).toBe(false);
  });
});

// --- Flow 17: async delivery via the delivery.send job ---

// Dedicated recipient id, untouched by earlier tests, so no stale preference
// or unsubscribe row disables a channel under us. String id — notify() treats a
// non-string `to` as a broadcast target ("tenant" in to).
const asyncRecipient = "7";

function makeStubRunner(options: { failDispatch?: boolean } = {}): {
  runner: JobRunner;
  dispatched: Array<{
    name: string;
    payload: Record<string, unknown>;
    meta?: Record<string, unknown>;
  }>;
} {
  const dispatched: Array<{
    name: string;
    payload: Record<string, unknown>;
    meta?: Record<string, unknown>;
  }> = [];
  const runner = {
    async start() {},
    async stop() {},
    async dispatch(
      name: string,
      payload?: Record<string, unknown>,
      meta?: Record<string, unknown>,
    ) {
      if (options.failDispatch) throw new Error("queue unavailable");
      dispatched.push({ name, payload: payload ?? {}, ...(meta !== undefined && { meta }) });
      return "stub-job-id";
    },
    async handleEvent() {},
  } as unknown as JobRunner;
  return { runner, dispatched };
}

const cipher = createTestEnvelopeCipher();

describe("flow 17: async send pipeline", () => {
  test("with a real job runner, email + push deliver via the delivery.send job", async () => {
    const redisUrl = process.env["REDIS_URL"];
    if (!redisUrl) throw new Error("REDIS_URL required for the async delivery e2e test");
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-delivery-test");
    const jobRunner = createJobRunner({
      registry: stack.registry,
      context: { db, configEncryption: cipher },
      redisUrl,
      consumerLane: "worker",
      queueNamePrefix,
    });
    await jobRunner.start();
    try {
      const asyncService = createDeliveryService({
        db,
        registry: stack.registry,
        channels: collectChannels(stack.registry),
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        jobRunner,
        addressCipher: cipher,
      });

      await asyncService.notify(
        "app:notify:async-e2e",
        {
          to: asyncRecipient,
          data: { title: "Async", body: "delivered via jobs", subject: "Async Subject" },
        },
        admin,
        admin.tenantId,
      );

      // Email: queued → send job (renders, then sends) → sent.
      await waitFor(
        async () => {
          const rows = await selectMany(db, deliveryAttemptsTable, {
            notificationType: "app:notify:async-e2e",
            channel: "email",
          });
          expect(rows.some((r) => r["status"] === "sent")).toBe(true);
        },
        { delays: Array(24).fill(250) },
      );
      const email = emailTransport.sent.find((m) => m.to === testEmail(asyncRecipient));
      expect(email).toBeDefined();
      expect(email?.subject).toBe("Async Subject");
      expect(email?.html).toContain("delivered via jobs");
      expect(email?.html).toContain("<!doctype html>");

      // Push: no render step, the same send job delivers it.
      await waitFor(
        async () => {
          const rows = await selectMany(db, deliveryAttemptsTable, {
            notificationType: "app:notify:async-e2e",
            channel: "push",
          });
          expect(rows.some((r) => r["status"] === "sent")).toBe(true);
        },
        { delays: Array(24).fill(250) },
      );
      expect(
        pushTransport.sent.find((m) => m.token === testPushToken(asyncRecipient)),
      ).toBeDefined();
    } finally {
      await jobRunner.stop();
    }
  });

  test("queued channels dispatch jobs instead of sending inline; inApp stays inline", async () => {
    const { runner, dispatched } = makeStubRunner();
    const asyncService = createDeliveryService({
      db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      tenantUserIdsQuery: TenantQueries.resolveUserIds,
      jobRunner: runner,
      addressCipher: cipher,
    });

    await asyncService.notify(
      "app:notify:queued-dispatch",
      { to: asyncRecipient, data: { title: "Q", body: "Q", subject: "Q" } },
      admin,
      admin.tenantId,
    );

    // email and push both go through the one delivery.send job.
    const sendDispatches = dispatched.filter((d) => d.name === DeliveryJobs.send);
    expect(sendDispatches.map((d) => d.payload["channelName"]).sort()).toEqual(["email", "push"]);
    for (const dispatch of sendDispatches) {
      expect(dispatch.payload["deliveryAttemptId"]).toBeDefined();
    }

    // email is NOT sent inline — it waits for the job.
    expect(emailTransport.sent.find((m) => m.to === testEmail(asyncRecipient))).toBeUndefined();

    // email attempt row exists as "queued"; inApp was delivered inline ("sent").
    const emailRows = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:queued-dispatch",
      channel: "email",
    });
    expect(emailRows.some((r) => r["status"] === "queued")).toBe(true);
    const inAppRows = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:queued-dispatch",
      channel: "inApp",
    });
    expect(inAppRows.some((r) => r["status"] === "sent")).toBe(true);
  });

  test("without a job runner, queued channels fall back to synchronous inline send", async () => {
    const inlineService = createDeliveryService({
      db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      tenantUserIdsQuery: TenantQueries.resolveUserIds,
    });

    await inlineService.notify(
      "app:notify:inline-fallback",
      { to: asyncRecipient, data: { title: "Inline", body: "sent inline", subject: "Inline" } },
      admin,
      admin.tenantId,
    );

    // Sent synchronously during notify() — no job runner, no waiting.
    expect(emailTransport.sent.find((m) => m.to === testEmail(asyncRecipient))).toBeDefined();
    const emailRows = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:inline-fallback",
      channel: "email",
    });
    expect(emailRows.some((r) => r["status"] === "sent")).toBe(true);
  });

  // Mirrors what job-runner.ts's handleJob really builds for a
  // r.systemScope()'d job — a real TenantDb wrapped by
  // createSystemDbView, not a mock, so requireTenantScopedDeps'
  // assertTenantMatch() call exercises the actual production code path.
  // The unsafeRaw grant mirrors the systemScope() grant that job-runner.ts's
  // real ctx.systemDb carries in production.
  function makeSystemDb(tenantId: TenantId) {
    return createSystemDbView(
      createTenantDb({
        db,
        tenantId,
        mode: "system",
        reason: "test reads delivery rows of any tenant",
        grants: {
          unsafeRaw: {
            reason: "test: job context mirrors systemScope() grant",
            grants: ["unsafeRaw"],
          },
        },
      }),
    );
  }

  test("a failing job dispatch closes the queued attempt as failed instead of leaving it queued", async () => {
    const { runner } = makeStubRunner({ failDispatch: true });
    const failingService = createDeliveryService({
      db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      tenantUserIdsQuery: TenantQueries.resolveUserIds,
      jobRunner: runner,
      addressCipher: cipher,
    });

    await failingService.notify(
      "app:notify:dispatch-fails",
      { to: asyncRecipient, data: { title: "D", body: "D", subject: "D" } },
      admin,
      admin.tenantId,
    );

    for (const channel of ["email", "push"]) {
      const rows = await selectMany(db, deliveryAttemptsTable, {
        notificationType: "app:notify:dispatch-fails",
        channel,
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.["status"]).toBe("failed");
      expect(rows[0]?.["error"]).toBe("channel_error");
    }
  });

  // The regression this diff exists to prevent: a payload.tenantId that
  // doesn't match the systemDb's own tenant must be rejected, not silently
  // used to read/write another tenant's stream (what ctx.db without
  // assertTenantMatch would have allowed).
  test("job handlers throw when payload.tenantId doesn't match ctx.systemDb's tenant", async () => {
    const { runner, dispatched } = makeStubRunner();
    const foreignTenantId = testTenantId(999);
    const attemptId = "00000000-0000-4000-8000-0000000000cc";
    // @cast-boundary test-seam — mirrors job-runner.ts's real systemDb shape
    const ctxWithMismatchedSystemDb = {
      db,
      registry: stack.registry,
      services: { jobRunner: runner, extensions: {} },
      systemDb: makeSystemDb(admin.tenantId),
    } as unknown as JobContext;

    await expect(
      deliverySendJob(
        {
          channelName: "email",
          tenantId: foreignTenantId,
          recipientId: String(asyncRecipient),
          notificationType: "app:notify:cross-tenant",
          deliveryAttemptId: attemptId,
          priority: "normal",
          content: {
            address: testEmail(asyncRecipient),
            message: { notificationType: "app:notify:cross-tenant", title: "X" },
          },
        },
        ctxWithMismatchedSystemDb,
      ),
    ).rejects.toThrow(/tenant self-check failed/);

    expect(dispatched).toHaveLength(0);
    const rows = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:cross-tenant",
    });
    expect(rows).toHaveLength(0);
  });

  // Unreachable via real dispatch (job-runner.ts only omits systemDb for jobs
  // whose feature is NOT r.systemScope()'d, and delivery always is) — this
  // exercises requireTenantScopedDeps' own defensive guard directly, the
  // same way the missing-render-step case above exercises resolveChannel's.
  test("job handlers throw when ctx.systemDb is missing on a system-scoped job", async () => {
    const { runner } = makeStubRunner();
    const attemptId = "00000000-0000-4000-8000-0000000000bb";
    const payload = {
      channelName: "email",
      tenantId: admin.tenantId,
      recipientId: String(asyncRecipient),
      notificationType: "app:notify:missing-systemdb",
      deliveryAttemptId: attemptId,
      priority: "normal" as const,
      content: {
        address: testEmail(asyncRecipient),
        message: { notificationType: "app:notify:missing-systemdb", title: "X" },
      },
    };
    // @cast-boundary test-seam — no systemDb, unlike what job-runner.ts actually wires
    const ctxWithoutSystemDb = {
      db,
      registry: stack.registry,
      services: { jobRunner: runner, extensions: {} },
    } as unknown as JobContext;

    await expect(deliverySendJob(payload, ctxWithoutSystemDb)).rejects.toThrow(
      /ctx\.systemDb missing/,
    );
  });
});

// --- Flow 18: priority maps onto the BullMQ job priority ---

describe("flow 18: priority → job priority mapping", () => {
  test("critical/normal/low map to ascending BullMQ priorities on dispatch", async () => {
    const sendWith = async (notificationType: string, priority: "critical" | "normal" | "low") => {
      const { runner, dispatched } = makeStubRunner();
      const asyncService = createDeliveryService({
        db,
        registry: stack.registry,
        channels: collectChannels(stack.registry),
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        jobRunner: runner,
        addressCipher: cipher,
      });
      await asyncService.notify(
        notificationType,
        { to: asyncRecipient, data: { title: "P", body: "P" }, priority },
        admin,
        admin.tenantId,
      );
      // email → delivery.send carries the priority meta.
      const send = dispatched.find(
        (d) => d.name === DeliveryJobs.send && d.payload["channelName"] === "email",
      );
      return send?.meta?.["priority"];
    };

    const critical = await sendWith("app:notify:prio-critical", "critical");
    const normal = await sendWith("app:notify:prio-normal", "normal");
    const low = await sendWith("app:notify:prio-low", "low");

    expect(critical).toBe(1);
    expect(normal).toBe(2);
    expect(low).toBe(3);
    // Lower number = higher priority: critical jumps ahead of normal ahead of low.
    expect(critical as number).toBeLessThan(normal as number);
    expect(normal as number).toBeLessThan(low as number);
  });
});

// --- Flow 19: address unsubscribe — recipient with no user account ---

describe("flow 19: address unsubscribe (route-based sends, no user account)", () => {
  const ADDRESS_BIDX_KEY = Buffer.alloc(32, 3).toString("base64");
  const FOREIGN_JWT_SECRET = "not-the-real-stack-secret-32-characters!";

  beforeAll(() => {
    configureBlindIndexKey(ADDRESS_BIDX_KEY);
  });

  afterAll(() => {
    resetBlindIndexKeyForTests();
  });

  test("unsubscribe link opts the address out; same type/channel is skipped afterwards", async () => {
    const address = "flow19-recipient@test.com";

    await deliveryService.notify(
      "app:notify:address-unsub-19a",
      { route: { email: address }, data: { title: "X", body: "X" } },
      admin,
      admin.tenantId,
    );
    const sentBefore = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:address-unsub-19a",
      recipientAddress: maskRecipientAddress(address),
    });
    expect(sentBefore.every((l) => l["status"] === "sent")).toBe(true);
    expect(sentBefore.length).toBeGreaterThan(0);

    // Sign with a mixed-case, padded variant of the same address — proves
    // normalization (trim + lowercase) happens before hashing, not just
    // exact string matches.
    const token = await signAddressUnsubscribeToken(
      {
        tenantId: admin.tenantId,
        address: `  ${address.toUpperCase()}  `,
        notificationType: "app:notify:address-unsub-19a",
        channel: "email",
      },
      UNSUBSCRIBE_SECRET,
    );
    const res = await postUnsubscribe(token);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("unsubscribed");

    // Clicking twice must stay a no-op (one row, no crash).
    const res2 = await postUnsubscribe(token);
    expect(res2.status).toBe(200);
    const optOutRows = await selectMany(db, notificationAddressOptOutsTable, {
      notificationType: "app:notify:address-unsub-19a",
      channel: "email",
    });
    expect(optOutRows).toHaveLength(1);

    await deliveryService.notify(
      "app:notify:address-unsub-19a",
      { route: { email: address }, data: { title: "Second", body: "Second" } },
      admin,
      admin.tenantId,
    );
    const skipped = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:address-unsub-19a",
      status: "skipped",
      error: "unsubscribed",
    });
    expect(skipped.length).toBeGreaterThanOrEqual(1);
    expect(skipped.every((l) => l["recipientAddress"] === null)).toBe(true);

    // A different notificationType for the same address is unaffected.
    await deliveryService.notify(
      "app:notify:address-unsub-19b",
      { route: { email: address }, data: { title: "Other type", body: "X" } },
      admin,
      admin.tenantId,
    );
    const otherTypeLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:address-unsub-19b",
      recipientAddress: maskRecipientAddress(address),
    });
    expect(otherTypeLogs.some((l) => l["status"] === "sent")).toBe(true);

    // Critical priority is never suppressed, same rule as user preferences.
    await deliveryService.notify(
      "app:notify:address-unsub-19a",
      {
        route: { email: address },
        data: { title: "Critical", body: "X" },
        priority: "critical",
      },
      admin,
      admin.tenantId,
    );
    const criticalLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:address-unsub-19a",
      recipientAddress: maskRecipientAddress(address),
      priority: "critical",
    });
    expect(criticalLogs.some((l) => l["status"] === "sent")).toBe(true);
  });

  test("tampered token (wrong secret) is rejected and creates no opt-out row", async () => {
    const address = "flow19-tampered@test.com";
    const forgedToken = await signAddressUnsubscribeToken(
      {
        tenantId: admin.tenantId,
        address,
        notificationType: "app:notify:address-unsub-19c",
        channel: "email",
      },
      FOREIGN_JWT_SECRET,
    );

    const res = await postUnsubscribe(forgedToken);
    expect(res.status).toBe(400);

    const rows = await selectMany(db, notificationAddressOptOutsTable, {
      notificationType: "app:notify:address-unsub-19c",
      channel: "email",
    });
    expect(rows).toHaveLength(0);
  });

  test("signed token payload carries the address hash, never the plaintext address", async () => {
    const address = "flow19-no-plaintext@test.com";
    const token = await signAddressUnsubscribeToken(
      {
        tenantId: admin.tenantId,
        address,
        notificationType: "app:notify:address-unsub-19d",
        channel: "email",
      },
      UNSUBSCRIBE_SECRET,
    );

    const payload = jose.decodeJwt(token);
    expect(payload["kind"]).toBe("address");
    expect(typeof payload["addressHash"]).toBe("string");
    expect(payload["addressHash"]).not.toBe(address);
    expect(JSON.stringify(payload)).not.toContain(address);
  });

  test("opt-out is tenant-scoped: the same address in another tenant is unaffected", async () => {
    const address = "flow19-cross-tenant@test.com";
    const otherTenantId = testTenantId(915777);

    const token = await signAddressUnsubscribeToken(
      {
        tenantId: admin.tenantId,
        address,
        notificationType: "app:notify:address-unsub-19e",
        channel: "email",
      },
      UNSUBSCRIBE_SECRET,
    );
    const res = await postUnsubscribe(token);
    expect(res.status).toBe(200);

    await deliveryService.notify(
      "app:notify:address-unsub-19e",
      { route: { email: address }, data: { title: "X", body: "X" } },
      admin,
      otherTenantId,
    );
    const otherTenantLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType: "app:notify:address-unsub-19e",
      recipientAddress: maskRecipientAddress(address),
      tenantId: otherTenantId,
    });
    expect(otherTenantLogs.some((l) => l["status"] === "sent")).toBe(true);
  });

  test("signAddressUnsubscribeToken throws when no blind-index key is configured", async () => {
    resetBlindIndexKeyForTests();
    try {
      await expect(
        signAddressUnsubscribeToken(
          {
            tenantId: admin.tenantId,
            address: "no-key-configured@test.com",
            notificationType: "app:notify:address-unsub-19f",
            channel: "email",
          },
          UNSUBSCRIBE_SECRET,
        ),
      ).rejects.toThrow(/blind-index key/);
    } finally {
      configureBlindIndexKey(ADDRESS_BIDX_KEY);
    }
  });

  test("a multi-recipient notify suppresses only the recipient with an address opt-out", async () => {
    await stack.redis.redis.del(RATE_KEY_EMAIL);
    const notificationType = "app:notify:account-unsub-batch";
    const token = await signAddressUnsubscribeToken(
      {
        tenantId: user1.tenantId,
        address: testEmail(user1.id),
        notificationType,
        channel: "email",
      },
      UNSUBSCRIBE_SECRET,
    );
    expect((await postUnsubscribe(token)).status).toBe(200);
    emailTransport.sent.length = 0;

    await deliveryService.notify(
      notificationType,
      { to: [user1.id, user2.id], data: { title: "Batch", body: "X" } },
      admin,
      user1.tenantId,
    );

    expect(emailTransport.sent.some((e) => e.to === testEmail(user1.id))).toBe(false);
    expect(emailTransport.sent.some((e) => e.to === testEmail(user2.id))).toBe(true);
  });

  test("an address whose first resolve failed is still checked against opt-outs on the retry resolve", async () => {
    await stack.redis.redis.del(RATE_KEY_EMAIL);
    const notificationType = "app:notify:account-unsub-resolve-retry";
    const address = testEmail(user1.id);
    const token = await signAddressUnsubscribeToken(
      { tenantId: user1.tenantId, address, notificationType, channel: "email" },
      UNSUBSCRIBE_SECRET,
    );
    expect((await postUnsubscribe(token)).status).toBe(200);
    emailTransport.sent.length = 0;
    resolveFailsOnceFor.add(String(user1.id));

    await deliveryService.notify(
      notificationType,
      { to: [user1.id], data: { title: "Retry", body: "X" } },
      admin,
      user1.tenantId,
    );

    expect(emailTransport.sent.some((e) => e.to === address)).toBe(false);
    const emailLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType,
      recipientId: user1.id,
      channel: "email",
    });
    expect(emailLogs.some((l) => l["status"] === "skipped" && l["error"] === "unsubscribed")).toBe(
      true,
    );
  });

  // Account sends honor address opt-outs, same rule as deliverDirect.
  test("account send is suppressed when the resolved address has an opt-out row", async () => {
    await stack.redis.redis.del(RATE_KEY_EMAIL);
    const notificationType = "app:notify:account-unsub-20";
    const address = testEmail(user1.id);

    const token = await signAddressUnsubscribeToken(
      { tenantId: user1.tenantId, address, notificationType, channel: "email" },
      UNSUBSCRIBE_SECRET,
    );
    const res = await postUnsubscribe(token);
    expect(res.status).toBe(200);

    emailTransport.sent.length = 0;
    stack.events.reset();

    await stack.http.writeOk(
      "app:write:send-notification",
      { notificationType, toUserId: user1.id, title: "Konto-Unsub", body: "X" },
      admin,
    );

    expect(emailTransport.sent.some((e) => e.to === address)).toBe(false);
    const emailLogs = await selectMany(db, deliveryAttemptsTable, {
      notificationType,
      recipientId: user1.id,
      channel: "email",
    });
    expect(emailLogs.some((l) => l["status"] === "skipped" && l["error"] === "unsubscribed")).toBe(
      true,
    );
    expect(emailLogs.every((l) => l["recipientAddress"] !== address)).toBe(true);

    // inApp is unaffected — the opt-out is per-channel.
    const inAppNotifs = stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
    expect(inAppNotifs.some((e) => e.data["userId"] === user1.id)).toBe(true);

    // Critical priority still gets delivered, same rule as the direct-route path.
    emailTransport.sent.length = 0;
    await deliveryService.notify(
      notificationType,
      { to: user1.id, data: { title: "Critical", body: "X" }, priority: "critical" },
      admin,
      admin.tenantId,
    );
    expect(emailTransport.sent.some((e) => e.to === address)).toBe(true);
  });

  // Address-path counterpart to flow 16 — same deterministic-aggregate-id
  // race, but through upsertAddressOptOut's create-or-noop instead of
  // upsertPreference's create-or-update.
  test("clicking the same address unsubscribe link three times concurrently does not error", async () => {
    const address = "flow19-concurrent@test.com";
    const notificationType = "app:notify:address-unsub-concurrent";

    const token = await signAddressUnsubscribeToken(
      { tenantId: admin.tenantId, address, notificationType, channel: "email" },
      UNSUBSCRIBE_SECRET,
    );

    const results = await Promise.all([
      postUnsubscribe(token),
      postUnsubscribe(token),
      postUnsubscribe(token),
    ]);

    for (const res of results) {
      expect(res.status).toBe(200);
    }

    const rows = await selectMany(db, notificationAddressOptOutsTable, {
      tenantId: admin.tenantId,
      notificationType,
      channel: "email",
    });
    expect(rows).toHaveLength(1);
  });
});

// --- Flow 20: resubscribe endpoint (undo direction of unsubscribe) ---

describe("flow 20: resubscribe endpoint", () => {
  const ADDRESS_BIDX_KEY = Buffer.alloc(32, 3).toString("base64");

  beforeAll(() => {
    configureBlindIndexKey(ADDRESS_BIDX_KEY);
  });

  afterAll(() => {
    resetBlindIndexKeyForTests();
  });

  test("address token: unsubscribe → resubscribe → unsubscribe again → resubscribe (id generations)", async () => {
    const address = "flow20-address@test.com";
    const notificationType = "app:notify:address-resub-20a";

    const token = await signAddressUnsubscribeToken(
      { tenantId: admin.tenantId, address, notificationType, channel: "email" },
      UNSUBSCRIBE_SECRET,
    );

    const undoToken = await unsubscribeAndReadUndoToken(token);
    expect(
      await selectMany(db, notificationAddressOptOutsTable, {
        tenantId: admin.tenantId,
        notificationType,
        channel: "email",
      }),
    ).toHaveLength(1);

    const resubRes = await postResubscribe(undoToken);
    expect(resubRes.status).toBe(200);
    const resubBody = (await resubRes.json()) as { isSuccess?: boolean };
    expect(resubBody.isSuccess).toBe(true);
    expect(
      await selectMany(db, notificationAddressOptOutsTable, {
        tenantId: admin.tenantId,
        notificationType,
        channel: "email",
      }),
    ).toHaveLength(0);

    // Opting out again must land on a fresh generation — the first
    // generation's stream was hard-deleted by the resubscribe above.
    const undoToken2 = await unsubscribeAndReadUndoToken(token);
    expect(
      await selectMany(db, notificationAddressOptOutsTable, {
        tenantId: admin.tenantId,
        notificationType,
        channel: "email",
      }),
    ).toHaveLength(1);

    const resubRes2 = await postResubscribe(undoToken2);
    expect(resubRes2.status).toBe(200);
    expect(
      await selectMany(db, notificationAddressOptOutsTable, {
        tenantId: admin.tenantId,
        notificationType,
        channel: "email",
      }),
    ).toHaveLength(0);
  });

  test("address token: resubscribe at the last generation is refused with 409, opt-out survives, unsubscribe still works", async () => {
    const address = "flow20-generation-cap@test.com";
    const notificationType = "app:notify:address-resub-20-cap";
    const channel = "email";
    const addressHash = hashUnsubscribeAddress(address);
    if (!addressHash) throw new Error("blind-index key not configured for this test");

    // Seed directly at the last generation instead of looping resubscribe
    // 99 times — same executor.create seed pattern production code itself
    // uses (see ticketExecutor() above), not a raw table write.
    const lastGenerationId = addressOptOutAggregateIdForTests(
      admin.tenantId,
      addressHash,
      notificationType,
      channel,
      MAX_ADDRESS_OPT_OUT_GENERATIONS_FOR_TESTS - 1,
    );
    const optOutExecutor = createEventStoreExecutor(
      notificationAddressOptOutsTable,
      notificationAddressOptOutEntity,
      { entityName: "notification-address-opt-out" },
    );
    const tenantDb = createTenantDb({ db, tenantId: admin.tenantId });
    const seeded = await optOutExecutor.create(
      { id: lastGenerationId, addressHash, notificationType, channel },
      admin,
      tenantDb,
    );
    expect(seeded.isSuccess).toBe(true);

    const token = await signAddressUnsubscribeToken(
      { tenantId: admin.tenantId, address, notificationType, channel },
      UNSUBSCRIBE_SECRET,
    );

    // The seeded last-generation row makes the unsubscribe itself a no-op write, but it still
    // answers with an undo token.
    const undoToken = await unsubscribeAndReadUndoToken(token);
    const resubRes = await postResubscribe(undoToken);
    expect(resubRes.status).toBe(409);
    const resubBody = (await resubRes.json()) as { error?: { code?: string } };
    expect(resubBody.error?.code).toBe(DeliveryErrors.resubscribeLimitReached);

    expect(
      await selectMany(db, notificationAddressOptOutsTable, {
        tenantId: admin.tenantId,
        notificationType,
        channel,
      }),
    ).toHaveLength(1);

    const unsubRes = await postUnsubscribe(token);
    expect(unsubRes.status).toBe(200);
    expect(
      await selectMany(db, notificationAddressOptOutsTable, {
        tenantId: admin.tenantId,
        notificationType,
        channel,
      }),
    ).toHaveLength(1);
  });

  test("address token: resubscribe without a prior opt-out is a no-op 200", async () => {
    const address = "flow20-no-prior-optout@test.com";
    const notificationType = "app:notify:address-resub-20b";

    const token = await signAddressUnsubscribeToken(
      { tenantId: admin.tenantId, address, notificationType, channel: "email" },
      UNSUBSCRIBE_SECRET,
    );

    const undoToken = await unsubscribeAndReadUndoToken(token);
    expect((await postResubscribe(undoToken)).status).toBe(200);

    // The opt-out is already gone; the still-valid undo token must not fail.
    const res = await postResubscribe(undoToken);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isSuccess?: boolean };
    expect(body.isSuccess).toBe(true);
  });

  test("user token: resubscribe re-enables the preference", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user2.id,
        tenantId: user2.tenantId,
        notificationType: "app:notify:user-resub-20c",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );

    const undoToken = await unsubscribeAndReadUndoToken(token);
    const disabled = await selectMany(db, notificationPreferencesTable, {
      userId: user2.id,
      notificationType: "app:notify:user-resub-20c",
      channel: "inApp",
    });
    expect(disabled[0]?.["enabled"]).toBe(false);

    const res = await postResubscribe(undoToken);
    expect(res.status).toBe(200);
    const enabled = await selectMany(db, notificationPreferencesTable, {
      userId: user2.id,
      notificationType: "app:notify:user-resub-20c",
      channel: "inApp",
    });
    expect(enabled[0]?.["enabled"]).toBe(true);
  });

  test("invalid token returns 400 unsubscribe_token_invalid", async () => {
    const res = await postResubscribe("invalid-jwt-token");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("unsubscribe_token_invalid");
  });

  test("token only in the query string is rejected (no query fallback, unlike unsubscribe)", async () => {
    const token = await signUnsubscribeToken(
      {
        userId: user2.id,
        tenantId: user2.tenantId,
        notificationType: "app:notify:user-resub-20d",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );
    const undoToken = await unsubscribeAndReadUndoToken(token);

    const res = await stack.app.request(`${DELIVERY_RESUBSCRIBE_PATH}?token=${undoToken}`, {
      method: "POST",
    });
    expect(res.status).toBe(400);
  });

  test("the unsubscribe token cannot undo an opt-out: resubscribe answers 400 and keeps the row", async () => {
    const address = "flow20-purpose-unsub-token@test.com";
    const notificationType = "app:notify:address-resub-20-purpose";
    const token = await signAddressUnsubscribeToken(
      { tenantId: admin.tenantId, address, notificationType, channel: "email" },
      UNSUBSCRIBE_SECRET,
    );
    await unsubscribeAndReadUndoToken(token);

    const res = await postResubscribe(token);

    expect(res.status).toBe(400);
    expect(
      await selectMany(db, notificationAddressOptOutsTable, {
        tenantId: admin.tenantId,
        notificationType,
        channel: "email",
      }),
    ).toHaveLength(1);
  });

  test("the undo token cannot unsubscribe: both the one-click POST and the confirmation page answer 400", async () => {
    const userToken = await signUnsubscribeToken(
      {
        userId: user2.id,
        tenantId: user2.tenantId,
        notificationType: "app:notify:user-resub-20-purpose",
        channel: "inApp",
      },
      UNSUBSCRIBE_SECRET,
    );
    const undoToken = await unsubscribeAndReadUndoToken(userToken);
    await postResubscribe(undoToken);

    expect((await postUnsubscribe(undoToken)).status).toBe(400);
    const confirmPage = await stack.app.request(
      `${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(undoToken)}`,
    );
    expect(confirmPage.status).toBe(400);
    const prefs = await selectMany(db, notificationPreferencesTable, {
      userId: user2.id,
      notificationType: "app:notify:user-resub-20-purpose",
      channel: "inApp",
    });
    expect(prefs[0]?.["enabled"]).toBe(true);
  });

  test("an expired undo token is rejected with 400", async () => {
    const address = "flow20-expired-undo@test.com";
    const notificationType = "app:notify:address-resub-20-expired";
    const unsubscribeToken = await signAddressUnsubscribeToken(
      { tenantId: admin.tenantId, address, notificationType, channel: "email" },
      UNSUBSCRIBE_SECRET,
    );
    const undoToken = await unsubscribeAndReadUndoToken(unsubscribeToken);
    const claims = jose.decodeJwt(undoToken);
    const issuedTwoHoursAgo = Math.floor(Date.now() / 1000) - 7200;
    const expiredUndoToken = await new jose.SignJWT({ ...claims })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(issuedTwoHoursAgo)
      .setExpirationTime(issuedTwoHoursAgo + 3600)
      .sign(new TextEncoder().encode(UNSUBSCRIBE_SECRET));

    const res = await postResubscribe(expiredUndoToken);

    expect(res.status).toBe(400);
    expect(
      await selectMany(db, notificationAddressOptOutsTable, {
        tenantId: admin.tenantId,
        notificationType,
        channel: "email",
      }),
    ).toHaveLength(1);
  });

  test("normal user cannot dispatch the resubscribe write handlers directly", async () => {
    const addressError = await stack.http.writeErr(
      DeliveryHandlers.resubscribeAddress,
      {
        addressHash: "x".repeat(32),
        notificationType: "app:notify:direct-resub",
        channel: "email",
      },
      user1,
    );
    expect(addressError.code).toBe("access_denied");

    const userError = await stack.http.writeErr(
      DeliveryHandlers.resubscribeUser,
      { userId: user2.id, notificationType: "app:notify:direct-resub", channel: "email" },
      user1,
    );
    expect(userError.code).toBe("access_denied");
  });
});

// Last on purpose: it sends one more notification, and the flows above count theirs.
describe("delivery log live signal", () => {
  test("the delivery log query listens to the attempt stream and a notify signals it", async () => {
    expect(stack.registry.getQueryHandler(DeliveryQueries.log)?.liveSources).toEqual([
      DELIVERY_ATTEMPT_AGGREGATE_TYPE,
    ]);

    await stack.eventDispatcher?.runOnce();
    const before = stack.events.sse.length;
    await stack.http.writeOk("app:write:assign-order", { orderId: 43, driverId: user1.id }, admin);
    await stack.eventDispatcher?.runOnce();

    const signals = stack.events.sse
      .slice(before)
      .filter((e) => e.data["aggregateType"] === DELIVERY_ATTEMPT_AGGREGATE_TYPE);
    expect(signals.length).toBeGreaterThan(0);
  });
});
