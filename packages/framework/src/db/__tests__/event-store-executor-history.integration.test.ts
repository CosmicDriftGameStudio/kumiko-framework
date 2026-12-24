// Named entity verbs (`verbs` + update({ verb })) and what the executor reads back from the log:
// history of one row and listAsOf for a past instant. All through real handlers over HTTP.

import { describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { parseTenantId } from "@cosmicdrift/kumiko-types/identifiers";
import * as z from "zod";
import { InMemoryKmsAdapter, PII_ERASED_SENTINEL } from "../../crypto/index.ts";
import {
  createEntity,
  createSelectField,
  createTextField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { selectMany } from "../query.ts";
import { entityStore, plainText, requiredText, written } from "./db-stage.ts";

const ticketEntity = createEntity({
  name: "ticket",
  fields: {
    title: requiredText,
    status: createSelectField({ options: ["open", "closed", "archived"], default: "open" }),
    internalNote: createTextField({
      personal: false,
      reason: "test_fixture",
      access: { read: { Admin: "all" } },
    }),
    body: createTextField({ personal: { of: "authorId", whenAbsent: "tenant" }, find: "none" }),
    authorId: plainText,
  },
  transitions: { status: { open: ["closed", "archived"], closed: ["archived"] } },
  verbs: {
    archived: { transition: { field: "status", from: ["open", "closed"], to: "archived" } },
    flagged: {},
  },
});

const stack = setupTestStackForSuite(() => ({ features: [ticketFeature], systemHooks: [] }));
emptyStackBeforeEachTest(stack);
const kms = new InMemoryKmsAdapter();
const tickets = entityStore(stack, ticketEntity, { kms });

const ticketFeature = defineFeature("verbhist", (r) => {
  r.entity(ticketEntity);
  const openToAll = { reason: "test handler callable by any signed-in test user" };
  r.writeHandler({
    name: "ticket:verb",
    schema: z.object({ id: z.uuid(), verb: z.string(), changes: z.record(z.string(), z.string()) }),
    handler: ({ payload: { id, verb, changes }, user }, ctx) =>
      tickets.as(user, ctx.db).update({ id, changes }, { skipOptimisticLock: true, verb }),
    access: { roles: ["Admin"] },
  });
  r.queryHandler({
    name: "ticket:history",
    schema: z.object({ id: z.uuid(), tenantId: z.uuid().optional() }),
    handler: ({ payload: { id, tenantId }, user }, ctx) =>
      tickets
        .as(user, ctx.db)
        .history(
          { id },
          { streamTenantId: tenantId ? (parseTenantId(tenantId) ?? undefined) : undefined },
        ),
    access: { openToAll },
  });
  r.queryHandler({
    name: "ticket:as-of",
    schema: z.object({ asOf: z.iso.datetime(), ids: z.array(z.uuid()).optional() }),
    handler: ({ payload: { asOf, ids }, user }, ctx) =>
      tickets.as(user, ctx.db).listAsOf({ asOf: Temporal.Instant.from(asOf), ids }),
    access: { openToAll },
  });
});

type HistoryEntry = {
  readonly version: number;
  readonly at: string;
  readonly by: string;
  readonly verb: string;
  readonly changes: Record<string, unknown>;
};

const { admin, user: plainUser } = TestUsers;

const applyVerb = (id: string, verb: string, changes: Record<string, string> = {}) =>
  stack.http.write("verbhist:write:ticket:verb", { id, verb, changes }, admin);
async function flagAndArchive(id: string, internalNote: string) {
  expect((await applyVerb(id, "flagged", { internalNote })).status).toBe(200);
  expect((await applyVerb(id, "archived")).status).toBe(200);
}

const historyOf = (id: string, user: SessionUser = admin) =>
  stack.http.queryOk<HistoryEntry[] | null>("verbhist:query:ticket:history", { id }, user);

/** The tickets as they were when that event of `id` was stored. */
async function ticketsWhen(id: string, type: string, ids?: readonly string[]) {
  const [event] = await selectMany<{ createdAt: Temporal.Instant }>(stack.db, eventsTable, {
    aggregateId: id,
    type: `ticket.${type}`,
  });
  if (!event) throw new Error(`no ${type} event of ${id}`);
  return stack.http.queryOk<Record<string, unknown>[]>(
    "verbhist:query:ticket:as-of",
    { asOf: event.createdAt.toString(), ids },
    admin,
  );
}

describe("named entity verbs", () => {
  test("a verb with a transition stores <entity>.<verb> and sets field and version", async () => {
    const id = await tickets.add({ title: "Broken" });

    expect((await applyVerb(id, "archived")).status).toBe(200);

    expect(await tickets.events()).toMatchObject([
      { type: "ticket.created" },
      {
        type: "ticket.archived",
        payload: { changes: { status: "archived" }, previous: { status: "open" } },
      },
    ]);
    expect(await tickets.rows()).toMatchObject([{ id, status: "archived", version: 2 }]);
  });

  test("a second archive is an invalid transition and appends nothing", async () => {
    const id = await tickets.add({ title: "Broken" });
    await applyVerb(id, "archived");

    const second = await applyVerb(id, "archived");

    expect(second.status).toBe(422);
    expect(await second.text()).toContain("invalid_transition");
    expect(await tickets.events()).toHaveLength(2);
  });

  test("an undeclared verb is a server error", async () => {
    const id = await tickets.add({ title: "Broken" });
    expect((await applyVerb(id, "nope")).status).toBe(500);
  });

  test("a rebuild of the implicit projection reproduces the row", async () => {
    const id = await tickets.add({ title: "Broken" });
    await flagAndArchive(id, "check");
    const before = await tickets.rows();
    expect(before).toMatchObject([{ status: "archived", internalNote: "check", version: 3 }]);

    await rebuildProjection("verbhist:projection:ticket-entity", {
      db: stack.db,
      registry: stack.registry,
    });

    expect(await tickets.rows()).toEqual(before);
  });
});

describe("history", () => {
  test("lists lifecycle and verb events in stream order with author and time", async () => {
    const id = await tickets.add({ title: "Broken" });
    await flagAndArchive(id, "check");

    const history = (await historyOf(id)) ?? [];

    expect(history).toMatchObject([
      { verb: "created", version: 1, by: admin.id },
      { verb: "flagged", version: 2, by: admin.id, changes: { internalNote: "check" } },
      { verb: "archived", version: 3, by: admin.id },
    ]);
    const instants = history.map(({ at }) => Temporal.Instant.from(at).epochMilliseconds);
    expect(instants).toEqual(instants.toSorted((left, right) => left - right));
  });

  test("a field the reader may not see is missing", async () => {
    const id = await tickets.add({ title: "Broken" });
    await flagAndArchive(id, "secret");
    expect(JSON.stringify(await historyOf(id))).toContain("secret");

    const history = await historyOf(id, plainUser);

    expect(history?.map(({ verb }) => verb)).toEqual(["created", "flagged", "archived"]);
    expect(history?.[1]?.changes).not.toHaveProperty("internalNote");
    expect(JSON.stringify(history)).not.toContain("secret");
  });

  test("refuses a streamTenantId the db is not bound to", async () => {
    const id = await tickets.add({ title: "Broken" });
    const payload = { id, tenantId: testTenantId(2) };

    const error = await stack.http.queryErr("verbhist:query:ticket:history", payload, admin);

    expect(error.httpStatus).toBe(403);
  });

  test("an unknown id has none", async () => {
    expect(await historyOf(generateId())).toBeNull();
  });
});

describe("listAsOf", () => {
  test("folds a row up to the instant of an event", async () => {
    const id = await tickets.add({ title: "Broken" });
    await applyVerb(id, "archived");

    expect(await ticketsWhen(id, "created")).toMatchObject([{ id, status: "open" }]);
    expect(await ticketsWhen(id, "archived")).toMatchObject([{ id, status: "archived" }]);
  });

  test("a hard-deleted row is gone after its delete, even when named, but not before", async () => {
    const kept = await tickets.add({ title: "Kept" });
    const deleted = await tickets.add({ title: "Deleted" });
    await written(tickets.delete({ id: deleted }));

    expect(await ticketsWhen(deleted, "deleted")).toMatchObject([{ id: kept }]);
    expect(await ticketsWhen(deleted, "deleted", [kept, deleted])).toMatchObject([{ id: kept }]);
    expect(await ticketsWhen(deleted, "created", [deleted])).toMatchObject([{ id: deleted }]);
  });

  test("ids limits the rows, an empty list finds none, no list finds all", async () => {
    await tickets.add({ title: "A" });
    const second = await tickets.add({ title: "B" });
    const last = await tickets.add({ title: "C" });
    const titlesOf = async (ids?: readonly string[]) =>
      (await ticketsWhen(last, "created", ids)).map(({ title }) => title).sort();

    expect(await titlesOf([second, last])).toEqual(["B", "C"]);
    expect(await titlesOf([])).toStrictEqual([]);
    expect(await titlesOf()).toEqual(["A", "B", "C"]);
  });

  test("text of an erased author reads as erased, another author's stays readable", async () => {
    const [erasedAuthor, keptAuthor] = [generateId(), generateId()];
    const erased = await tickets.add({ title: "Plan", body: "first", authorId: erasedAuthor });
    const kept = await tickets.add({ title: "Kept", body: "still here", authorId: keptAuthor });
    const bodies = async () =>
      Object.fromEntries(
        (await ticketsWhen(kept, "created", [erased, kept])).map(({ title, body }) => [
          title,
          body,
        ]),
      );
    expect(await bodies()).toEqual({ Plan: "first", Kept: "still here" });

    await kms.eraseKey({ kind: "user", userId: erasedAuthor });

    expect(await bodies()).toEqual({ Plan: PII_ERASED_SENTINEL, Kept: "still here" });
  });
});
