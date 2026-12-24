// What a notification of a handler or a declared trigger reaches: every channel of every recipient,
// inbox, live event and log, and what limits, failures and stopped channels do to the others.
// Without a job runner every channel sends while `notify` runs.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type EscapeHatchUseEvent,
  type TenantId,
  templateVariable,
  tenantChannel,
} from "@cosmicdrift/kumiko-framework/engine";
import { FrameworkReasons } from "@cosmicdrift/kumiko-framework/errors";
import { colleagueOf, probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { type Account, storedTenant } from "../../__tests__/account-stage.ts";
import { InAppHandlers, InAppQueries } from "../../channel-in-app/constants.ts";
import { createChannelPushFeature } from "../../channel-push/feature.ts";
import { createInMemoryPushTransport } from "../../channel-push/types.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import { DeliveryQueries } from "../constants.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import { type AttemptRow, adminOf, deliverySuite, mailAddressOf, PROMO } from "./delivery-stage.ts";

type Row = Record<string, unknown>;

const ORDER = "app:notify:order-assigned";
const ALERT = "app:notify:tenant-alert";
const ASSIGNED = "tickets:notify:ticket-assigned";
const CREATED = "tickets:notify:ticket-created-admin";
const MAX_PER_HOUR = 100;

const recipients = z.union([z.string(), z.array(z.string()), z.object({ tenant: z.string() })]);
const appFeature = defineFeature("app", (r) => {
  r.requires({ features: ["delivery"] });
  r.writeHandler(
    probeWriteHandler(
      "notify",
      z.object({ type: z.string(), to: recipients, title: z.string(), body: z.string() }),
      async (ctx, { type, to, title, body }) => {
        await ctx.notify?.(type, { to, data: { title, body } });
      },
      ["Member"],
    ),
  );
});

const reference = { personal: false, reason: "technical_reference" } as const;
const ticketEntity = createEntity({
  name: "ticket",
  fields: {
    title: createTextField({ required: true, ...reference }),
    assigneeId: createTextField({ personal: false, reason: "pseudonymous_fk" }),
  },
});
const tickets = createEventStoreExecutor(buildEntityTable(ticketEntity), ticketEntity, {
  entityName: "ticket",
});
let ticketAdmin: Account;
const text = templateVariable.text({ required: true });
const ticketFeature = defineFeature("tickets", (r) => {
  r.requires({ features: ["delivery"] });
  r.entity(ticketEntity);
  const created = r.writeHandler({
    name: "ticket:create",
    schema: z.object({ title: z.string(), assigneeId: z.uuid().optional() }),
    handler: async (event, ctx) => tickets.create(event.payload, event.user, ctx.db),
    access: { roles: ["Member"] },
  });
  r.notification({
    name: "ticket-assigned",
    trigger: { on: created },
    recipient: (result) => (result.data["assigneeId"] as string | undefined) ?? null,
    // The data is validated against the template variables, so it carries exactly those; inApp maps
    // them to its own title and body.
    data: (result) => ({
      header: "Neues Ticket",
      text: `Ticket "${result.data["title"]}" wurde dir zugewiesen`,
      ticketId: String(result.id),
      url: `https://app.test/tickets/${result.id}`,
      footer: "Kumiko Notifications",
    }),
    variables: {
      header: text,
      text,
      ticketId: text,
      url: templateVariable.link({ required: true }),
      footer: text,
    },
    template: {
      en: {
        body:
          '<h1><span data-variable="header"></span></h1><p><span data-variable="text"></span></p>' +
          '<p><a data-button href="{{url}}">Ticket oeffnen</a></p>' +
          '<p><span data-variable="footer"></span></p>',
      },
    },
    meta: { en: { subject: "Ticket #{{ticketId}} zugewiesen" } },
    templates: { inApp: (data) => ({ title: data["header"], body: data["text"] }) },
  });
  r.notification({
    name: "ticketCreatedAdmin",
    trigger: { on: created },
    recipient: () => ticketAdmin.id,
    data: (result) => ({
      title: "Ticket erstellt",
      body: `Neues Ticket: ${result.data["title"]}`,
      ticketId: result.id,
    }),
  });
});

// The context a query of the app gets that names the members of a tenant, with and without
// r.systemScope(): the grant comes from the feature's declaration, not from delivery.
let seen: Row = {};
const memberIds = async (rows: Promise<readonly { userId: string }[]>) =>
  (await rows).map(({ userId }) => userId);
const schema = z.object({ tenantId: z.string() });
const access = { roles: ["Admin"] };
const plainMembers = defineFeature("plain-members", (r) => {
  r.queryHandler({
    name: "memberIds",
    schema,
    access,
    handler: async (_query, ctx) => {
      seen = { hasSystemDb: ctx.systemDb !== undefined, dbMode: ctx.db.mode };
      return memberIds(selectMany(ctx.db, tenantMembershipsTable, {}));
    },
  });
});
const systemMembers = defineFeature("system-members", (r) => {
  r.systemScope();
  r.queryHandler({
    name: "memberIds",
    schema,
    access,
    handler: async ({ payload: { tenantId } }, ctx) => {
      let dbUnsafeRawThrew = false;
      try {
        ctx.db.unsafeRawAllTenants();
      } catch {
        dbUnsafeRawThrew = true;
      }
      const runner = ctx.systemDb?.unsafeRaw(
        "test: systemScope handler grants ctx.systemDb.unsafeRaw",
      );
      const own = await selectMany<{ tenantId: string }>(ctx.db, tenantMembershipsTable, {});
      seen = {
        systemDbUnsafeRawWorked: runner !== undefined,
        dbUnsafeRawThrew,
        dbReadTenantIds: [...new Set(own.map((row) => row.tenantId))],
      };
      return runner ? memberIds(selectMany(runner, tenantMembershipsTable, { tenantId })) : [];
    },
  });
});

const pushTransport = createInMemoryPushTransport();
const resolvedAddresses: string[] = [];
const suite = deliverySuite({
  jobs: "none",
  resolveEmail: async (userId) => {
    resolvedAddresses.push(userId);
    return mailAddressOf(userId);
  },
  features: [
    createChannelPushFeature({
      transport: pushTransport,
      resolveToken: async (userId) => `push-token-${userId}`,
    }),
    appFeature,
    ticketFeature,
    plainMembers,
    systemMembers,
  ],
  service: ({ redis }) => ({
    tenantUserIdsQuery: TenantQueries.resolveUserIds,
    rateLimit: { redis, maxPerHour: MAX_PER_HOUR, keyPrefix: "fan-out:rate" },
  }),
});
const { stack, send, logOf, mailsTo, transport, settings } = suite;

/** Who got a live event for the app, once per event, in every tenant of the running test. */
let live: unknown[] = [];
const liveRecipients = () => [...live].sort();
beforeEach(() => {
  live = [];
});

async function member(): Promise<Account> {
  const person = await suite.member();
  stack.sseBroker.addClient(
    tenantChannel(person.tenantId),
    ({ type, data: event }) => {
      if (type === "channel-in-app:event:delivered") live.push(event["userId"]);
    },
    () => {},
  );
  return person;
}
const colleague = ({ tenantId }: Account) => suite.member(undefined, { tenantId });
const data = { title: "T", body: "B" };

/** A handler of the app notifies `to` in the tenant of `sender`. */
const notifyFromHandler = (sender: Account, type: string, to: z.infer<typeof recipients>) =>
  stack.http.writeOk("app:write:notify", { type, to, title: "New order", body: "#42" }, sender);

const inboxOf = async (person: Account) =>
  (await stack.http.queryOk<{ rows: Row[] }>(InAppQueries.inbox, {}, person)).rows;
const unreadCount = async (person: Account) =>
  (await stack.http.queryOk<{ count: number }>(InAppQueries.unreadCount, {}, person)).count;
const idsOf = (...people: Account[]) => people.map(({ id }) => id).sort();

/** "email sent", "inApp sent" and "push sent" for `people` recipients. */
const allSentTo = (people: number) =>
  ["email sent", "inApp sent", "push sent"].flatMap((row) => Array(people).fill(row));

/** The delivery service of an app that wires it with only these options. */
const serviceWith = (options: Partial<Parameters<typeof createDeliveryService>[0]>) =>
  createDeliveryService({
    db: stack.db,
    registry: stack.registry,
    channels: collectChannels(stack.registry),
    ...options,
  });

describe("a handler calls ctx.notify()", () => {
  test("one person: inbox, live event, mail, push and three log rows", async () => {
    const person = await member();
    await notifyFromHandler(person, ORDER, person.id);
    expect(await inboxOf(person)).toMatchObject([
      { title: "New order", body: "#42", isRead: false },
    ]);
    expect(liveRecipients()).toEqual([person.id]);
    expect(mailsTo(person)).toHaveLength(1);
    const pushes = pushTransport.sent.filter((push) => push.token === `push-token-${person.id}`);
    expect(pushes).toMatchObject([{ title: "New order" }]);
    expect(await logOf(person.tenantId, { notificationType: ORDER })).toEqual(allSentTo(1));
  });

  test("the inbox: only one's own messages, read one by one or all at once", async () => {
    const person = await member();
    const other = await colleague(person);
    await notifyFromHandler(person, ORDER, person.id);
    const [message] = await inboxOf(person);
    expect(await unreadCount(person)).toBe(1);
    expect(await inboxOf(other)).toEqual([]);
    const byAnother = await stack.http.writeErr(
      InAppHandlers.markRead,
      { id: message?.["id"] },
      other,
    );
    expect(byAnother.code).toBe("not_found");
    expect(await unreadCount(person)).toBe(1);

    await stack.http.writeOk(InAppHandlers.markRead, { id: message?.["id"] }, person);
    const [read] = await inboxOf(person);
    expect(read?.["isRead"]).toBe(true);
    expect(typeof read?.["readAt"]).toBe("string");
    expect(await unreadCount(person)).toBe(0);

    await notifyFromHandler(person, ORDER, person.id);
    const markAll = () => stack.http.writeOk(InAppHandlers.markAllRead, {}, person);
    expect(await markAll()).toMatchObject({ marked: 1 });
    expect(await unreadCount(person)).toBe(0);
  });

  test("several people: each gets it on every channel; the log has all, newest first", async () => {
    const person = await member();
    const other = await colleague(person);
    await notifyFromHandler(person, ORDER, person.id);
    live = [];
    await notifyFromHandler(person, "app:notify:announcement", [person.id, other.id]);
    expect(await inboxOf(other)).toHaveLength(1);
    expect(await inboxOf(person)).toHaveLength(2);
    expect(liveRecipients()).toEqual(idsOf(person, other));
    expect(await logOf(person.tenantId, { notificationType: "app:notify:announcement" })).toEqual(
      allSentTo(2),
    );
    const log = await stack.http.queryOk<{ rows: { type: string }[] }>(
      DeliveryQueries.log,
      { limit: 100 },
      adminOf(person),
    );
    expect(log.rows.map((row) => row.type)).toEqual([
      ...Array(6).fill("app:notify:announcement"),
      ...Array(3).fill(ORDER),
    ]);
  });

  test("a channel switched off by the person stores nothing and raises no event", async () => {
    const person = await member();
    const preference = { notificationType: ORDER, channel: "inApp", enabled: false };
    await stack.http.writeOk("delivery:write:set-preference", preference, person);
    const stored = await stack.http.queryOk<{ rows: Row[] }>(
      DeliveryQueries.preferences,
      {},
      person,
    );
    expect(stored.rows).toMatchObject([preference]);
    await notifyFromHandler(person, ORDER, person.id);
    expect(await inboxOf(person)).toEqual([]);
    expect(liveRecipients()).toStrictEqual([]);
    expect(await logOf(person.tenantId)).toEqual([
      "email sent",
      "inApp skipped:preference_disabled",
      "push sent",
    ]);
    await send(person.tenantId, ORDER, { to: person.id, data, priority: "critical" });
    expect(await inboxOf(person)).toMatchObject([data]);
    expect(liveRecipients()).toEqual([person.id]);
  });
});

describe("declared notifications of a CRUD handler", () => {
  const createTicket = (creator: Account, ticket: { title: string; assigneeId?: string }) =>
    stack.http.writeOk("tickets:write:ticket:create", ticket, creator);

  test("one create fires both, each with the words of its channel", async () => {
    ticketAdmin = await member();
    const assignee = await colleague(ticketAdmin);
    const { tenantId } = ticketAdmin;
    await createTicket(ticketAdmin, { title: "Server down", assigneeId: assignee.id });

    expect(await inboxOf(assignee)).toMatchObject([
      { title: "Neues Ticket", body: 'Ticket "Server down" wurde dir zugewiesen' },
    ]);
    expect(await inboxOf(ticketAdmin)).toMatchObject([{ title: "Ticket erstellt" }]);
    expect(liveRecipients()).toEqual(idsOf(assignee, ticketAdmin));
    const [mail, ...others] = mailsTo(assignee);
    expect(others).toEqual([]);
    expect(mail?.subject).toMatch(/Ticket #[0-9a-f-]+ zugewiesen/);
    // The document comes from the renderer, everything else from the template.
    for (const part of [
      "<!doctype html>",
      "</html>",
      "Neues Ticket",
      "Server down",
      "Ticket oeffnen",
      "/tickets/",
      "Kumiko Notifications",
    ]) {
      expect(mail?.html).toContain(part);
    }
    expect(await logOf(tenantId, { notificationType: ASSIGNED })).toEqual(allSentTo(1));
    expect(await logOf(tenantId, { notificationType: CREATED })).toEqual(allSentTo(1));
    const [row] = await suite.attemptsOf(assignee, ASSIGNED);
    expect(row?.recipientAddress).toBe(`${assignee.id[0]}***@mail.test`);
  });

  test("a recipient of null skips only that notification", async () => {
    ticketAdmin = await member();
    await createTicket(ticketAdmin, { title: "Docs update" });
    expect(liveRecipients()).toEqual([ticketAdmin.id]);
    const { tenantId } = ticketAdmin;
    expect(await logOf(tenantId, { notificationType: ASSIGNED })).toEqual([]);
    expect(await logOf(tenantId, { notificationType: CREATED })).toEqual(allSentTo(1));
  });
});

describe("to everyone in a tenant", () => {
  async function team() {
    const person = await member();
    const people = [person, await colleague(person), await colleague(person)] as const;
    const outsider = await member();
    return { person, tenantId: person.tenantId, everyone: idsOf(...people), outsider };
  }
  const recipientsOf = async (tenantId: TenantId) => {
    const rows = await selectMany<{ recipientId: string }>(stack.db, deliveryAttemptsTable, {
      tenantId,
      channel: "inApp",
    });
    return rows.map((row) => row.recipientId).sort();
  };

  test("every member on every channel, and nobody else", async () => {
    const { person, tenantId, everyone, outsider } = await team();
    await notifyFromHandler(person, ALERT, { tenant: tenantId });
    expect(liveRecipients()).toEqual(everyone);
    expect(await recipientsOf(tenantId)).toEqual(everyone);
    expect(await inboxOf(outsider)).toEqual([]);
    expect(await logOf(tenantId)).toEqual(allSentTo(3));
  });

  test.each([
    ["plain-members", () => ({ hasSystemDb: false, dbMode: "tenant" })],
    [
      "system-members",
      (tenantId: TenantId) => ({
        systemDbUnsafeRawWorked: true,
        dbUnsafeRawThrew: true,
        dbReadTenantIds: [tenantId],
      }),
    ],
  ])("the query of %s names the members with the rights of its feature", async (name, rights) => {
    const { person, tenantId, everyone } = await team();
    await serviceWith({ tenantUserIdsQuery: `${name}:query:member-ids` }).notify(
      ALERT,
      { to: { tenant: tenantId }, data },
      colleagueOf(person, ["Admin"]),
      tenantId,
    );
    expect(seen).toEqual(rights(tenantId));
    expect(await recipientsOf(tenantId)).toEqual(everyone);
  });

  test("reading the members across tenants is reported to the audit", async () => {
    const recorded: EscapeHatchUseEvent[] = [];
    const person = await member();
    const { tenantId } = person;
    await serviceWith({
      tenantUserIdsQuery: TenantQueries.resolveUserIds,
      escapeHatchAuditSink: async (event) => {
        recorded.push(event);
      },
    }).notify(ALERT, { to: { tenant: tenantId }, data }, adminOf(person), tenantId);
    expect(recorded.find((event) => event.kind === "acknowledge-cross-tenant")).toMatchObject({
      handler: TenantQueries.resolveUserIds,
      tenantId,
    });
  });

  test("another tenant than the caller's is refused and leaves no attempt", async () => {
    const { tenantId } = await team();
    const sent = send(await storedTenant(stack), ALERT, { to: { tenant: tenantId }, data });
    await expect(sent).rejects.toMatchObject({
      details: { reason: FrameworkReasons.notifyForeignTenantBroadcast },
    });
    expect(await logOf(tenantId)).toEqual([]);
  });
});

describe("limits, failures and stopped channels", () => {
  const rateKey = (tenantId: TenantId) => `fan-out:rate:${tenantId}:email`;
  const onlyMail = (outcome: string) => [`email ${outcome}`, "inApp sent", "push sent"];

  test("over the hourly limit the mail is skipped, the app still gets it", async () => {
    const person = await member();
    await stack.redis.redis.set(rateKey(person.tenantId), String(MAX_PER_HOUR), "EX", 3600);
    await notifyFromHandler(person, ORDER, person.id);
    expect(await logOf(person.tenantId)).toEqual(onlyMail("skipped:rate_limited"));
    expect(mailsTo(person)).toEqual([]);
    expect(liveRecipients()).toEqual([person.id]);
  });

  test("250 sends at once: exactly the limit goes out, the counter does not drift", async () => {
    const tenantId = await storedTenant(stack);
    await Promise.all(
      Array.from({ length: 250 }, (_, index) =>
        send(tenantId, "app:notify:race", { route: { email: `race-${index}@test.com` }, data }),
      ),
    );
    // A count and a separate rollback would send more, or take back sends that were allowed.
    const raced = transport.sent.filter((mail) => mail.to.startsWith("race-"));
    expect(raced).toHaveLength(MAX_PER_HOUR);
    expect(await stack.redis.redis.get(rateKey(tenantId))).toBe(String(MAX_PER_HOUR));
  });

  test("a failing mail is logged as a code, the app still gets it", async () => {
    const person = await member();
    transport.failNext = { message: "smtp_timeout_simulated" };
    await notifyFromHandler(person, ORDER, person.id);
    expect(mailsTo(person)).toEqual([]);
    expect(await logOf(person.tenantId)).toEqual(onlyMail("failed:send_failed"));
    expect(liveRecipients()).toEqual([person.id]);
  });

  test("a failing mail to one person does not block the other", async () => {
    const person = await member();
    const other = await colleague(person);
    transport.failNext = { message: "smtp_transient" };
    await notifyFromHandler(person, ORDER, [person.id, other.id]);
    expect([...mailsTo(person), ...mailsTo(other)]).toHaveLength(1);
    expect(await logOf(person.tenantId, { channel: "email" })).toEqual([
      "email failed:send_failed",
      "email sent",
    ]);
  });

  test("a stopped channel is skipped before any address is looked up", async () => {
    const person = await member();
    const other = await colleague(person);
    settings.mailStopped = true;
    resolvedAddresses.length = 0;
    await notifyFromHandler(person, ORDER, [person.id, other.id]);
    expect(resolvedAddresses).toEqual([]);
    expect(await logOf(person.tenantId, { recipientId: person.id })).toEqual(
      onlyMail("skipped:channel_disabled"),
    );
    expect(liveRecipients()).toEqual(idsOf(person, other));
  });
});

describe("idempotency key", () => {
  test("the same key sends once and logs the duplicate, another key sends again", async () => {
    const person = await member();
    const sendKeyed = (title: string, idempotencyKey: string) =>
      send(person.tenantId, ORDER, { to: person.id, data: { ...data, title }, idempotencyKey });
    const key = crypto.randomUUID();
    await sendKeyed("First", key);
    await sendKeyed("Second (ignored)", key);
    expect(mailsTo(person).map((mail) => mail.subject)).toEqual(["First"]);
    const duplicates = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, {
      tenantId: person.tenantId,
      error: "duplicate_idempotency_key",
    });
    expect(duplicates).toHaveLength(1);
    await sendKeyed("Third", crypto.randomUUID());
    expect(mailsTo(person).map((mail) => mail.subject)).toEqual(["First", "Third"]);
  });

  test("without Redis it is refused, not silently ignored", async () => {
    const { id, tenantId } = await member();
    const message = { to: id, data, idempotencyKey: "key-without-redis" };
    const sent = serviceWith({}).notify(PROMO, message, adminOf({ tenantId }), tenantId);
    await expect(sent).rejects.toThrow(/idempotencyRedis/);
  });
});
