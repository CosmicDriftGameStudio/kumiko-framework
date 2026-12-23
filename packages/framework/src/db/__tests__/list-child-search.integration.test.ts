// A list search on the parent also matches through child rows (hasMany searchable: true), but only
// through children the viewer may read whose detail handler admits them, with every searchable
// child field readable by them.

import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import {
  defineEntityQueryHandler,
  defineEntityWriteHandler,
} from "../../engine/entity-handlers.ts";
import {
  createEntity,
  createReferenceField,
  createTextField,
  defineFeature,
  from,
} from "../../engine/index.ts";
import type { SessionUser } from "../../engine/types/index.ts";
import { createTestUser, TestUsers, testTenantId } from "../../seeding/seed-users.ts";

const TEXT = { personal: false, reason: "test_fixture" } as const;
const SEARCHABLE = { ...TEXT, required: true, searchable: true } as const;
const ticketRef = createReferenceField({ entity: "ticket", ...TEXT });

const ticketEntity = createEntity({
  name: "ticket",
  table: "read_helpdesk_tickets",
  fields: { subject: createTextField(SEARCHABLE) },
});

const replyEntity = createEntity({
  name: "reply",
  table: "read_helpdesk_replies",
  fields: {
    ticketId: ticketRef,
    authorId: createTextField({ ...TEXT, required: true }),
    body: createTextField(SEARCHABLE),
  },
  access: {
    read: { Admin: "all", Agent: from("user:id", "authorId") },
    write: { Admin: "all" },
  },
});

const secretReplyEntity = createEntity({
  name: "secretReply",
  table: "read_helpdesk_secret_replies",
  fields: {
    ticketId: ticketRef,
    body: createTextField({ ...SEARCHABLE, access: { read: { Admin: "all" } } }),
  },
});

const noteEntity = (name: string, table: string) =>
  createEntity({
    name,
    table,
    fields: { ticketId: ticketRef, body: createTextField(SEARCHABLE) },
  });
const internalNoteEntity = noteEntity("internalNote", "read_helpdesk_internal_notes");
const draftNoteEntity = noteEntity("draftNote", "read_helpdesk_draft_notes");

const helpdeskFeature = defineFeature("helpdesk", (r) => {
  const ticket = r.entity(ticketEntity);
  const access = { access: { roles: ["Admin", "Agent"] } };
  const adminOnly = { access: { roles: ["Admin"] } };
  r.writeHandler(defineEntityWriteHandler("ticket:create", ticketEntity, adminOnly));
  r.queryHandler(defineEntityQueryHandler("ticket:list", ticketEntity, access));
  for (const [relation, child] of [
    ["replies", replyEntity],
    ["secretReplies", secretReplyEntity],
    ["internalNotes", internalNoteEntity],
    ["draftNotes", draftNoteEntity],
  ] as const) {
    r.entity(child);
    r.relation({
      entity: ticket,
      name: relation,
      type: "hasMany",
      target: child.name,
      foreignKey: "ticketId",
      searchable: true,
    });
    r.writeHandler(defineEntityWriteHandler(`${child.name}:create`, child, adminOnly));
  }
  r.queryHandler(defineEntityQueryHandler("reply:detail", replyEntity, access));
  r.queryHandler(defineEntityQueryHandler("secretReply:detail", secretReplyEntity, access));
  r.queryHandler(defineEntityQueryHandler("internalNote:detail", internalNoteEntity, adminOnly));
  r.queryHandler(defineEntityQueryHandler("draftNote:list", draftNoteEntity, access));
});

const tenant = testTenantId(1);
const admin: SessionUser = { ...TestUsers.admin, tenantId: tenant };
const agentA = mkAgent(1);
const agentB = mkAgent(2);

function mkAgent(n: number): SessionUser {
  return createTestUser({
    id: `44444444-0000-4000-8000-00000000000${n}`,
    tenantId: tenant,
    roles: ["Agent"],
  });
}

const stack = setupTestStackForSuite(() => ({ features: [helpdeskFeature] }));

async function createTicket(subject: string): Promise<string> {
  return (
    await stack.http.writeOk<{ id: string }>("helpdesk:write:ticket:create", { subject }, admin)
  ).id;
}

async function createChild(child: string, payload: object): Promise<void> {
  await stack.http.writeOk(`helpdesk:write:${child}:create`, payload, admin);
}

type ListResult = { rows: Array<Record<string, unknown>>; total?: number };

async function search(user: SessionUser, term: string, extra: object = {}): Promise<ListResult> {
  await stack.eventDispatcher?.runOnce();
  return stack.http.queryOk<ListResult>(
    "helpdesk:query:ticket:list",
    { search: term, ...extra },
    user,
  );
}

const hitIds = async (user: SessionUser, term: string) =>
  (await search(user, term)).rows.map((row) => row["id"]);

describe("list search through child rows", () => {
  test("admin finds a ticket through its reply although the subject does not match", async () => {
    const ticketId = await createTicket("Printer broken");
    await createChild("reply", {
      ticketId,
      authorId: agentA.id,
      body: "mentions the zebra stripe",
    });
    expect(await hitIds(admin, "zebra")).toEqual([ticketId]);
  });

  test("an agent does not find a ticket through another agent's reply", async () => {
    const ticketId = await createTicket("Login problem");
    await createChild("reply", { ticketId, authorId: agentB.id, body: "the walrus clue" });
    expect(await hitIds(agentA, "walrus")).toEqual([]);
    expect(await hitIds(agentB, "walrus")).toEqual([ticketId]);
  });

  test.each([
    ["whose searchable field it may not read", "secret-reply", "narwhal", "Invoice question"],
    ["whose detail handler does not admit its role", "internal-note", "ocelot", "Shipping delay"],
  ])("an agent gets no hit through a child %s", async (_name, child, term, subject) => {
    const ticketId = await createTicket(subject);
    await createChild(child, { ticketId, body: `confidential ${term} note` });
    expect(await hitIds(agentA, term)).toEqual([]);
    expect(await hitIds(admin, term)).toEqual([ticketId]);
  });

  test("a child without a detail handler never matches, even with a list handler", async () => {
    const ticketId = await createTicket("Refund request");
    await createChild("draft-note", { ticketId, body: "axolotl draft" });
    expect(await hitIds(admin, "axolotl")).toEqual([]);
  });

  test("paging stays exact: limit 2 returns two rows with total 3", async () => {
    for (const subject of ["Ticket one", "Ticket two", "Ticket three"]) {
      const ticketId = await createTicket(subject);
      await createChild("reply", { ticketId, authorId: agentA.id, body: "shared quokka remark" });
    }
    const result = await search(admin, "quokka", { limit: 2, totalCount: true });
    expect(result.rows).toHaveLength(2);
    expect(result.total).toBe(3);
  });
});
