// The generated list over HTTP: paging limits, the filter of a related list, and the trash.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { requiredText } from "../db/__tests__/db-stage.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  from,
  MAX_LIST_LIMIT,
} from "../engine/index.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { createTestUser, TestUsers } from "../seeding/seed-users.ts";
import { deliverEvents, entityOverHttp } from "./framework-stage.ts";

const searchableText = createTextField({
  personal: false,
  reason: "test_fixture",
  required: true,
  searchable: true,
});
const rules = { Admin: "all", Member: from("user:id", "ownerId") } as const;
const noteEntity = createEntity({
  name: "note",
  softDelete: true,
  fields: { ownerId: requiredText, title: searchableText },
  access: { read: rules, write: rules },
});
const itemEntity = createEntity({
  name: "item",
  fields: { name: searchableText, orderId: requiredText },
});

const access = { roles: ["Admin", "Member"] };
const listsFeature = defineFeature("lists", (r) => {
  r.crud(noteEntity, { write: { access }, read: { access } });
  r.crud(itemEntity, { write: { access }, read: { access } });
  r.screen({ id: "note-list", type: "entityList", entity: "note", columns: ["title"], trash: {} });
});

const stack = setupTestStackForSuite(() => ({ features: [listsFeature] }));
emptyStackBeforeEachTest(stack);

const { admin } = TestUsers;
const items = entityOverHttp(stack, "lists", "item");
const notes = entityOverHttp(stack, "lists", "note");

// An unchecked number would end up in the LIMIT and OFFSET of the statement.
test.each([
  ["a fractional limit", { limit: 99_999.5 }, "400 validation_error"],
  ["a negative offset", { offset: -1 }, "400 validation_error"],
  ["a limit above the maximum", { limit: MAX_LIST_LIMIT + 1 }, "400 validation_error"],
  ["the maximum and a valid offset", { limit: MAX_LIST_LIMIT, offset: 0 }, "200"],
])("paging with %s", async (_what, payload, outcome) => {
  expect(await items.listOutcome(payload)).toBe(outcome);
});

describe("a related list sends the parent id as a filter", () => {
  const filter = { field: "orderId", op: "eq", value: "order-1" };
  beforeEach(async () => {
    await items.create({ name: "Alice Corp", orderId: "order-1" });
    await items.create({ name: "Bob LLC", orderId: "order-1" });
    await items.create({ name: "Alice Two", orderId: "order-2" });
    await deliverEvents(stack);
  });

  test.each([
    ["the filter keeps the rows of the parent", { filter }, ["Alice Corp", "Bob LLC"]],
    ["a search stays within the parent", { filter, search: "alice" }, ["Alice Corp"]],
    ["without it a search spans all parents", { search: "alice" }, ["Alice Corp", "Alice Two"]],
  ])("%s", async (_what, payload, names) => {
    const { rows } = await items.list(admin, payload);
    expect(rows.map((row) => row["name"]).sort()).toEqual(names);
  });
});

describe("the trash", () => {
  const alice = createTestUser({ id: 101, roles: ["Member"] });
  const bob = createTestUser({ id: 102, roles: ["Member"] });
  async function titles(user: SessionUser, payload = {}) {
    const { rows, total } = await notes.list(user, { totalCount: true, ...payload });
    expect(total).toBe(rows.length);
    return rows.map((row) => row["title"]).sort();
  }
  const trashOf = (user: SessionUser) => titles(user, { onlyDeleted: true });
  let gone: string;
  beforeEach(async () => {
    await notes.create({ ownerId: alice.id, title: "kept" });
    gone = (await notes.create({ ownerId: alice.id, title: "gone" })).id;
  });

  test("a row moves there when deleted and back when restored", async () => {
    expect(await titles(admin)).toEqual(["gone", "kept"]);
    expect(await trashOf(admin)).toStrictEqual([]);

    await notes.delete(gone);
    expect(await titles(admin)).toEqual(["kept"]);
    expect(await trashOf(admin)).toEqual(["gone"]);

    await notes.restore(gone);
    expect(await titles(admin)).toEqual(["gone", "kept"]);
    expect(await trashOf(admin)).toStrictEqual([]);
  });

  test("it marks its rows as deleted and says how long they stay", async () => {
    await notes.delete(gone);
    expect((await notes.list()).retentionDays).toBeUndefined();
    const trash = await notes.list(admin, { onlyDeleted: true });
    expect(trash.rows).toEqual([expect.objectContaining({ id: gone, isDeleted: true })]);
    // No config feature in this stack: the default period of the cleanup job.
    expect(trash.retentionDays).toBe(30);
  });

  test("it shows a deleted row to its owner, not to others", async () => {
    await notes.delete(gone);
    expect(await trashOf(alice)).toEqual(["gone"]);
    expect(await trashOf(bob)).toStrictEqual([]);
  });

  test("it is refused where it cannot be answered", async () => {
    const onlyDeleted = true;
    const refused = "400 validation_error";
    expect(await notes.listOutcome({ onlyDeleted, includeDeleted: true })).toBe(refused);
    expect(await notes.listOutcome({ onlyDeleted, search: "gone" })).toBe(refused);
    // Items are not soft-deleted.
    expect(await items.listOutcome({ onlyDeleted })).toBe(refused);
  });
});
