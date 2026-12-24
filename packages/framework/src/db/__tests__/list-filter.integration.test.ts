// What a list filter, sort or search may tell the caller. Match counts and row order would leak a
// value the row itself strips, so a condition on an unreadable field matches nothing, a sort on it
// keeps id order, and stored ciphertext is not filterable. Named filters resolve on the server.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  resetBlindIndexKeyForTests,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { ListAggregateResult } from "@cosmicdrift/kumiko-types/list-aggregate-types";
import { configureBlindIndexKey } from "../../crypto/index.ts";
import {
  defineEntityQueryHandler,
  defineEntityWriteHandler,
} from "../../engine/entity-handlers.ts";
import {
  createEntity,
  createLocatedTimestampField,
  createMoneyField,
  createReferenceField,
  createTextField,
  defineFeature,
  from,
  type SessionUser,
} from "../../engine/index.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";
import { requiredText } from "./db-stage.ts";

const fixture = { personal: false, reason: "test_fixture" } as const;
const adminOnly = { read: { Admin: "all" } } as const;
let pinnedIds: string[] = [];

const offerEntity = createEntity({
  name: "offer",
  fields: {
    title: requiredText,
    ownerId: requiredText,
    status: createTextField({ ...fixture, required: true, filterable: true }),
    secret: createTextField({ ...fixture, filterable: true, sortable: true, access: adminOnly }),
    ownedNote: createTextField({
      ...fixture,
      filterable: true,
      access: { read: { Admin: "all", User: from("user:id", "ownerId") } },
    }),
    // Both keep companion columns (priceCurrency, closesAtUtc, closesAtTz) that no field declares.
    price: createMoneyField({ access: adminOnly }),
    closesAt: createLocatedTimestampField({ access: adminOnly }),
    apiKey: createTextField({ personal: "tenant", find: "secret", required: true }),
    email: createTextField({ personal: "tenant", find: "exact", required: true }),
  },
  namedFilters: {
    open: { filters: () => [{ field: "status", op: "eq", value: "open" }] },
    pinned: { filters: async () => [{ field: "id", op: "in", value: pinnedIds }] },
    mine: { filters: ({ user }) => [{ field: "insertedById", op: "eq", value: user.id }] },
    someoneElses: { filters: () => [{ field: "insertedById", op: "eq", value: "nobody" }] },
    typo: { filters: () => [{ field: "statuss", op: "eq", value: "open" }] },
    adminOnly: {
      access: { roles: ["Admin"] },
      filters: () => [{ field: "status", op: "eq", value: "closed" }],
    },
  },
});
const offersFeature = defineFeature("offers", (r) => {
  const reason = "test handler callable by any signed-in test user";
  r.crud(offerEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: { openToAll: { reason } } },
  });
});

const searchable = createTextField({ ...fixture, required: true, searchable: true });
const ticketId = createReferenceField({ entity: "ticket", ...fixture });
const ticketEntity = createEntity({ name: "ticket", fields: { subject: searchable } });
const replyEntity = createEntity({
  name: "reply",
  fields: { ticketId, authorId: requiredText, body: searchable },
  access: {
    read: { Admin: "all", Agent: from("user:id", "authorId") },
    write: { Admin: "all" },
  },
});
const secretBody = createTextField({
  ...fixture,
  required: true,
  searchable: true,
  access: adminOnly,
});
const secretReplyEntity = createEntity({
  name: "secretReply",
  fields: { ticketId, body: secretBody },
});
const internalNoteEntity = createEntity({
  name: "internalNote",
  fields: { ticketId, body: searchable },
});
const draftNoteEntity = createEntity({ name: "draftNote", fields: { ticketId, body: searchable } });

const helpdeskFeature = defineFeature("helpdesk", (r) => {
  const everyone = { access: { roles: ["Admin", "Agent"] } };
  const onlyAdmin = { access: { roles: ["Admin"] } };
  const ticket = r.entity(ticketEntity);
  r.writeHandler(defineEntityWriteHandler("ticket:create", ticketEntity, onlyAdmin));
  r.queryHandler(defineEntityQueryHandler("ticket:list", ticketEntity, everyone));
  for (const child of [replyEntity, secretReplyEntity, internalNoteEntity, draftNoteEntity]) {
    r.entity(child);
    r.relation({
      entity: ticket,
      name: `${child.name}Rows`,
      type: "hasMany",
      target: child.name,
      foreignKey: "ticketId",
      searchable: true,
    });
    r.writeHandler(defineEntityWriteHandler(`${child.name}:create`, child, onlyAdmin));
  }
  r.queryHandler(defineEntityQueryHandler("reply:detail", replyEntity, everyone));
  r.queryHandler(defineEntityQueryHandler("secretReply:detail", secretReplyEntity, everyone));
  r.queryHandler(defineEntityQueryHandler("internalNote:detail", internalNoteEntity, onlyAdmin));
  r.queryHandler(defineEntityQueryHandler("draftNote:list", draftNoteEntity, everyone));
});

const { admin, user } = TestUsers;
const stack = setupTestStackForSuite(() => ({ features: [offersFeature, helpdeskFeature] }));
emptyStackBeforeEachTest(stack);
subjectKeysForEachTest();
beforeEach(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
afterEach(() => resetBlindIndexKeyForTests());

type Payload = Readonly<Record<string, unknown>>;
type ListResult = {
  readonly rows: readonly { id: string; title: string }[];
  readonly nextCursor: string | null;
  readonly total?: number;
};

const create = async (handler: string, payload: Payload) =>
  (await stack.http.writeOk<{ id: string }>(handler, payload, admin)).id;

describe("offers", () => {
  const LIST = "offers:query:offer:list";
  let ids: string[];

  const list = (payload: Payload, as: SessionUser = admin) =>
    stack.http.queryOk<ListResult>(LIST, { totalCount: true, limit: 50, ...payload }, as);
  const titles = (page: ListResult) => page.rows.map((row) => row.title);

  // Every value rises with the id, so each descending sort reverses id order when it applies.
  beforeEach(async () => {
    ids = [];
    const offers = [
      {
        title: "A",
        ownerId: user.id,
        status: "open",
        secret: "alpha",
        ownedNote: "shared",
        price: { amount: 100, currency: "EUR" },
        closesAt: { at: "2026-01-02T03:04:05", tz: "America/New_York" },
        apiKey: "key-1",
        email: "a@example.com",
      },
      {
        title: "B",
        ownerId: admin.id,
        status: "open",
        secret: "beta",
        ownedNote: "shared",
        price: { amount: 100, currency: "GBP" },
        closesAt: { at: "2026-03-02T03:04:05", tz: "Europe/Berlin" },
        apiKey: "key-2",
        email: "b@example.com",
      },
      {
        title: "C",
        ownerId: admin.id,
        status: "closed",
        secret: "gamma",
        ownedNote: "shared",
        price: { amount: 100, currency: "USD" },
        closesAt: { at: "2026-06-02T03:04:05", tz: "Pacific/Auckland" },
        apiKey: "key-3",
        email: "c@example.com",
      },
    ];
    for (const offer of offers) ids.push(await create("offers:write:offer:create", offer));
    pinnedIds = ids.filter((_, index) => index !== 1);
  });

  test("the row strips a field its reader may not see, a plain field filters", async () => {
    const { rows } = await list({}, user);
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).not.toHaveProperty("secret");
    expect(titles(await list({ filter: { field: "title", op: "eq", value: "A" } }))).toEqual(["A"]);
  });

  test.each([
    ["secret", "eq", "alpha", ["A"]],
    ["secret", "eq", "does-not-exist-anywhere", []],
    ["secret", "ne", "alpha", ["B", "C"]],
    ["secret", "in", ["alpha", "beta"], ["A", "B"]],
    ["priceCurrency", "eq", "USD", ["C"]],
  ])("%s %s %p finds nothing for a reader without the field", async (field, op, value, found) => {
    for (const payload of [{ filter: { field, op, value } }, { filters: [{ field, op, value }] }]) {
      expect(await list(payload, user)).toEqual({ rows: [], nextCursor: null, total: 0 });
      const asAdmin = await list(payload);
      expect(titles(asAdmin)).toEqual(found);
      expect(asAdmin.total).toBe(found.length);
    }
  });

  test("a field readable on own rows only filters among those, later params intact", async () => {
    const filter = { field: "ownedNote", op: "eq", value: "shared" };
    const own = await list({ filter }, user);
    expect(titles(own)).toEqual(["A"]);
    expect(own.total).toBe(1);
    expect((await list({ filter })).total).toBe(3);
  });

  test.each(["secret", "priceCurrency", "closesAtUtc", "closesAtTz"])(
    "a sort by %s keeps id order for a reader without the field",
    async (sort) => {
      const query = { sort, sortDirection: "desc" };
      expect(titles(await list(query, user))).toEqual(["A", "B", "C"]);
      expect(titles(await list(query))).toEqual(["C", "B", "A"]);
    },
  );

  test.each(["apiKey", "email", "doesNotExist", "constructor", "toString"])(
    "a sort by %s keeps id order for everyone",
    async (sort) => {
      expect(titles(await list({ sort, sortDirection: "desc" }))).toEqual(["A", "B", "C"]);
    },
  );

  test.each(["doesNotExist", "constructor", "toString"])(
    "a filter on the unknown field %s is dropped",
    async (field) => {
      expect((await list({ filter: { field, op: "eq", value: "x" } })).total).toBe(3);
    },
  );

  test("equality finds a row by its blind-indexed personal field", async () => {
    const page = await list({ filter: { field: "email", op: "eq", value: "b@example.com" } });
    expect(titles(page)).toEqual(["B"]);
    expect(page.total).toBe(1);
  });

  test.each([
    ["apiKey", "eq", "key-1"],
    ["apiKey", "in", ["key-1"]],
    ["apiKey", "gt", "key-"],
    ["apiKey", "containsIgnoreCase", "key"],
    ["email", "gt", "a"],
    ["email", "in", ["a@example.com"]],
    ["email", "ne", "x"],
    ["email", "containsIgnoreCase", "a@"],
  ])("%s %s on stored ciphertext is refused", async (field, op, value) => {
    for (const payload of [{ filter: { field, op, value } }, { filters: [{ field, op, value }] }]) {
      expect(await stack.http.queryErr(LIST, payload, admin)).toMatchObject({
        httpStatus: 400,
        code: "validation_error",
        details: { fields: [{ path: `filter.${field}`, code: "field_not_filterable" }] },
      });
    }
  });

  describe("named filters", () => {
    const openOnly = { field: "status", op: "eq", value: "open" };

    test.each([
      ["a plain column", { namedFilter: "open" }, ["A", "B"]],
      ["ids resolved asynchronously", { namedFilter: "pinned" }, ["A", "C"]],
      ["together with a facet", { namedFilter: "pinned", filters: [openOnly] }, ["A"]],
      ["a row-meta column", { namedFilter: "mine" }, ["A", "B", "C"]],
      ["a row-meta column of nobody", { namedFilter: "someoneElses" }, []],
      ["one reserved for the caller's role", { namedFilter: "adminOnly" }, ["C"]],
    ])("%s narrows rows and total alike", async (_case, payload, expected) => {
      const page = await list(payload);
      expect(titles(page)).toEqual(expected);
      expect(page.total).toBe(expected.length);
    });

    test("an empty id list finds nothing, one beyond the bind limit still filters", async () => {
      const wanted = pinnedIds;
      pinnedIds = [];
      expect(await list({ namedFilter: "pinned" })).toMatchObject({ rows: [], total: 0 });
      pinnedIds = [...Array.from({ length: 70_000 }, () => crypto.randomUUID()), ...wanted];
      const page = await list({ namedFilter: "pinned" });
      expect(titles(page)).toEqual(["A", "C"]);
      expect(page.total).toBe(2);
    });

    test("filter, filters and namedFilter all apply; an id list keeps list order", async () => {
      const filters = [{ field: "id", op: "in", value: ids }];
      const page = await list({ namedFilter: "pinned", filter: openOnly, filters, limit: 3 });
      expect(page.rows.map((row) => row.id)).toEqual(ids.slice(0, 1));

      const byTitle = { sort: "title", sortDirection: "desc", fields: ["id"], limit: 2 };
      const idsOnly = await list(byTitle);
      expect(idsOnly.rows.map((row) => row.id)).toEqual(ids.slice(1).reverse());
      expect(idsOnly.total).toBe(3);
      expect(Object.keys(idsOnly.rows[0] ?? {}).sort()).toEqual(["id", "version"]);
    });

    test("the aggregate counts the filtered rows", async () => {
      const payload = { namedFilter: "open", aggregate: { measures: [] } };
      const { groups } = await stack.http.queryOk<ListAggregateResult>(LIST, payload, admin);
      expect(groups).toEqual([{ key: null, count: 2, measures: [] }]);
    });

    test.each([
      ["an unknown name", "nope", admin, 400, "validation_error"],
      ["an inherited object key", "constructor", admin, 400, "validation_error"],
      ["another role's filter", "adminOnly", user, 403, "access_denied"],
      ["a condition on an unknown field", "typo", admin, 500, "internal_error"],
    ])("%s is refused", async (_case, namedFilter, as, httpStatus, code) => {
      const error = await stack.http.queryErr(LIST, { namedFilter }, as);
      expect(error).toMatchObject({ httpStatus, code });
    });

    test("the refusal of an unknown name points at namedFilter", async () => {
      const error = await stack.http.queryErr(LIST, { namedFilter: "nope" }, admin);
      expect(error.details).toMatchObject({ fields: [{ path: "namedFilter" }] });
    });
  });
});

describe("search through child rows", () => {
  const agentA = createTestUser({ id: 81, roles: ["Agent"] });
  const agentB = createTestUser({ id: 82, roles: ["Agent"] });

  const search = async (as: SessionUser, term: string, extra: Payload = {}) => {
    await stack.eventDispatcher?.runOnce();
    const payload = { search: term, ...extra };
    return stack.http.queryOk<{ rows: { subject: string }[]; total?: number }>(
      "helpdesk:query:ticket:list",
      payload,
      as,
    );
  };
  const found = async (as: SessionUser, term: string) =>
    (await search(as, term)).rows.map((row) => row.subject);
  const ticketWith = async (subject: string, child: string, payload: Payload) => {
    const ticket = await create("helpdesk:write:ticket:create", { subject });
    await create(`helpdesk:write:${child}:create`, { ticketId: ticket, ...payload });
  };

  test("a reply finds its ticket for the admin and its author, not for others", async () => {
    await ticketWith("Printer", "reply", { authorId: agentB.id, body: "the walrus clue" });
    expect(await found(admin, "walrus")).toEqual(["Printer"]);
    expect(await found(agentB, "walrus")).toEqual(["Printer"]);
    expect(await found(agentA, "walrus")).toEqual([]);
  });

  test.each([
    ["with an unreadable searchable field", "secret-reply", ["Invoice"]],
    ["whose detail handler does not admit the role", "internal-note", ["Invoice"]],
    ["without a detail handler, though it has a list", "draft-note", []],
  ])("a child %s gives an agent no hit", async (_case, child, adminFinds) => {
    await ticketWith("Invoice", child, { body: "confidential ocelot note" });
    expect(await found(agentA, "ocelot")).toEqual([]);
    expect(await found(admin, "ocelot")).toEqual(adminFinds);
  });

  test("paging stays exact: limit 2 returns two rows with total 3", async () => {
    for (const subject of ["One", "Two", "Three"]) {
      await ticketWith(subject, "reply", { authorId: agentA.id, body: "shared quokka remark" });
    }
    const page = await search(admin, "quokka", { limit: 2, totalCount: true });
    expect(page.rows.map((row) => row.subject)).toEqual(["One", "Two"]);
    expect(page.total).toBe(3);
  });
});
