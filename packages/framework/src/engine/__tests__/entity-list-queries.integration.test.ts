// The generated list over HTTP: which fields it answers with, in which order, and which rows
// a filter keeps. All tests only read the rows seeded once below.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  seedRowsViaEventStore,
  setupTestStackForSuite,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import { entityOverHttp } from "../../__tests__/framework-stage.ts";
import { Routes } from "../../api/api-constants.ts";
import { plainText, requiredText } from "../../db/__tests__/db-stage.ts";
import { deriveEntityTableMeta } from "../../db/entity-table-meta.ts";
import { asRawClient, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  createEntity,
  createLongTextField,
  createMoneyField,
  createMultiSelectField,
  createReferenceField,
  createTextField,
  createTimestampField,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineFeature,
} from "../index.ts";
import { translate } from "./boot-fixtures.ts";

const testFixture = { personal: false, reason: "test_fixture" } as const;
const { admin } = TestUsers;
const { tenantId } = admin;
const access = { roles: ["Admin"] };

const noteFields = {
  title: createTextField({ ...testFixture, required: true, sortable: true }),
  body: createLongTextField(testFixture),
  price: createMoneyField(),
};
const noteEntity = createEntity({ name: "note", fields: noteFields });
const briefEntity = createEntity({ name: "brief", fields: noteFields });
const leadEntity = createEntity({
  name: "lead",
  fields: {
    name: requiredText,
    receivedAt: createTimestampField({ sortable: true, sortNulls: "last" }),
    seenAt: createTimestampField({ sortable: true }),
    firstSeenAt: createTimestampField({ sortable: true, sortNulls: "first" }),
  },
});
const burstEntity = createEntity({ name: "burst", fields: { name: requiredText } });
const personEntity = createEntity({ name: "person", fields: { name: requiredText } });
const personReference = { ...testFixture, entity: "people:person", labelField: "name" };
const ticketEntity = createEntity({
  name: "ticket",
  fields: {
    note: plainText,
    ownerId: createReferenceField({ ...personReference, sortable: true }),
    plainOwnerId: createReferenceField(personReference),
    watcherIds: createReferenceField({ ...personReference, multiple: true }),
  },
});
const machineEntity = createEntity({
  name: "machine",
  fields: {
    name: requiredText,
    status: createTextField({ ...testFixture, required: true, filterable: true }),
    tags: createMultiSelectField({ options: ["vip", "urgent", "loaner"], filterable: true }),
  },
});
const listingEntity = createEntity({ name: "listing", fields: { title: requiredText } });
const offerEntity = createEntity({
  name: "offer",
  fields: {
    listingId: createReferenceField({ ...testFixture, entity: "listing", required: true }),
    bidder: requiredText,
    amount: createMoneyField({ required: true }),
  },
});

const peopleFeature = defineFeature("people", (r) => {
  r.entity(personEntity);
});
const listsFeature = defineFeature("lists", (r) => {
  r.requires({ features: ["people"] });
  for (const entity of [
    noteEntity,
    leadEntity,
    burstEntity,
    ticketEntity,
    machineEntity,
    listingEntity,
    offerEntity,
  ]) {
    r.crud(entity, { write: { access }, read: { access } });
  }
  r.entity(briefEntity);
  r.queryHandler(
    defineEntityListHandler("brief", briefEntity, { access, excludeFields: ["body"] }),
  );
  r.queryHandler(defineEntityDetailHandler("brief", briefEntity, { access }));
  r.screen({
    id: "machine-list",
    type: "projectionList",
    query: "lists:query:machine:list",
    columns: ["name", "status"],
    filter: { field: "status", op: "eq", value: "active" },
  });
  translate(r, "screen:machine-list.title");
  r.screen({
    id: "listing-detail",
    type: "projectionDetail",
    query: "lists:query:listing:detail",
    layout: {
      sections: [
        {
          id: "offers",
          kind: "relatedList",
          title: "Offers",
          query: "lists:query:offer:list",
          entity: "offer",
          parentFilter: { field: "listingId" },
          pageSize: 3,
          columns: [
            "bidder",
            { field: "amount", sortable: true },
            { field: "listingId", sortable: true },
          ],
        },
      ],
    },
  });
});

const stack = setupTestStackForSuite(() => ({ features: [peopleFeature, listsFeature] }));

type Values = Record<string, unknown>;
type Page = { readonly rows: readonly Values[]; readonly nextCursor: string | null };

const list = (entity: string, payload: Values = {}) =>
  stack.http.queryOk<Page>(`lists:query:${entity}:list`, payload, admin);

/** `column` of the rows of every page, followed by cursor until there is none. */
async function pages(entity: string, column: string, payload: Values): Promise<unknown[][]> {
  const read: unknown[][] = [];
  let cursor: string | undefined;
  do {
    const { rows, nextCursor } = await list(entity, { ...payload, cursor });
    read.push(rows.map((row) => row[column]));
    cursor = nextCursor ?? undefined;
    // A cursor that runs in circles fails the comparison instead of hanging the run.
  } while (cursor !== undefined && read.length < 100);
  return read;
}

const seed = (entity: Parameters<typeof buildEntityTable>[0], rows: readonly Values[]) =>
  seedRowsViaEventStore(
    stack.db,
    buildEntityTable(entity),
    rows.map((row) => ({ tenantId, ...row })),
  );

// Rows seeded one after the other can share an inserted_at; then the id decides their order.
async function seedMinutesApart(entity: Parameters<typeof seed>[0], rows: readonly Values[]) {
  await seed(entity, rows);
  const firstInsert = Temporal.Instant.from("2026-01-01T00:00:00Z");
  for (const [minutes, { id }] of rows.entries()) {
    await updateRows(
      stack.db,
      buildEntityTable(entity),
      { insertedAt: firstInsert.add({ minutes }) },
      { id },
      { projectionOnly: "the executor stamps inserted_at, no event carries it" },
    );
  }
}

const machineMeta = deriveEntityTableMeta(machineEntity);
const NOTE_BODY = "long text ".repeat(50);

// Ids, labels and owners give three different orders of the tickets.
const MIKE = "11111111-1111-4111-8111-111111111111";
const ALPHA = "22222222-2222-4222-8222-222222222222";
const ZULU = "33333333-3333-4333-8333-333333333333";
const ticket = (note: string, ownerId: string, watcherIds: readonly string[]) => ({
  id: MIKE.replaceAll("1", note),
  note,
  ownerId,
  plainOwnerId: ownerId,
  watcherIds,
});

const lead = (name: string, idDigit: number, at?: string) => ({
  id: `${idDigit}0000000-0000-4000-8000-000000000000`,
  name,
  receivedAt: at,
  seenAt: at,
  firstSeenAt: at,
});

const LISTING = "0b6c3f9e-5d1a-4c47-9e0a-2f1d7c4b8a10";
const OTHER_LISTING = "7d2e8a41-1f3b-4b6c-8d9e-0a5c2b7f3e21";
const offer = (id: string, bidder: string, amount: number, listingId = LISTING) => ({
  id,
  bidder,
  amount: { amount, currency: "EUR" },
  listingId,
});

beforeAll(async () => {
  const notes = ["a", "b", "c"].map((title, index) => ({
    title,
    body: NOTE_BODY,
    price: { amount: 100 * index, currency: "EUR" },
  }));
  await seed(noteEntity, notes);
  await seed(briefEntity, notes);
  await seedMinutesApart(leadEntity, [
    lead("manual-1", 9),
    lead("old", 5, "2026-01-01T00:00:00Z"),
    lead("manual-2", 1),
    lead("new", 7, "2026-03-01T00:00:00Z"),
    lead("mid", 3, "2026-02-01T00:00:00Z"),
  ]);
  await seed(personEntity, [
    { id: MIKE, name: "Mike" },
    { id: ALPHA, name: "Alpha" },
    { id: ZULU, name: "Zulu" },
  ]);
  await seed(ticketEntity, [
    ticket("a", ZULU, [MIKE, ALPHA]),
    ticket("b", MIKE, [ALPHA]),
    ticket("c", ALPHA, []),
  ]);
  await seed(machineEntity, [
    { name: "Drill", status: "active", tags: ["vip", "urgent"] },
    { name: "Ladder", status: "active", tags: ["loaner"] },
    { name: "Relic", status: "inactive", tags: [] },
    { name: "Saw", status: "inactive", tags: [] },
  ]);
  // Legacy/hand-migrated tables can hold NULL even though the generated DDL is NOT NULL.
  await asRawClient(stack.db).unsafe(
    `ALTER TABLE "${machineMeta.tableName}" ALTER COLUMN "tags" DROP NOT NULL`,
  );
  await updateRows(
    stack.db,
    buildEntityTable(machineEntity),
    { tags: null },
    { name: "Relic" },
    { projectionOnly: "legacy row with NULL in a column no event can set to NULL" },
  );
  await seed(listingEntity, [
    { id: LISTING, title: "Altbauwohnung Lindenstraße 12" },
    { id: OTHER_LISTING, title: "Reihenhaus Am Mühlbach 3" },
  ]);
  // In descending id order: random ids say nothing about the order the offers came in.
  await seedMinutesApart(offerEntity, [
    offer("f3a91c2e-8b47-4d15-9c6a-1e2f3a4b5c61", "Hofmann", 412000),
    offer("d81b5e7a-2c94-4f36-8a1d-6b7c8d9e0f12", "Yilmaz", 389500),
    offer("b4c27f19-6e3a-4d58-9b0c-3d4e5f6a7b83", "Schneider", 455000),
    offer("92e6d3b8-4a71-4c29-8e5f-7a8b9c0d1e24", "Nowak", 401250),
    offer("6f1a8c4d-9b25-4e63-a7d0-5e6f7a8b9c35", "Rossi", 398000),
    offer("2a7e9b5c-3d16-4f84-b2c9-8d9e0f1a2b46", "Fischer", 470000),
    offer("1a7e9b5c-3d16-4f84-b2c9-8d9e0f1a2b47", "Wagner", 1000, OTHER_LISTING),
  ]);
});

describe("the fields of a row", () => {
  test("`fields` leaves id, version and the named ones, unchanged", async () => {
    const { rows: full } = await list("note", { sort: "title" });
    expect(full).toHaveLength(3);
    expect(full[0]).toHaveProperty("body", NOTE_BODY);
    const { rows } = await list("note", { sort: "title", fields: ["title", "price"] });
    expect(rows).toEqual(
      full.map(({ id, version, title, price }) => ({ id, version, title, price })),
    );
  });

  test("`excludeFields` leaves everything a detail has but the excluded one", async () => {
    const { rows } = await list("brief", { sort: "title" });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const detail = await entityOverHttp(stack, "lists", "brief").detail(String(row["id"]));
      expect(row).not.toHaveProperty("body");
      expect(detail).toEqual({ ...row, body: NOTE_BODY });
    }
  });

  test.each([
    ["a sort column that is not selected", "note", { fields: ["price"] }],
    ["an excluded field", "brief", {}],
  ])("the cursor works with %s", async (_what, entity, payload) => {
    const { rows } = await list(entity, { sort: "title" });
    const expected = rows.map((row) => [row["id"]]);
    const paged = await pages(entity, "id", { ...payload, sort: "title", limit: 1 });
    expect(rows.map((row) => row["title"])).toEqual(["a", "b", "c"]);
    // A full last page still carries a cursor.
    expect(paged).toEqual([...expected, []]);
  });

  test.each([
    ["an unknown field", "note", "nope", "400 validation_error"],
    ["an excluded field", "brief", "body", "400 validation_error"],
    ["the same field where it is not excluded", "note", "body", "200"],
  ])("selecting %s", async (_what, entity, field, outcome) => {
    const lists = entityOverHttp(stack, "lists", entity);
    expect(await lists.listOutcome({ fields: [field] })).toBe(outcome);
  });

  test("excluding an unknown field fails at definition", () => {
    expect(() =>
      defineEntityListHandler("brief", briefEntity, { access, excludeFields: ["nope"] }),
    ).toThrow(/excludeFields names unknown field "nope"/);
  });
});

describe("the order of the rows", () => {
  // Rows without a value tie; the id decides, so manual-2 is always before manual-1.
  test.each([
    ["last", "receivedAt", "desc", [["new", "mid"], ["old", "manual-2"], ["manual-1"]]],
    ["last", "receivedAt", "asc", [["old", "mid"], ["new", "manual-2"], ["manual-1"]]],
    ["first by default", "seenAt", "desc", [["manual-2", "manual-1"], ["new", "mid"], ["old"]]],
    ["first", "firstSeenAt", "asc", [["manual-2", "manual-1"], ["old", "mid"], ["new"]]],
  ])("rows without a value come %s by %s %s", async (_where, sort, sortDirection, names) => {
    expect(await pages("lead", "name", { limit: 2, sort, sortDirection })).toEqual(names);
  });

  test("by insertedAt the newest row comes first", async () => {
    const names = await pages("lead", "name", {
      limit: 2,
      sort: "insertedAt",
      sortDirection: "desc",
    });
    expect(names).toEqual([["mid", "new"], ["manual-2", "old"], ["manual-1"]]);
  });

  // Rows created in one burst share inserted_at values; a cursor that dropped precision would
  // skip or repeat rows at those ties.
  test("the insertedAt cursor visits every row of a burst once", async () => {
    const bursts = entityOverHttp(stack, "lists", "burst");
    await Promise.all(
      Array.from({ length: 40 }, (_, index) => bursts.create({ name: `burst-${index}` })),
    );
    const newestFirst = { sort: "insertedAt", sortDirection: "desc" };
    // The single query is the reference: the column keeps microseconds, the response milliseconds
    // without trailing zeros ("…03.06Z"), so neither a text sort nor an id tie-break in the test
    // matches the database order.
    const { rows } = await list("burst", { ...newestFirst, limit: 200 });
    const instants = rows.map((row) => Date.parse(String(row["insertedAt"])));
    expect(instants).toEqual([...instants].sort((a, b) => b - a));
    const ids = rows.map((row) => row["id"]);
    expect(new Set(ids).size).toBe(40);
    expect((await pages("burst", "id", { ...newestFirst, limit: 1 })).flat()).toEqual(ids);
  });

  // Catches a wrong bare-vs-qualified entity name for a reference into another feature.
  test.each([
    ["a sortable reference sorts by the label of its target", "ownerId", ["c", "b", "a"]],
    ["another reference falls back to the id of the row", "plainOwnerId", ["a", "b", "c"]],
  ])("%s", async (_what, sort, notes) => {
    const { rows } = await list("ticket", { sort });
    expect(rows.map((row) => row["note"])).toEqual(notes);
  });
});

describe("a related list sorts on the server", () => {
  type SchemaBody = {
    readonly features: readonly {
      readonly screens: readonly { readonly layout?: { readonly sections: readonly unknown[] } }[];
    }[];
  };

  test("the served schema names the sorted columns, no reference without a label", async () => {
    const response = await stack.app.request(`/api${Routes.schema}`, {
      headers: { Authorization: `Bearer ${await stack.jwt.sign(admin)}` },
    });
    const { features }: SchemaBody = await response.json();
    const screens = features.flatMap((feature) => feature.screens);
    expect(screens.flatMap((screen) => screen.layout?.sections ?? [])).toEqual([
      expect.objectContaining({ id: "offers", serverSortFields: ["amount", "insertedAt"] }),
    ]);
  });

  test.each([
    ["amount", "asc", ["Yilmaz", "Rossi", "Nowak"], ["Hofmann", "Schneider", "Fischer"]],
    ["amount", "desc", ["Fischer", "Schneider", "Hofmann"], ["Nowak", "Rossi", "Yilmaz"]],
    ["insertedAt", "asc", ["Hofmann", "Yilmaz", "Schneider"], ["Nowak", "Rossi", "Fischer"]],
  ])("by %s %s, within the parent", async (sort, sortDirection, firstPage, secondPage) => {
    const filter = { field: "listingId", op: "eq", value: LISTING };
    const bidders = await pages("offer", "bidder", { filter, limit: 3, sort, sortDirection });
    expect(bidders).toEqual([firstPage, secondPage, []]);
  });
});

describe("a filter keeps", () => {
  const namesOf = (rows: readonly Values[]) => rows.map((row) => row["name"]).sort();

  test("every row without one", async () => {
    const { rows } = await list("machine");
    expect(namesOf(rows)).toEqual(["Drill", "Ladder", "Relic", "Saw"]);
  });

  test.each([
    ["text equal to the value", "status", "eq", "active", ["Drill", "Ladder"]],
    ["text among the values", "status", "in", ["inactive"], ["Relic", "Saw"]],
    ["lists with the value", "tags", "eq", "vip", ["Drill"]],
    ["lists with all values", "tags", "eq", ["vip", "urgent"], ["Drill"]],
    ["no list that has only one of them", "tags", "eq", ["vip", "loaner"], []],
    ["lists without the value, also NULL", "tags", "ne", "vip", ["Ladder", "Relic", "Saw"]],
    ["lists with any value", "tags", "in", ["urgent", "loaner"], ["Drill", "Ladder"]],
    ["nothing for an empty list instead of all", "tags", "eq", [], []],
    ["nothing for a comparison lists do not have", "tags", "lt", "vip", []],
    ["nothing for a boolean instead of a 500", "tags", "eq", true, []],
    ["nothing for a number instead of a 500", "tags", "eq", 1, []],
    ["nothing for a list of numbers", "tags", "eq", [1], []],
    ["nothing for a list of booleans", "tags", "eq", [true], []],
    ["nothing for any of other types", "tags", "in", [true, 2], []],
  ])("%s", async (_what, field, op, value, names) => {
    const condition = { field, op, value };
    // The filter of the screen and the facets a user picks reach the server in different places.
    expect(namesOf((await list("machine", { filter: condition })).rows)).toEqual(names);
    expect(namesOf((await list("machine", { filters: [condition] })).rows)).toEqual(names);
  });

  test.each([
    ["references with the id", "eq", MIKE, ["a"]],
    ["all references with the id", "eq", ALPHA, ["a", "b"]],
    ["references with any id", "in", [MIKE, ZULU], ["a"]],
    ["references without the id", "ne", MIKE, ["b", "c"]],
  ])("%s", async (_what, op, value, notes) => {
    const condition = { field: "watcherIds", op, value };
    for (const payload of [{ filter: condition }, { filters: [condition] }]) {
      const { rows } = await list("ticket", payload);
      expect(rows.map((row) => row["note"])).toEqual(notes);
    }
  });

  // What handler code calls directly; it builds its own WHERE clause.
  test.each([
    ["lists with the value", "vip", ["Drill"]],
    ["lists without the value, also NULL", { ne: "vip" }, ["Ladder", "Relic", "Saw"]],
    ["lists with any value", { in: ["urgent", "loaner"] }, ["Drill", "Ladder"]],
  ])("%s in selectMany", async (_what, tags, names) => {
    expect(namesOf(await selectMany<Values>(stack.db, machineMeta, { tags }))).toEqual(names);
  });
});
