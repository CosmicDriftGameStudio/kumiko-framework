import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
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
  setupTestStackForSuite,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import * as jose from "jose";
import * as z from "zod";
import { createInMemoryTransport, type EmailMessage } from "../../channel-email/types.ts";
import { InAppHandlers, InAppQueries } from "../../channel-in-app/constants.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createChannelPushFeature } from "../../channel-push/feature.ts";
import { createInMemoryPushTransport } from "../../channel-push/types.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import {
  addressOptOutAggregateIdForTests,
  hashUnsubscribeAddress,
  MAX_ADDRESS_OPT_OUT_GENERATIONS_FOR_TESTS,
} from "../address-opt-out.ts";
import {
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
let deliveryService: DeliveryService;
const UNSUBSCRIBE_SECRET = "test-stack-unsubscribe-secret-32-chars-min!!";

type Where = Parameters<typeof selectMany>[2];
type Row = Record<string, unknown>;
type Channel = "inApp" | "email";

function postForm(body: string, query = "") {
  return stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}${query}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

// Mirrors a confirmation-page form submit: token in a form-urlencoded body.
const postUnsubscribe = (token: string) => postForm(`token=${encodeURIComponent(token)}`);
// RFC 8058 one-click POST: token in the query, a fixed body.
const postOneClick = (token: string) => postForm("List-Unsubscribe=One-Click", `?token=${token}`);

function postJson(path: string, body: Row) {
  return stack.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Mirrors the unsubscribe-page's "Undo" button: JSON body, never the query.
const postResubscribe = (token: string) => postJson(DELIVERY_RESUBSCRIBE_PATH, { token });

const errorCode = async (res: Response) =>
  ((await res.json()) as { error?: { code?: string } }).error?.code;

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

const secondsAgo = (seconds: number) => Math.floor(Date.now() / 1000) - seconds;

function resign(token: string, issuedAt: number, expiresAt?: number) {
  const jwt = new jose.SignJWT({ ...jose.decodeJwt(token) })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(issuedAt);
  if (expiresAt !== undefined) jwt.setExpirationTime(expiresAt);
  return jwt.sign(new TextEncoder().encode(UNSUBSCRIBE_SECRET));
}

// Email test infrastructure
const emailTransport = createInMemoryTransport();
const testEmail = (userId: string | number) => `user-${userId}@test.com`;
const emailsTo = (userId: string) => emailTransport.sent.filter((e) => e.to === testEmail(userId));

// Push test infrastructure
const pushTransport = createInMemoryPushTransport();
const testPushToken = (userId: string | number) => `push-token-${userId}`;
const pushesTo = (userId: string) =>
  pushTransport.sent.filter((p) => p.token === testPushToken(userId));
const resolveFailsOnceFor = new Set<string>();
const resolveTestEmail = async (userId: string) => {
  if (resolveFailsOnceFor.delete(userId)) throw new Error("transient resolve failure");
  return testEmail(userId);
};

const admin = TestUsers.admin;
const user1 = createTestUser({ id: 2, roles: ["User"] });
const user2 = createTestUser({ id: 3, roles: ["User"] });
type User = typeof user1;

// Delivery service builds the rate-limit key as `{prefix}:{tenantId}:{channel}`
// — tests set / clear the key directly, so they need the real UUID value.
const RATE_KEY_EMAIL = `test:delivery:rate:${admin.tenantId}:email`;

const attempts = (where: Where) => selectMany(stack.db, deliveryAttemptsTable, where);
const inAppRows = (where: Where) => selectMany(stack.db, inAppMessagesTable, where);
const preferenceRows = (where: Where) => selectMany(stack.db, notificationPreferencesTable, where);
const optOuts = (where: Where) => selectMany(stack.db, notificationAddressOptOutsTable, where);
const emailOptOuts = (notificationType: string) =>
  optOuts({ tenantId: admin.tenantId, notificationType, channel: "email" });

const delivered = () => stack.events.sse.filter((e) => e.type === "channel-in-app:event:delivered");
const deliveredTo = () => delivered().map((e) => e.data["userId"]);
const recipientsOf = async (where: Where) => (await inAppRows(where)).map((m) => m["userId"]);

function expectTenantUsers(recipientIds: unknown[]) {
  expect(recipientIds).toContain(admin.id);
  expect(recipientIds).toContain(user1.id);
  expect(recipientIds).toContain(user2.id);
}

const hasUnsubscribedSkip = (rows: readonly Row[]) =>
  rows.some((l) => l["status"] === "skipped" && l["error"] === "unsubscribed");

const userToken = (user: User, notificationType: string, channel: Channel = "inApp") =>
  signUnsubscribeToken(
    { userId: user.id, tenantId: user.tenantId, notificationType, channel },
    UNSUBSCRIBE_SECRET,
  );

const addressToken = (
  address: string,
  notificationType: string,
  tenantId: TenantId = admin.tenantId,
) =>
  signAddressUnsubscribeToken(
    { tenantId, address, notificationType, channel: "email" },
    UNSUBSCRIBE_SECRET,
  );

async function inAppPreference(user: User, notificationType: string) {
  const prefs = await stack.http.queryOk<{ rows: Row[] }>(DeliveryQueries.preferences, {}, user);
  return prefs.rows.find(
    (r) => r["notificationType"] === notificationType && r["channel"] === "inApp",
  );
}

const setPreference = (
  user: User,
  notificationType: string,
  channel: Channel | "*",
  enabled: boolean,
) =>
  stack.http.writeOk(DeliveryHandlers.setPreference, { notificationType, channel, enabled }, user);

const send = (
  notificationType: string,
  message: Parameters<DeliveryService["notify"]>[1],
  tenantId: TenantId = admin.tenantId,
) => deliveryService.notify(notificationType, message, admin, tenantId);

function makeService(overrides: Partial<Parameters<typeof createDeliveryService>[0]> = {}) {
  return createDeliveryService({
    db: stack.db,
    registry: stack.registry,
    channels: collectChannels(stack.registry),
    tenantUserIdsQuery: TenantQueries.resolveUserIds,
    ...overrides,
  });
}

const addMember = async (userId: string, tenantId: string) =>
  expectSuccess(
    await stack.dispatcher.write(
      "tenant:write:add-member",
      { userId, tenantId, roles: ["User"] },
      createSystemUser(TestUsers.systemAdmin.tenantId, ["SystemAdmin"]),
    ),
  );

const assignOrder = (orderId: number, driverId = user1.id) =>
  stack.http.writeOk("app:write:assign-order", { orderId, driverId }, admin);
const createTicket = (ticket: { title: string; assigneeId?: string; status: string }) =>
  stack.http.writeOk("tickets:write:ticket:create", ticket, admin);
const broadcast = (message: string) =>
  stack.http.writeOk("app:write:broadcast", { message, userIds: [user1.id, user2.id] }, admin);
const sendViaHandler = (notificationType: string, toUserId: string, title: string, body: string) =>
  stack.http.writeOk(
    "app:write:send-notification",
    { notificationType, toUserId, title, body },
    admin,
  );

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

const stack = setupTestStackForSuite(() => ({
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
}));

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);

  // Create tenant + members via real API
  await stack.http.writeOk(
    "tenant:write:create",
    { key: "test", name: "Test Tenant" },
    TestUsers.systemAdmin,
  );
  for (const user of [admin, user1, user2]) {
    await addMember(user.id, "00000000-0000-4000-8000-000000000001");
  }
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
    expect(await assignOrder(42)).toEqual({ assigned: true });

    const messages = await inAppRows({ userId: user1.id });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      title: "Neuer Auftrag",
      body: "Auftrag #42 wurde dir zugewiesen",
      isRead: false,
    });

    expect(delivered()).toHaveLength(1);
    expect(delivered()[0]?.data["userId"]).toBe(user1.id);

    const logs = await attempts({ notificationType: "app:notify:order-assigned" });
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
  const inbox = async (user: User) =>
    (await stack.http.queryOk<{ rows: Row[] }>(InAppQueries.inbox, {}, user)).rows;
  const unreadCount = async () =>
    (await stack.http.queryOk<{ count: number }>(InAppQueries.unreadCount, {}, user1)).count;

  test("inbox returns user's messages", async () => {
    const rows = await inbox(user1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Neuer Auftrag", isRead: false });
  });

  test("unreadCount reflects unread messages", async () => {
    expect(await unreadCount()).toBe(1);
  });

  test("markRead marks single message as read", async () => {
    const messageId = (await inbox(user1))[0]?.["id"] as number;
    await stack.http.writeOk(InAppHandlers.markRead, { id: messageId }, user1);

    const updated = await inbox(user1);
    expect(updated[0]?.["isRead"]).toBe(true);
    expect(updated[0]?.["readAt"]).toBeDefined();
  });

  test("unreadCount is 0 after marking read", async () => {
    expect(await unreadCount()).toBe(0);
  });

  test("other user sees empty inbox", async () => {
    expect(await inbox(user2)).toHaveLength(0);
  });

  test("markRead on other user's message returns not_found", async () => {
    const messageId = (await inbox(user1))[0]?.["id"] as number;
    const error = await stack.http.writeErr(InAppHandlers.markRead, { id: messageId }, user2);
    expect(error.code).toBe("not_found");
  });
});

// --- Flow 3: Broadcast + markAllRead ---

describe("flow 3: broadcast to multiple users + markAllRead", () => {
  test("broadcast creates messages and fires SSE events for all recipients", async () => {
    await broadcast("Wartung heute Nacht");

    for (const user of [user1, user2]) {
      const messages = await inAppRows({
        userId: user.id,
        notificationType: "app:notify:announcement",
      });
      expect(messages).toHaveLength(1);
    }

    expect(delivered()).toHaveLength(2);
    expect(deliveredTo()).toContain(user1.id);
    expect(deliveredTo()).toContain(user2.id);
  });

  test("delivery log has entries for all recipients and channels", async () => {
    const logs = await attempts({ notificationType: "app:notify:announcement" });
    // 2 users × 3 channels (inApp + email + push)
    expect(logs).toHaveLength(6);
    expect(logs.every((l) => l["status"] === "sent")).toBe(true);
  });

  test("markAllRead marks all unread messages", async () => {
    const unread = () => stack.http.queryOk<{ count: number }>(InAppQueries.unreadCount, {}, user1);
    expect((await unread()).count).toBe(1); // only announcement is unread

    const result = await stack.http.writeOk<{ marked: number }>(
      InAppHandlers.markAllRead,
      {},
      user1,
    );
    expect(result.marked).toBe(1);
    expect((await unread()).count).toBe(0);
  });

  test("delivery log query returns all entries (admin only)", async () => {
    const result = await stack.http.queryOk<{ rows: Row[] }>(
      "delivery:query:log",
      { limit: 100 },
      admin,
    );
    // 1 orderAssigned × 3 channels + 2 announcement × 3 channels
    expect(result.rows.length).toBe(9);
    expect(result.rows[0]?.["type"]).toBe("app:notify:announcement");
  });
});

// --- Flow 4: Declarative r.notification() — auto fires on CRUD handler ---

describe("flow 4: declarative notification via r.notification()", () => {
  test("CRUD create triggers both notifications with SSE events", async () => {
    await createTicket({ title: "Server down", assigneeId: user1.id, status: "open" });

    const user1Messages = await inAppRows({
      userId: user1.id,
      notificationType: "tickets:notify:ticket-assigned",
    });
    expect(user1Messages).toHaveLength(1);
    expect(user1Messages[0]?.["title"]).toBe("Neues Ticket");
    expect(user1Messages[0]?.["body"]).toContain("Server down");

    const adminMessages = await inAppRows({
      userId: admin.id,
      notificationType: "tickets:notify:ticket-created-admin",
    });
    expect(adminMessages).toHaveLength(1);
    expect(adminMessages[0]?.["title"]).toBe("Ticket erstellt");

    expect(delivered()).toHaveLength(2);
    expect(deliveredTo()).toContain(user1.id);
    expect(deliveredTo()).toContain(admin.id);
  });

  test("delivery log entries for both notifications", async () => {
    const logs = await attempts({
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
  test("ticket without assigneeId skips ticketAssigned, still sends admin one", async () => {
    stack.events.reset();
    await createTicket({ title: "Docs update", status: "open" });

    // Only the one from flow 4 should exist
    expect(await inAppRows({ notificationType: "tickets:notify:ticket-assigned" })).toHaveLength(1);
    // flow 4 + flow 5
    expect(
      await inAppRows({ notificationType: "tickets:notify:ticket-created-admin" }),
    ).toHaveLength(2);
    expect(delivered()).toHaveLength(1);
    expect(delivered()[0]?.data["userId"]).toBe(admin.id);
  });
});

// --- Flow 6: User Preferences — disable channel, notification skipped ---

describe("flow 6: user preferences", () => {
  const ORDER = "app:notify:order-assigned";

  test("setPreference disables inApp for a notification type", async () => {
    await setPreference(user1, ORDER, "inApp", false);

    const prefs = await stack.http.queryOk<{ rows: Row[] }>(DeliveryQueries.preferences, {}, user1);
    expect(prefs.rows).toHaveLength(1);
    expect(prefs.rows[0]).toMatchObject({
      notificationType: ORDER,
      channel: "inApp",
      enabled: false,
    });
  });

  test("notification is skipped when channel is disabled by preference", async () => {
    stack.events.reset();
    const beforeCount = (await inAppRows({ userId: user1.id })).length;

    await assignOrder(99);

    expect((await inAppRows({ userId: user1.id })).length).toBe(beforeCount);
    expect(delivered()).toHaveLength(0);
    const logs = await attempts({
      notificationType: ORDER,
      recipientId: user1.id,
      status: "skipped",
      error: "preference_disabled",
    });
    expect(logs.length).toBeGreaterThanOrEqual(1);
  });

  test("critical priority ignores preferences", async () => {
    stack.events.reset();
    // user1 still has inApp disabled for orderAssigned
    await send(ORDER, {
      to: user1.id,
      data: { title: "CRITICAL: Order storniert", body: "Sofort reagieren" },
      priority: "critical",
    });

    expect(delivered()).toHaveLength(1);
    const stored = await inAppRows({ userId: user1.id });
    expect(stored.map((message) => message["title"])).toContain("CRITICAL: Order storniert");
  });

  test("re-enable preference restores delivery", async () => {
    stack.events.reset();
    await setPreference(user1, ORDER, "inApp", true);
    await assignOrder(100);

    expect(delivered()).toHaveLength(1);
    expect(delivered()[0]?.data["userId"]).toBe(user1.id);
  });

  test("exact preference overrides wildcard", async () => {
    stack.events.reset();
    await setPreference(user1, "*", "inApp", false);
    // user1 still has { orderAssigned, inApp, enabled: true } from re-enable test
    await assignOrder(200);

    expect(delivered()).toHaveLength(1);
    expect(delivered()[0]?.data["userId"]).toBe(user1.id);

    await setPreference(user1, "*", "inApp", true);
  });
});

// --- Flow 7: Unsubscribe endpoint ---

describe("flow 7: unsubscribe endpoint", () => {
  const INVALID_PAGE = "<title>Link no longer valid</title>";

  test("GET renders a confirmation page and writes nothing", async () => {
    const token = await userToken(user2, "app:notify:announcement");

    const res = await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${token}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<form");
    expect(html).toContain('method="post"');
    expect(await inAppPreference(user2, "app:notify:announcement")).toBeUndefined();
  });

  test("POST with a form-urlencoded body disables the preference", async () => {
    const res = await postUnsubscribe(await userToken(user2, "app:notify:announcement"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("unsubscribed");

    const pref = await inAppPreference(user2, "app:notify:announcement");
    expect(pref).toBeDefined();
    expect(pref?.["enabled"]).toBe(false);
  });

  test("RFC 8058 one-click POST (token in query) disables the preference", async () => {
    const res = await postOneClick(await userToken(user2, "app:notify:one-click"));
    expect(res.status).toBe(200);

    const pref = await inAppPreference(user2, "app:notify:one-click");
    expect(pref).toBeDefined();
    expect(pref?.["enabled"]).toBe(false);
  });

  test("user unsubscribe tokens carry no expiry and still work weeks later", async () => {
    const token = await userToken(user2, "app:notify:one-click-old");
    expect(jose.decodeJwt(token).exp).toBeUndefined();
    const oldToken = await resign(token, secondsAgo(30 * 24 * 3600));

    expect((await postOneClick(oldToken)).status).toBe(200);
    expect((await inAppPreference(user2, "app:notify:one-click-old"))?.["enabled"]).toBe(false);
  });

  test("RFC 8058 one-click POST with an expired token answers JSON 400, not a page", async () => {
    const token = await userToken(user2, "app:notify:one-click-expired");
    const issuedLongAgo = secondsAgo(10 * 365 * 24 * 3600);
    const expiredToken = await resign(token, issuedLongAgo, issuedLongAgo + 3600);

    const res = await postOneClick(expiredToken);
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  test("preference row belongs to the token's userId, not the system user", async () => {
    const res = await postUnsubscribe(await userToken(user1, "app:notify:flow7-actor-check"));
    expect(res.status).toBe(200);

    const rows = await preferenceRows({
      userId: user1.id,
      notificationType: "app:notify:flow7-actor-check",
      channel: "inApp",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["enabled"]).toBe(false);
  });

  test("POST with a JSON body disables the preference", async () => {
    const token = await userToken(user2, "app:notify:json-body");
    expect((await postJson(DELIVERY_UNSUBSCRIBE_PATH, { token })).status).toBe(200);

    const rows = await preferenceRows({
      userId: user2.id,
      notificationType: "app:notify:json-body",
      channel: "inApp",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["enabled"]).toBe(false);
  });

  test("POST with a JSON body and an invalid token returns 400", async () => {
    const res = await postJson(DELIVERY_UNSUBSCRIBE_PATH, { token: "invalid-jwt-token" });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("unsubscribe_token_invalid");
  });

  test("invalid token answers a browser GET and form POST with the 400 page", async () => {
    const getRes = await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=invalid-jwt-token`);
    expect(getRes.status).toBe(400);
    expect(getRes.headers.get("content-type")).toContain("text/html");
    expect(await getRes.text()).toContain(INVALID_PAGE);

    const postRes = await postUnsubscribe("invalid-jwt-token");
    expect(postRes.status).toBe(400);
    const postHtml = await postRes.text();
    expect(postHtml).toContain(INVALID_PAGE);
    expect(postHtml).not.toContain("<form");
  });

  test("missing token returns 400 for both GET and POST", async () => {
    expect((await stack.app.request(DELIVERY_UNSUBSCRIBE_PATH)).status).toBe(400);
    const postRes = await stack.app.request(DELIVERY_UNSUBSCRIBE_PATH, { method: "POST" });
    expect(postRes.status).toBe(400);
  });

  test("normal user cannot dispatch the unsubscribe write handlers directly", async () => {
    const notificationType = "app:notify:direct-call";
    const error = await stack.http.writeErr(
      DeliveryHandlers.unsubscribeAddress,
      { addressHash: "x".repeat(32), notificationType, channel: "email" },
      user1,
    );
    expect(error.code).toBe("access_denied");
    expect(await optOuts({ notificationType, channel: "email" })).toHaveLength(0);

    const userError = await stack.http.writeErr(
      DeliveryHandlers.unsubscribeUser,
      { userId: user2.id, notificationType, channel: "email" },
      user1,
    );
    expect(userError.code).toBe("access_denied");
    expect(await preferenceRows({ userId: user2.id, notificationType })).toHaveLength(0);
  });

  test("wrong issuer is rejected with the generic code, not a jose error text", async () => {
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
    expect(html).toContain(INVALID_PAGE);
    expect(html).not.toContain("signature verification failed");
    expect(html).not.toContain("claim");

    const rows = await preferenceRows({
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
    expect(await res.text()).toContain(INVALID_PAGE);

    const jsonRes = await postJson(DELIVERY_UNSUBSCRIBE_PATH, { token: sessionToken });
    expect(jsonRes.status).toBe(400);
    expect(await errorCode(jsonRes)).toBe("unsubscribe_token_invalid");
  });
});

// --- Flow 9: Email Channel + Renderer end-to-end ---

describe("flow 9: email channel with renderer", () => {
  test("declarative notification fires on all channels with rendered email", async () => {
    await createTicket({ title: "Login kaputt", assigneeId: user1.id, status: "open" });

    const emails = emailsTo(user1.id);
    expect(emails).toHaveLength(1);
    const email = emails[0] as EmailMessage;
    expect(email.subject).toMatch(/Ticket #[0-9a-f-]+ zugewiesen/);
    for (const part of [
      "Neues Ticket",
      "Login kaputt",
      "Ticket oeffnen",
      "/tickets/",
      "<!doctype html>",
      "</html>",
    ]) {
      expect(email.html).toContain(part);
    }
    expect(delivered().length).toBeGreaterThanOrEqual(1);
  });

  test("delivery log has entries for both channels", async () => {
    const logs = await attempts({ notificationType: "tickets:notify:ticket-assigned" });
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
    const title = "Datenbank Backup fehlgeschlagen";
    await createTicket({ title, assigneeId: user2.id, status: "critical" });

    const inAppMessages = await inAppRows({
      userId: user2.id,
      notificationType: "tickets:notify:ticket-assigned",
    });
    const thisMessage = inAppMessages.find((m) =>
      (m["body"] as string)?.includes("Datenbank Backup"),
    );
    expect(thisMessage).toBeDefined();
    expect(thisMessage?.["title"]).toBe("Neues Ticket");
    expect(thisMessage?.["body"]).toContain(title);

    const sseNotifs = delivered().filter(
      (e) =>
        e.data["userId"] === user2.id &&
        e.data["notificationType"] === "tickets:notify:ticket-assigned",
    );
    expect(sseNotifs.length).toBeGreaterThanOrEqual(1);

    const thisEmail = emailsTo(user2.id).find((e) => e.html.includes("Datenbank Backup"));
    expect(thisEmail).toBeDefined();
    expect(thisEmail?.subject).toMatch(/Ticket #[0-9a-f-]+ zugewiesen/);
    // doctype from the renderer; header, text, button label + URL, footer from the template
    for (const part of [
      "<!doctype html>",
      "Neues Ticket",
      title,
      "Ticket oeffnen",
      "/tickets/",
      "Kumiko Notifications",
    ]) {
      expect(thisEmail?.html).toContain(part);
    }

    const logs = await attempts({
      notificationType: "tickets:notify:ticket-assigned",
      recipientId: user2.id,
    });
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

    expectTenantUsers(await recipientsOf({ notificationType: "app:notify:tenant-alert" }));

    const sseEvents = delivered().filter(
      (e) => e.data["notificationType"] === "app:notify:tenant-alert",
    );
    expect(sseEvents).toHaveLength(3);
    expectTenantUsers(sseEvents.map((e) => e.data["userId"]));
  });

  test("delivery log has entries for all recipients and channels", async () => {
    const logs = await attempts({ notificationType: "app:notify:tenant-alert" });
    // 3 users × 3 channels (inApp + email + push)
    expect(logs).toHaveLength(9);
    expect(logs.every((l) => l["status"] === "sent")).toBe(true);
  });
});

// --- Flow 11: Push channel end-to-end ---

describe("flow 11: push channel", () => {
  test("notification sends push via transport", async () => {
    pushTransport.sent.length = 0;
    await assignOrder(500);

    expect(pushesTo(user1.id)).toHaveLength(1);
    expect(pushesTo(user1.id)[0]?.title).toBe("Neuer Auftrag");
  });
});

// --- Flow 12: Rate limiting ---

describe("flow 12: rate limiting", () => {
  test("notifications are skipped after rate limit is reached", async () => {
    // Counter at maxPerHour (100), so the next send is over the limit
    await stack.redis.redis.set(RATE_KEY_EMAIL, "100");
    await stack.redis.redis.expire(RATE_KEY_EMAIL, 3600);
    stack.events.reset();
    emailTransport.sent.length = 0;

    await assignOrder(501);

    const emailLogs = await attempts({
      notificationType: "app:notify:order-assigned",
      recipientId: user1.id,
      channel: "email",
      error: "rate_limited",
    });
    expect(emailLogs.length).toBeGreaterThanOrEqual(1);
    expect(delivered().length).toBeGreaterThanOrEqual(1);

    await stack.redis.redis.del(RATE_KEY_EMAIL);
  });
});

// --- Flow 12b: Rate-limit atomicity under concurrent dispatch ---

describe("flow 12b: rate-limit under concurrent load", () => {
  test("exactly maxPerHour deliveries allowed, rest rejected (no counter drift)", async () => {
    await stack.redis.redis.del(RATE_KEY_EMAIL);
    const CONCURRENT = 250;
    const MAX = 100;
    emailTransport.sent.length = 0;
    stack.events.reset();

    await Promise.all(
      Array.from({ length: CONCURRENT }, (_, i) =>
        send("app:notify:rate-race", {
          route: { email: `race-${i}@test.com` },
          data: { title: "Race", body: "Test" },
        }),
      ),
    );

    // A non-atomic INCR+DECR race would send more than MAX, or roll back legitimate hits.
    const raceEmails = emailTransport.sent.filter((e) => e.to.startsWith("race-"));
    expect(raceEmails.length).toBe(MAX);
    expect(Number(await stack.redis.redis.get(RATE_KEY_EMAIL))).toBe(MAX);

    await stack.redis.redis.del(RATE_KEY_EMAIL);
  });
});

// --- Flow 12c: Idempotency key ---

describe("flow 12c: idempotency key dedup", () => {
  async function resetState() {
    emailTransport.sent.length = 0;
    stack.events.reset();
    await stack.redis.redis.del(RATE_KEY_EMAIL);
  }
  const sendKeyed = (notificationType: string, text: string, idempotencyKey: string) =>
    send(notificationType, {
      to: user2.id,
      data: { title: text, body: text },
      idempotencyKey,
    });

  test("same idempotencyKey fires only once even when called twice", async () => {
    await resetState();
    const idemKey = `idem-${Date.now()}`;

    await sendKeyed("app:notify:idem-test", "First", idemKey);
    await sendKeyed("app:notify:idem-test", "Second (ignored)", idemKey);

    expect(emailsTo(user2.id).length).toBe(1);
    // Dup attempt is recorded in the log for audit
    const dupLogs = await attempts({
      notificationType: "app:notify:idem-test",
      error: "duplicate_idempotency_key",
    });
    expect(dupLogs.length).toBe(1);
  });

  test("different idempotencyKey fires separately", async () => {
    await resetState();

    await sendKeyed("app:notify:idem-separate", "A", `idem-a-${Date.now()}`);
    await sendKeyed("app:notify:idem-separate", "B", `idem-b-${Date.now()}`);

    expect(emailsTo(user2.id).length).toBe(2);
  });
});

// --- Flow 12d: Channel error paths ---

describe("flow 12d: channel error paths", () => {
  test("transport throws → delivery log status=failed with error message", async () => {
    emailTransport.sent.length = 0;
    stack.events.reset();
    emailTransport.failNext = { message: "smtp_timeout_simulated" };

    await assignOrder(700);

    expect(emailsTo(user1.id).length).toBe(0);
    // Log shows the failure as a code, never the transport's message
    const failedLogs = await attempts({
      notificationType: "app:notify:order-assigned",
      recipientId: user1.id,
      channel: "email",
      status: "failed",
    });
    expect(failedLogs.length).toBeGreaterThanOrEqual(1);
    expect(failedLogs.at(-1)?.["error"]).toBe("send_failed");
    // Other channels still work
    expect(delivered().some((e) => e.data["userId"] === user1.id)).toBe(true);
  });

  test("transport failure on one recipient does not block others", async () => {
    emailTransport.sent.length = 0;
    stack.events.reset();
    // Fails the first recipient processed
    emailTransport.failNext = { message: "smtp_transient" };

    await broadcast("Partial outage test");

    const broadcastEmails = emailTransport.sent.filter(
      (e) => e.to === testEmail(user1.id) || e.to === testEmail(user2.id),
    );
    expect(broadcastEmails.length).toBe(1);

    const failedLogs = await attempts({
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
  const PUSH_KILL_KEY = `test:delivery:kill:${admin.tenantId}:push`;

  afterEach(() => stack.redis.redis.del(PUSH_KILL_KEY));

  test("killed channel is never resolved for a batch notify", async () => {
    await stack.redis.redis.set(PUSH_KILL_KEY, "1");
    pushTokenResolveCalls.length = 0;
    await send("app:notify:order-assigned", {
      to: [user1.id, user2.id],
      data: { title: "Batch", body: "X" },
    });
    expect(pushTokenResolveCalls).toEqual([]);
  });

  test("killed channel is skipped with channel_disabled", async () => {
    await stack.redis.redis.set(PUSH_KILL_KEY, "1");
    stack.events.reset();
    pushTransport.sent.length = 0;

    await assignOrder(502);

    expect(pushesTo(user1.id)).toHaveLength(0);
    const pushLogs = await attempts({
      notificationType: "app:notify:order-assigned",
      recipientId: user1.id,
      channel: "push",
      error: "channel_disabled",
    });
    expect(pushLogs.length).toBeGreaterThanOrEqual(1);
    expect(delivered().length).toBeGreaterThanOrEqual(1);
  });
});

// --- Flow 14: Preference wildcard conflict — deny wins ---

describe("flow 14: wildcard-only preference conflicts resolve deterministically", () => {
  const CONFLICT = "app:notify:wildcard-conflict";
  const deliveredToUser2 = () => delivered().filter((e) => e.data["userId"] === user2.id);

  test("conflicting wildcards (type=*, false vs channel=*, true) → disabled wins", async () => {
    await deletePreferencesOfUser(stack.db, user2);
    await setPreference(user2, "*", "inApp", false);
    await setPreference(user2, CONFLICT, "*", true);

    stack.events.reset();
    await sendViaHandler(CONFLICT, user2.id, "Konflikt", "Test");

    expect(deliveredToUser2()).toHaveLength(0);
    const skipped = await attempts({
      notificationType: CONFLICT,
      recipientId: user2.id,
      channel: "inApp",
      error: "preference_disabled",
    });
    expect(skipped.length).toBeGreaterThanOrEqual(1);
  });

  test("exact-match preference still punches through both wildcards", async () => {
    // Keeps the two conflicting wildcards from the previous test
    await setPreference(user2, CONFLICT, "inApp", true);

    stack.events.reset();
    await sendViaHandler(CONFLICT, user2.id, "Konflikt", "Override");

    expect(deliveredToUser2()).toHaveLength(1);
    await deletePreferencesOfUser(stack.db, user2);
  });
});

describe("flow 14b: preferences of several recipients are evaluated per user", () => {
  const user3 = createTestUser({ id: 917, roles: ["User"] });
  const NOTIFICATION_TYPE = "app:notify:batched-prefs";
  async function clearAll() {
    for (const user of [user1, user2, user3]) await deletePreferencesOfUser(stack.db, user);
  }

  test("each recipient gets their own verdict; a ('*','*') row matches nothing", async () => {
    await clearAll();
    await setPreference(user1, NOTIFICATION_TYPE, "inApp", false);
    await setPreference(user2, "*", "*", false);
    await setPreference(user3, "*", "inApp", false);

    await send(NOTIFICATION_TYPE, {
      to: [user1.id, user2.id, user3.id],
      data: { title: "B", body: "B" },
    });

    const rows = await attempts({ notificationType: NOTIFICATION_TYPE, channel: "inApp" });
    const outcomeOf = (userId: string) => {
      const row = rows.find((r) => r["recipientId"] === userId);
      return { status: row?.["status"], error: row?.["error"] };
    };
    expect(outcomeOf(user1.id)).toEqual({ status: "skipped", error: "preference_disabled" });
    expect(outcomeOf(user2.id)).toEqual({ status: "sent", error: null });
    expect(outcomeOf(user3.id)).toEqual({ status: "skipped", error: "preference_disabled" });

    await clearAll();
  });
});

// --- Flow 15: Idempotency without Redis throws (no silent no-op) ---

describe("flow 15: idempotency requires Redis", () => {
  test("notify() throws when idempotencyKey is used without a Redis handle", async () => {
    // No rateLimit and no idempotencyRedis; the throw happens before channel dispatch.
    await expect(
      makeService().notify(
        "app:notify:idem-no-redis",
        { to: user2.id, data: { title: "X", body: "X" }, idempotencyKey: "key-without-redis" },
        admin,
        admin.tenantId,
      ),
    ).rejects.toThrow(/idempotencyRedis/);
  });
});

// --- Flow 15b: escape-hatch audit attribution for tenant-broadcast resolveUserIdsForTenant ---

describe("flow 15b: escape-hatch audit for tenant broadcast", () => {
  test("audit sink gets an acknowledge-cross-tenant event for tenantUserIdsQuery", async () => {
    const recorded: import("@cosmicdrift/kumiko-framework/engine").EscapeHatchUseEvent[] = [];
    const auditedService = makeService({
      escapeHatchAuditSink: async (event) => {
        recorded.push(event);
      },
    });
    // Unused tenantId: the escape-hatch dedup window suppresses an identical report for 60s.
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

  test("a broadcast to another tenant than the caller's throws, leaves no attempt", async () => {
    const callerTenantId = testTenantId(915502);
    const foreignTenantId = testTenantId(915503);

    await expect(
      makeService().notify(
        "app:notify:tenant-alert",
        { to: { tenant: foreignTenantId }, data: { title: "X", body: "X" } },
        admin,
        callerTenantId,
      ),
    ).rejects.toMatchObject({ details: { reason: FrameworkReasons.notifyForeignTenantBroadcast } });

    expect(await attempts({ tenantId: foreignTenantId })).toHaveLength(0);
  });
});

// Flow 8 already broadcasts tenant-alert to the same users, so each call needs its own title.
async function alertOwnTenant(tenantUserIdsQuery: string, title: string) {
  await makeService({ tenantUserIdsQuery }).notify(
    "app:notify:tenant-alert",
    { to: { tenant: admin.tenantId }, data: { title, body: "X" } },
    admin,
    admin.tenantId,
  );
}
const alertRecipients = (title: string) =>
  recipientsOf({ notificationType: "app:notify:tenant-alert", title });

// --- Flow 15c: tenantUserIdsQuery that is NOT r.systemScope() ---

describe("flow 15c: tenantUserIdsQuery handler without r.systemScope()", () => {
  test("gets a tenant-mode db and no systemDb, broadcast still resolves recipients", async () => {
    await alertOwnTenant(nonSystemUserIdsQueryName, "non-system-broadcast-flow-15c");

    expect(capturedNonSystemQueryCtx).toEqual({ hasSystemDb: false, dbMode: "tenant" });
    expectTenantUsers(await alertRecipients("non-system-broadcast-flow-15c"));
  });
});

// --- Flow 15d: tenantUserIdsQuery that IS r.systemScope() ---

describe("flow 15d: tenantUserIdsQuery handler with r.systemScope()", () => {
  test("ctx.systemDb.unsafeRaw works, ctx.db.unsafeRaw is denied, still resolves", async () => {
    const foreignUser = createTestUser({ id: 915, roles: ["User"] });
    await addMember(foreignUser.id, "00000000-0000-4000-8000-0000000d15d0");

    await alertOwnTenant(systemUserIdsQueryName, "system-broadcast-flow-15d");

    expect(capturedSystemQueryCtx).toEqual({
      systemDbUnsafeRawWorked: true,
      dbUnsafeRawThrew: true,
      dbReadTenantIds: [admin.tenantId],
    });
    const recipientIds = await alertRecipients("system-broadcast-flow-15d");
    expectTenantUsers(recipientIds);
    expect(recipientIds).not.toContain(foreignUser.id);
  });
});

// --- Flow 16: Unsubscribe race — ON CONFLICT makes repeated clicks safe ---

async function expectThreeClicksOk(token: string) {
  const results = await Promise.all([1, 2, 3].map(() => postUnsubscribe(token)));
  expect(results.map((res) => res.status)).toEqual([200, 200, 200]);
}

describe("flow 16: repeated unsubscribe clicks are idempotent", () => {
  test("clicking the same unsubscribe link concurrently does not error", async () => {
    const notificationType = "app:notify:concurrent-unsub";
    await expectThreeClicksOk(await userToken(user1, notificationType, "email"));

    const rows = await preferenceRows({ userId: user1.id, notificationType, channel: "email" });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["enabled"]).toBe(false);
  });
});

// --- Flow 17: async delivery via the delivery.send job ---

// Untouched by earlier tests; a string id, since notify() treats a non-string `to` as broadcast.
const asyncRecipient = "7";

type Dispatched = {
  name: string;
  payload: Record<string, unknown>;
  meta?: Record<string, unknown>;
};

function makeStubRunner(options: { failDispatch?: boolean } = {}): {
  runner: JobRunner;
  dispatched: Dispatched[];
} {
  const dispatched: Dispatched[] = [];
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
const queuedService = (jobRunner: JobRunner) => makeService({ jobRunner, addressCipher: cipher });

describe("flow 17: async send pipeline", () => {
  const sendTo = (
    service: ReturnType<typeof makeService>,
    notificationType: string,
    data: { title: string; body: string; subject: string },
  ) => service.notify(notificationType, { to: asyncRecipient, data }, admin, admin.tenantId);

  test("with a real job runner, email + push deliver via the delivery.send job", async () => {
    const redisUrl = process.env["REDIS_URL"];
    if (!redisUrl) throw new Error("REDIS_URL required for the async delivery e2e test");
    const jobRunner = createJobRunner({
      registry: stack.registry,
      context: { db: stack.db, configEncryption: cipher },
      redisUrl,
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix("kumiko-delivery-test"),
    });
    const waitForSent = (channel: string) =>
      waitFor(
        async () => {
          const rows = await attempts({ notificationType: "app:notify:async-e2e", channel });
          expect(rows.some((r) => r["status"] === "sent")).toBe(true);
        },
        { delays: Array(24).fill(250) },
      );
    await jobRunner.start();
    try {
      await sendTo(queuedService(jobRunner), "app:notify:async-e2e", {
        title: "Async",
        body: "delivered via jobs",
        subject: "Async Subject",
      });

      // Email: queued → send job (renders, then sends) → sent.
      await waitForSent("email");
      const email = emailTransport.sent.find((m) => m.to === testEmail(asyncRecipient));
      expect(email).toBeDefined();
      expect(email?.subject).toBe("Async Subject");
      expect(email?.html).toContain("delivered via jobs");
      expect(email?.html).toContain("<!doctype html>");

      // Push: no render step, the same send job delivers it.
      await waitForSent("push");
      expect(
        pushTransport.sent.find((m) => m.token === testPushToken(asyncRecipient)),
      ).toBeDefined();
    } finally {
      await jobRunner.stop();
    }
  });

  test("queued channels dispatch jobs instead of sending inline; inApp stays inline", async () => {
    const { runner, dispatched } = makeStubRunner();
    const notificationType = "app:notify:queued-dispatch";

    await sendTo(queuedService(runner), notificationType, { title: "Q", body: "Q", subject: "Q" });

    const sendDispatches = dispatched.filter((d) => d.name === DeliveryJobs.send);
    expect(sendDispatches.map((d) => d.payload["channelName"]).sort()).toEqual(["email", "push"]);
    for (const dispatch of sendDispatches) {
      expect(dispatch.payload["deliveryAttemptId"]).toBeDefined();
    }
    // email is NOT sent inline — it waits for the job.
    expect(emailTransport.sent.find((m) => m.to === testEmail(asyncRecipient))).toBeUndefined();

    const emailRows = await attempts({ notificationType, channel: "email" });
    expect(emailRows.some((r) => r["status"] === "queued")).toBe(true);
    const inApp = await attempts({ notificationType, channel: "inApp" });
    expect(inApp.some((r) => r["status"] === "sent")).toBe(true);
  });

  test("without a job runner, queued channels fall back to synchronous inline send", async () => {
    const notificationType = "app:notify:inline-fallback";

    await sendTo(makeService(), notificationType, {
      title: "Inline",
      body: "sent inline",
      subject: "Inline",
    });

    expect(emailTransport.sent.find((m) => m.to === testEmail(asyncRecipient))).toBeDefined();
    const emailRows = await attempts({ notificationType, channel: "email" });
    expect(emailRows.some((r) => r["status"] === "sent")).toBe(true);
  });

  // The same TenantDb + createSystemDbView wrapping job-runner.ts builds for a systemScope() job,
  // so assertTenantMatch() runs the production path.
  function makeSystemDb(tenantId: TenantId) {
    return createSystemDbView(
      createTenantDb({
        db: stack.db,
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

  const jobPayload = (tenantId: TenantId, notificationType: string, attemptId: string) => ({
    channelName: "email",
    tenantId,
    recipientId: String(asyncRecipient),
    notificationType,
    deliveryAttemptId: attemptId,
    priority: "normal" as const,
    content: {
      address: testEmail(asyncRecipient),
      message: { notificationType, title: "X" },
    },
  });

  test("a failing job dispatch closes the queued attempt as failed, not queued", async () => {
    const { runner } = makeStubRunner({ failDispatch: true });

    await sendTo(queuedService(runner), "app:notify:dispatch-fails", {
      title: "D",
      body: "D",
      subject: "D",
    });

    for (const channel of ["email", "push"]) {
      const rows = await attempts({ notificationType: "app:notify:dispatch-fails", channel });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "failed", error: "channel_error" });
    }
  });

  // A payload.tenantId that differs from the systemDb's tenant must be rejected,
  // not used to read or write another tenant's stream.
  test("job handlers throw when payload.tenantId doesn't match ctx.systemDb's tenant", async () => {
    const { runner, dispatched } = makeStubRunner();
    // @cast-boundary test-seam — mirrors job-runner.ts's real systemDb shape
    const ctxWithMismatchedSystemDb = {
      db: stack.db,
      registry: stack.registry,
      services: { jobRunner: runner, extensions: {} },
      systemDb: makeSystemDb(admin.tenantId),
    } as unknown as JobContext;

    await expect(
      deliverySendJob(
        jobPayload(
          testTenantId(999),
          "app:notify:cross-tenant",
          "00000000-0000-4000-8000-0000000000cc",
        ),
        ctxWithMismatchedSystemDb,
      ),
    ).rejects.toThrow(/tenant self-check failed/);

    expect(dispatched).toHaveLength(0);
    expect(await attempts({ notificationType: "app:notify:cross-tenant" })).toHaveLength(0);
  });

  // Unreachable via real dispatch (delivery is always systemScope()'d): this exercises
  // requireTenantScopedDeps' own defensive guard.
  test("job handlers throw when ctx.systemDb is missing on a system-scoped job", async () => {
    const { runner } = makeStubRunner();
    const payload = jobPayload(
      admin.tenantId,
      "app:notify:missing-systemdb",
      "00000000-0000-4000-8000-0000000000bb",
    );
    // @cast-boundary test-seam — no systemDb, unlike what job-runner.ts actually wires
    const ctxWithoutSystemDb = {
      db: stack.db,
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
      await queuedService(runner).notify(
        notificationType,
        { to: asyncRecipient, data: { title: "P", body: "P" }, priority },
        admin,
        admin.tenantId,
      );
      const emailJob = dispatched.find(
        (d) => d.name === DeliveryJobs.send && d.payload["channelName"] === "email",
      );
      return emailJob?.meta?.["priority"];
    };

    const critical = await sendWith("app:notify:prio-critical", "critical");
    const normal = await sendWith("app:notify:prio-normal", "normal");
    const low = await sendWith("app:notify:prio-low", "low");

    expect(critical).toBe(1);
    expect(normal).toBe(2);
    expect(low).toBe(3);
    // Lower number = higher priority
    expect(critical as number).toBeLessThan(normal as number);
    expect(normal as number).toBeLessThan(low as number);
  });
});

// --- Flow 19: address unsubscribe — recipient with no user account ---

const ADDRESS_BIDX_KEY = Buffer.alloc(32, 3).toString("base64");

const sendRoute = (
  notificationType: string,
  email: string,
  title = "X",
  tenantId: TenantId = admin.tenantId,
) => send(notificationType, { route: { email }, data: { title, body: "X" } }, tenantId);

describe("flow 19: address unsubscribe (route-based sends, no user account)", () => {
  const FOREIGN_JWT_SECRET = "not-the-real-stack-secret-32-characters!";

  beforeAll(() => {
    configureBlindIndexKey(ADDRESS_BIDX_KEY);
  });

  afterAll(() => {
    resetBlindIndexKeyForTests();
  });

  test("unsubscribe link opts the address out; same type/channel is skipped after", async () => {
    const address = "flow19-recipient@test.com";
    const notificationType = "app:notify:address-unsub-19a";
    const recipientAddress = maskRecipientAddress(address);

    await sendRoute(notificationType, address);
    const sentBefore = await attempts({ notificationType, recipientAddress });
    expect(sentBefore.every((l) => l["status"] === "sent")).toBe(true);
    expect(sentBefore.length).toBeGreaterThan(0);

    // Mixed-case, padded variant proves trim + lowercase happens before hashing.
    const token = await addressToken(`  ${address.toUpperCase()}  `, notificationType);
    const res = await postUnsubscribe(token);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("unsubscribed");

    // Clicking twice must stay a no-op (one row, no crash).
    expect((await postUnsubscribe(token)).status).toBe(200);
    expect(await optOuts({ notificationType, channel: "email" })).toHaveLength(1);

    await sendRoute(notificationType, address, "Second");
    const skipped = await attempts({
      notificationType,
      status: "skipped",
      error: "unsubscribed",
    });
    expect(skipped.length).toBeGreaterThanOrEqual(1);
    expect(skipped.every((l) => l["recipientAddress"] === null)).toBe(true);

    // A different notificationType for the same address is unaffected.
    await sendRoute("app:notify:address-unsub-19b", address, "Other type");
    const otherTypeLogs = await attempts({
      notificationType: "app:notify:address-unsub-19b",
      recipientAddress,
    });
    expect(otherTypeLogs.some((l) => l["status"] === "sent")).toBe(true);

    // Critical priority is never suppressed, same rule as user preferences.
    await send(notificationType, {
      route: { email: address },
      data: { title: "Critical", body: "X" },
      priority: "critical",
    });
    const criticalLogs = await attempts({
      notificationType,
      recipientAddress,
      priority: "critical",
    });
    expect(criticalLogs.some((l) => l["status"] === "sent")).toBe(true);
  });

  test("tampered token (wrong secret) is rejected and creates no opt-out row", async () => {
    const notificationType = "app:notify:address-unsub-19c";
    const forgedToken = await signAddressUnsubscribeToken(
      {
        tenantId: admin.tenantId,
        address: "flow19-tampered@test.com",
        notificationType,
        channel: "email",
      },
      FOREIGN_JWT_SECRET,
    );

    expect((await postUnsubscribe(forgedToken)).status).toBe(400);
    expect(await optOuts({ notificationType, channel: "email" })).toHaveLength(0);
  });

  test("signed token payload carries the address hash, never the plaintext", async () => {
    const address = "flow19-no-plaintext@test.com";
    const token = await addressToken(address, "app:notify:address-unsub-19d");

    const payload = jose.decodeJwt(token);
    expect(payload["kind"]).toBe("address");
    expect(typeof payload["addressHash"]).toBe("string");
    expect(payload["addressHash"]).not.toBe(address);
    expect(JSON.stringify(payload)).not.toContain(address);
  });

  test("opt-out is tenant-scoped: the same address in another tenant is unaffected", async () => {
    const address = "flow19-cross-tenant@test.com";
    const notificationType = "app:notify:address-unsub-19e";
    const otherTenantId = testTenantId(915777);

    const token = await addressToken(address, notificationType);
    expect((await postUnsubscribe(token)).status).toBe(200);

    await sendRoute(notificationType, address, "X", otherTenantId);
    const otherTenantLogs = await attempts({
      notificationType,
      recipientAddress: maskRecipientAddress(address),
      tenantId: otherTenantId,
    });
    expect(otherTenantLogs.some((l) => l["status"] === "sent")).toBe(true);
  });

  test("signAddressUnsubscribeToken throws when no blind-index key is configured", async () => {
    resetBlindIndexKeyForTests();
    try {
      await expect(
        addressToken("no-key-configured@test.com", "app:notify:address-unsub-19f"),
      ).rejects.toThrow(/blind-index key/);
    } finally {
      configureBlindIndexKey(ADDRESS_BIDX_KEY);
    }
  });

  async function optOutUser1(notificationType: string) {
    await stack.redis.redis.del(RATE_KEY_EMAIL);
    const token = await addressToken(testEmail(user1.id), notificationType, user1.tenantId);
    expect((await postUnsubscribe(token)).status).toBe(200);
    emailTransport.sent.length = 0;
  }

  test("a multi-recipient notify suppresses only the opted-out recipient", async () => {
    const notificationType = "app:notify:account-unsub-batch";
    await optOutUser1(notificationType);

    await send(
      notificationType,
      { to: [user1.id, user2.id], data: { title: "Batch", body: "X" } },
      user1.tenantId,
    );

    expect(emailsTo(user1.id)).toHaveLength(0);
    expect(emailTransport.sent.some((e) => e.to === testEmail(user2.id))).toBe(true);
  });

  test("a failed first resolve is still checked against opt-outs on the retry", async () => {
    const notificationType = "app:notify:account-unsub-resolve-retry";
    await optOutUser1(notificationType);
    resolveFailsOnceFor.add(String(user1.id));

    await send(
      notificationType,
      { to: [user1.id], data: { title: "Retry", body: "X" } },
      user1.tenantId,
    );

    expect(emailsTo(user1.id)).toHaveLength(0);
    const emailLogs = await attempts({
      notificationType,
      recipientId: user1.id,
      channel: "email",
    });
    expect(hasUnsubscribedSkip(emailLogs)).toBe(true);
  });

  // Account sends honor address opt-outs, same rule as deliverDirect.
  test("account send is suppressed when the resolved address has an opt-out row", async () => {
    const notificationType = "app:notify:account-unsub-20";
    const address = testEmail(user1.id);
    await optOutUser1(notificationType);
    stack.events.reset();

    await sendViaHandler(notificationType, user1.id, "Konto-Unsub", "X");

    expect(emailTransport.sent.some((e) => e.to === address)).toBe(false);
    const emailLogs = await attempts({
      notificationType,
      recipientId: user1.id,
      channel: "email",
    });
    expect(hasUnsubscribedSkip(emailLogs)).toBe(true);
    expect(emailLogs.every((l) => l["recipientAddress"] !== address)).toBe(true);
    // inApp is unaffected — the opt-out is per-channel.
    expect(delivered().some((e) => e.data["userId"] === user1.id)).toBe(true);

    // Critical priority still gets delivered, same rule as the direct-route path.
    emailTransport.sent.length = 0;
    await send(notificationType, {
      to: user1.id,
      data: { title: "Critical", body: "X" },
      priority: "critical",
    });
    expect(emailTransport.sent.some((e) => e.to === address)).toBe(true);
  });

  // Address-path counterpart to flow 16, through upsertAddressOptOut's create-or-noop.
  test("clicking the same address unsubscribe link concurrently does not error", async () => {
    const notificationType = "app:notify:address-unsub-concurrent";
    await expectThreeClicksOk(await addressToken("flow19-concurrent@test.com", notificationType));
    expect(await emailOptOuts(notificationType)).toHaveLength(1);
  });
});

// --- Flow 20: resubscribe endpoint (undo direction of unsubscribe) ---

describe("flow 20: resubscribe endpoint", () => {
  beforeAll(() => {
    configureBlindIndexKey(ADDRESS_BIDX_KEY);
  });

  afterAll(() => {
    resetBlindIndexKeyForTests();
  });

  const isSuccess = async (res: Response) =>
    ((await res.json()) as { isSuccess?: boolean }).isSuccess;

  test("address token: opt out → undo, twice (id generations)", async () => {
    const notificationType = "app:notify:address-resub-20a";
    const token = await addressToken("flow20-address@test.com", notificationType);

    const undoToken = await unsubscribeAndReadUndoToken(token);
    expect(await emailOptOuts(notificationType)).toHaveLength(1);

    const resubRes = await postResubscribe(undoToken);
    expect(resubRes.status).toBe(200);
    expect(await isSuccess(resubRes)).toBe(true);
    expect(await emailOptOuts(notificationType)).toHaveLength(0);

    // A fresh generation: the first one's stream was hard-deleted by the resubscribe.
    const undoToken2 = await unsubscribeAndReadUndoToken(token);
    expect(await emailOptOuts(notificationType)).toHaveLength(1);

    expect((await postResubscribe(undoToken2)).status).toBe(200);
    expect(await emailOptOuts(notificationType)).toHaveLength(0);
  });

  test("address token: resubscribe at the last generation is a 409, opt-out survives", async () => {
    const address = "flow20-generation-cap@test.com";
    const notificationType = "app:notify:address-resub-20-cap";
    const channel = "email";
    const addressHash = hashUnsubscribeAddress(address);
    if (!addressHash) throw new Error("blind-index key not configured for this test");

    // Seeded at the last generation via executor.create, not a raw table write.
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
    const seeded = await optOutExecutor.create(
      { id: lastGenerationId, addressHash, notificationType, channel },
      admin,
      createTenantDb({ db: stack.db, tenantId: admin.tenantId }),
    );
    expect(seeded.isSuccess).toBe(true);

    const token = await addressToken(address, notificationType);
    // The seeded row makes the unsubscribe a no-op write, but it still answers an undo token.
    const undoToken = await unsubscribeAndReadUndoToken(token);
    const resubRes = await postResubscribe(undoToken);
    expect(resubRes.status).toBe(409);
    expect(await errorCode(resubRes)).toBe(DeliveryErrors.resubscribeLimitReached);
    expect(await emailOptOuts(notificationType)).toHaveLength(1);

    expect((await postUnsubscribe(token)).status).toBe(200);
    expect(await emailOptOuts(notificationType)).toHaveLength(1);
  });

  test("address token: resubscribe without a prior opt-out is a no-op 200", async () => {
    const token = await addressToken(
      "flow20-no-prior-optout@test.com",
      "app:notify:address-resub-20b",
    );
    const undoToken = await unsubscribeAndReadUndoToken(token);
    expect((await postResubscribe(undoToken)).status).toBe(200);

    // The opt-out is already gone; the still-valid undo token must not fail.
    const res = await postResubscribe(undoToken);
    expect(res.status).toBe(200);
    expect(await isSuccess(res)).toBe(true);
  });

  const inAppPreferenceRows = (notificationType: string) =>
    preferenceRows({ userId: user2.id, notificationType, channel: "inApp" });

  test("user token: resubscribe re-enables the preference", async () => {
    const notificationType = "app:notify:user-resub-20c";
    const undoToken = await unsubscribeAndReadUndoToken(await userToken(user2, notificationType));
    expect((await inAppPreferenceRows(notificationType))[0]?.["enabled"]).toBe(false);

    expect((await postResubscribe(undoToken)).status).toBe(200);
    expect((await inAppPreferenceRows(notificationType))[0]?.["enabled"]).toBe(true);
  });

  test("invalid token returns 400 unsubscribe_token_invalid", async () => {
    const res = await postResubscribe("invalid-jwt-token");
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("unsubscribe_token_invalid");
  });

  test("token only in the query string is rejected (no query fallback)", async () => {
    const undoToken = await unsubscribeAndReadUndoToken(
      await userToken(user2, "app:notify:user-resub-20d"),
    );
    const res = await stack.app.request(`${DELIVERY_RESUBSCRIBE_PATH}?token=${undoToken}`, {
      method: "POST",
    });
    expect(res.status).toBe(400);
  });

  test("the unsubscribe token cannot undo an opt-out: 400 and the row stays", async () => {
    const notificationType = "app:notify:address-resub-20-purpose";
    const token = await addressToken("flow20-purpose-unsub-token@test.com", notificationType);
    await unsubscribeAndReadUndoToken(token);

    expect((await postResubscribe(token)).status).toBe(400);
    expect(await emailOptOuts(notificationType)).toHaveLength(1);
  });

  test("the undo token cannot unsubscribe: one-click POST and confirm page are 400", async () => {
    const notificationType = "app:notify:user-resub-20-purpose";
    const undoToken = await unsubscribeAndReadUndoToken(await userToken(user2, notificationType));
    await postResubscribe(undoToken);

    expect((await postUnsubscribe(undoToken)).status).toBe(400);
    const confirmPage = await stack.app.request(
      `${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(undoToken)}`,
    );
    expect(confirmPage.status).toBe(400);
    expect((await inAppPreferenceRows(notificationType))[0]?.["enabled"]).toBe(true);
  });

  test("an expired undo token is rejected with 400", async () => {
    const notificationType = "app:notify:address-resub-20-expired";
    const unsubscribeToken = await addressToken("flow20-expired-undo@test.com", notificationType);
    const undoToken = await unsubscribeAndReadUndoToken(unsubscribeToken);
    const issuedTwoHoursAgo = secondsAgo(7200);
    const expiredUndoToken = await resign(undoToken, issuedTwoHoursAgo, issuedTwoHoursAgo + 3600);

    expect((await postResubscribe(expiredUndoToken)).status).toBe(400);
    expect(await emailOptOuts(notificationType)).toHaveLength(1);
  });

  test("normal user cannot dispatch the resubscribe write handlers directly", async () => {
    const notificationType = "app:notify:direct-resub";
    const addressError = await stack.http.writeErr(
      DeliveryHandlers.resubscribeAddress,
      { addressHash: "x".repeat(32), notificationType, channel: "email" },
      user1,
    );
    expect(addressError.code).toBe("access_denied");

    const userError = await stack.http.writeErr(
      DeliveryHandlers.resubscribeUser,
      { userId: user2.id, notificationType, channel: "email" },
      user1,
    );
    expect(userError.code).toBe("access_denied");
  });
});
