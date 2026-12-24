// aggregate on the entity list query: groups and measures are computed in SQL over the same WHERE
// as the rows, so what a table shows per group adds up to what the list returns. It is no side
// channel: an unreadable field answers like an unknown one, a row-dependent read rule hides only
// its rows, and secret fields and unsuitable types are refused.

import { describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  seedRows,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { ListAggregateResult } from "@cosmicdrift/kumiko-types/list-aggregate-types";
import {
  createBooleanField,
  createDateField,
  createEntity,
  createMoneyField,
  createNumberField,
  createSelectField,
  createTextField,
  createTimestampField,
  defineFeature,
  from,
  type SessionUser,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { buildEntityTable } from "../table-builder.ts";
import { plainText, requiredText } from "./db-stage.ts";

const fixture = { personal: false, reason: "test_fixture" } as const;
const rowOwned = { read: { Admin: "all", User: from("user:id", "fieldOwnerId") } } as const;

const customerEntity = createEntity({ name: "customer", fields: { name: requiredText } });
const orderEntity = createEntity({
  name: "order",
  access: { read: { Admin: "all", User: from("user:id", "ownerId") } },
  fields: {
    title: createTextField({ ...fixture, searchable: true }),
    category: plainText,
    status: createSelectField({ options: ["open", "paid"] }),
    qty: createNumberField(),
    rush: createBooleanField(),
    amount: createMoneyField(),
    placedAt: createTimestampField(),
    dueOn: createDateField(),
    customerId: { type: "reference", entity: "customer", labelField: "name" },
    ownerId: requiredText,
    fieldOwnerId: plainText,
    adminOnly: createNumberField({ access: { read: { Admin: "all" } } }),
    rowOwnedQty: createNumberField({ access: rowOwned }),
    rowOwnedAmount: createMoneyField({ access: rowOwned }),
    rowOwnedGroup: createTextField({ ...fixture, access: rowOwned }),
    vaultKey: createTextField({ ...fixture, sensitive: true }),
  },
});
const aggFeature = defineFeature("agg", (r) => {
  const reason = "test handler callable by any signed-in test user";
  for (const entity of [customerEntity, orderEntity]) {
    r.crud(entity, {
      write: { access: { roles: ["Admin"] } },
      read: { access: { openToAll: { reason } } },
    });
  }
});

const { admin, user } = TestUsers;
const LIST = "agg:query:order:list";
const stack = setupTestStackForSuite(() => ({ features: [aggFeature] }));
emptyStackBeforeEachTest(stack);

type Payload = Readonly<Record<string, unknown>>;
type ListResult = { readonly rows: readonly { id: string; title: string }[]; total?: number };

const create = async (entity: string, payload: Payload) =>
  (await stack.http.writeOk<{ id: string }>(`agg:write:${entity}:create`, payload, admin)).id;
const order = (fields: Payload) => create("order", { ownerId: admin.id, ...fields });
const list = (payload: Payload, as: SessionUser = admin) =>
  stack.http.queryOk<ListResult>(LIST, { totalCount: true, ...payload }, as);
const aggregate = (spec: Payload, as: SessionUser = admin, payload: Payload = {}) =>
  stack.http.queryOk<ListAggregateResult>(
    LIST,
    { ...payload, aggregate: { measures: [], ...spec } },
    as,
  );

// Money as an order takes it, in minor units; `eur`/`usd` are how aggregates answer it.
const price = (amount: number, currency = "EUR") => ({ amount, currency });
const eur = (value: number) => ({ currency: "EUR", value });
const usd = (value: number) => ({ currency: "USD", value });
const measure = (field: string, ...kinds: string[]) => kinds.map((kind) => ({ field, kind }));

describe("groups and measures", () => {
  const seedMixed = async () => {
    await order({ title: "alpha", status: "open", qty: 2, amount: price(1050) });
    await order({ title: "alpha two", status: "open", qty: 4, amount: price(2000) });
    await order({ title: "beta", status: "paid", qty: 10, amount: price(125) });
    await order({ title: "no status", qty: 1 });
  };

  test("equal the rows the list returns for the same payload, the null group last", async () => {
    await seedMixed();
    const filter = { field: "qty", op: "gte", value: 2 };
    const measures = [...measure("qty", "sum", "avg"), ...measure("amount", "sum", "max")];

    expect((await list({ filter })).total).toBe(3);
    expect(await aggregate({ groupBy: "status", measures }, admin, { filter })).toEqual({
      groups: [
        { key: "open", count: 2, measures: [6, 3, [eur(3050)], [eur(2000)]] },
        { key: "paid", count: 1, measures: [10, 10, [eur(125)], [eur(125)]] },
      ],
    });
    const unfiltered = await aggregate({ groupBy: "status" });
    expect(unfiltered.groups.map((group) => group.key)).toEqual(["open", "paid", null]);
    const summary = await aggregate({ measures: measure("qty", "sum") });
    expect(summary.groups).toEqual([{ key: null, count: 4, measures: [17] }]);
  });

  test("an empty result set gives no groups, or a zero summary group when ungrouped", async () => {
    await seedMixed();
    const none = { filter: { field: "qty", op: "gt", value: 999 } };
    const measures = measure("qty", "sum", "count", "min");
    expect((await aggregate({ groupBy: "status", measures }, admin, none)).groups).toEqual([]);
    expect((await aggregate({ measures }, admin, none)).groups).toEqual([
      { key: null, count: 0, measures: [0, 0, null] },
    ]);
  });

  test("search narrows the groups like it narrows the rows", async () => {
    await seedMixed();
    for (const { id: entityId, title } of (await list({})).rows) {
      const document = { entityType: "order", entityId, weight: 1, fields: { title } };
      await stack.search.index(admin.tenantId, document);
    }
    const search = "alpha";
    expect((await list({ search })).total).toBe(2);
    expect((await aggregate({}, admin, { search })).groups).toEqual([
      { key: null, count: 2, measures: [] },
    ]);
    const miss = await aggregate({ groupBy: "status" }, admin, { search: "zzz-nothing" });
    expect(miss.groups).toEqual([]);
  });

  test("min and max are typed: ISO timestamp, yyyy-mm-dd date, money in minor units", async () => {
    await order({ placedAt: "2026-03-01T10:00:00Z", dueOn: "2026-04-02", amount: price(1234) });
    await order({ placedAt: "2026-05-09T08:30:00.250Z", dueOn: "2026-01-15", amount: price(9900) });
    const measures = [
      ...measure("placedAt", "min", "max"),
      ...measure("dueOn", "min", "max"),
      ...measure("amount", "min", "avg"),
    ];
    expect((await aggregate({ measures })).groups[0]?.measures).toEqual([
      "2026-03-01T10:00:00.000Z",
      "2026-05-09T08:30:00.250Z",
      "2026-01-15",
      "2026-04-02",
      [eur(1234)],
      [eur(5567)],
    ]);
  });

  test("money answers one value per currency and never adds across currencies", async () => {
    await order({ status: "open", amount: price(1000) });
    await order({ status: "open", amount: price(500, "USD") });
    await order({ status: "open", amount: price(250) });
    await order({ status: "paid", amount: price(700, "USD") });
    await order({ status: "paid" });
    const measures = measure("amount", "sum", "avg", "count");
    expect((await aggregate({ groupBy: "status", measures })).groups).toEqual([
      { key: "open", count: 3, measures: [[eur(1250), usd(500)], [eur(625), usd(500)], 3] },
      { key: "paid", count: 2, measures: [[usd(700)], [usd(700)], 1] },
    ]);
    const paid = { filters: [{ field: "status", op: "eq", value: "paid" }] };
    expect((await aggregate({ measures }, admin, paid)).groups).toEqual([
      { key: null, count: 2, measures: [[usd(700)], [usd(700)], 1] },
    ]);
  });

  test("a money range filter in minor units narrows the rows and the sum alike", async () => {
    await order({ title: "low", amount: price(5000) });
    await order({ title: "mid", amount: price(10000) });
    await order({ title: "high", amount: price(15000) });
    await order({ title: "top", amount: price(20000) });
    const filters = [
      { field: "amount", op: "gte", value: 10000 },
      { field: "amount", op: "lte", value: 15000 },
    ];
    const inRange = await list({ filters, sort: "title" });
    expect(inRange.rows.map((row) => row.title)).toEqual(["high", "mid"]);
    expect(inRange.total).toBe(2);
    const sum = await aggregate({ measures: measure("amount", "sum") }, admin, { filters });
    expect(sum.groups).toEqual([{ key: null, count: 2, measures: [[eur(25000)]] }]);
  });

  test("a group key filters the list back to its rows; a reference carries its label", async () => {
    const customerId = await create("customer", { name: "Acme" });
    await order({ rush: true, dueOn: "2026-04-02", customerId, qty: 1 });
    await order({ rush: false, dueOn: "2026-04-02", customerId, qty: 2 });
    await order({ dueOn: "2026-05-01", qty: 3 });
    const measures = measure("qty", "sum");
    expect((await aggregate({ groupBy: "customerId", measures })).groups).toEqual([
      { key: customerId, label: "Acme", count: 2, measures: [3] },
      { key: null, label: null, count: 1, measures: [3] },
    ]);
    for (const groupBy of ["rush", "dueOn", "customerId", "placedAt"]) {
      const { groups } = await aggregate({ groupBy });
      expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(3);
      for (const { key: value, count } of groups) {
        const { total } = await list({ filters: [{ field: groupBy, op: "eq", value }] });
        expect({ groupBy, value, total }).toEqual({ groupBy, value, total: count });
      }
    }
  });

  test("more than 200 groups are cut to 200 and flagged truncated", async () => {
    const rows = Array.from({ length: 201 }, (_, index) => ({
      tenantId: admin.tenantId,
      ownerId: admin.id,
      category: `c${String(index).padStart(3, "0")}`,
    }));
    const projectionOnly = "201 rows for one read; no event is looked at";
    await seedRows(stack.db, buildEntityTable(orderEntity), rows, { projectionOnly });
    const { groups, truncated } = await aggregate({ groupBy: "category" });
    expect(groups).toHaveLength(200);
    expect(groups[0]?.key).toBe("c000");
    expect(truncated).toBe(true);
  });
});

describe("read access", () => {
  test("the entity's ownership rule applies to groups exactly as to rows", async () => {
    await order({ status: "open", qty: 5, ownerId: user.id });
    await order({ status: "open", qty: 7 });
    expect((await list({}, user)).total).toBe(1);
    const spec = { groupBy: "status", measures: measure("qty", "sum") };
    expect((await aggregate(spec, user)).groups).toEqual([
      { key: "open", count: 1, measures: [5] },
    ]);
  });

  test("an unreadable field answers like an unknown one or an inherited object key", async () => {
    await order({ adminOnly: 50, ownerId: user.id });
    for (const field of ["adminOnly", "doesNotExist", "constructor", "toString", "__proto__"]) {
      expect(await aggregate({ measures: measure(field, "sum", "count") }, user)).toEqual({
        groups: [{ key: null, count: 1, measures: [null, null] }],
      });
      expect(await aggregate({ groupBy: field }, user)).toEqual({ groups: [] });
    }
    const asAdmin = await aggregate({
      groupBy: "adminOnly",
      measures: measure("adminOnly", "sum"),
    });
    expect(asAdmin.groups).toEqual([{ key: 50, count: 1, measures: [50] }]);
  });

  // The user sees every row here (ownerId); fieldOwnerId decides whose values.
  test("a row-dependent read rule limits measures, currencies and groups to its rows", async () => {
    const mine = { ownerId: user.id, fieldOwnerId: user.id };
    const foreign = { ownerId: user.id, fieldOwnerId: admin.id };
    await order({ ...mine, rowOwnedQty: 5, rowOwnedAmount: price(1000), rowOwnedGroup: "g1" });
    await order(mine);
    await order({ ...foreign, rowOwnedQty: 7, rowOwnedAmount: price(400) });
    await order({ ...foreign, rowOwnedAmount: price(500, "USD"), rowOwnedGroup: "hidden" });

    const sums = {
      measures: [...measure("rowOwnedQty", "sum"), ...measure("rowOwnedAmount", "sum")],
    };
    expect((await aggregate(sums, user)).groups).toEqual([
      { key: null, count: 4, measures: [5, [eur(1000)]] },
    ]);
    expect((await aggregate(sums)).groups).toEqual([
      { key: null, count: 4, measures: [12, [eur(1400), usd(500)]] },
    ]);

    // Hidden rows leave the grouping; they do not join the real null group.
    const groupBy = "rowOwnedGroup";
    expect((await aggregate({ groupBy }, user)).groups).toEqual([
      { key: "g1", count: 1, measures: [] },
      { key: null, count: 1, measures: [] },
    ]);
    expect((await aggregate({ groupBy })).groups).toEqual([
      { key: "g1", count: 1, measures: [] },
      { key: "hidden", count: 1, measures: [] },
      { key: null, count: 2, measures: [] },
    ]);
  });

  test.each([
    ["a sensitive group field", { groupBy: "vaultKey" }],
    ["a sensitive measure", { measures: measure("vaultKey", "count") }],
    ["a sum of text", { measures: measure("title", "sum") }],
    ["a minimum of text", { measures: measure("title", "min") }],
    ["a money group key, which cannot be a filter value", { groupBy: "amount" }],
    ["more than 20 measures", { measures: Array(21).fill({ field: "qty", kind: "sum" }) }],
  ])("%s is refused", async (_case, spec) => {
    const payload = { aggregate: { measures: [], ...spec } };
    expect(await stack.http.queryErr(LIST, payload, admin)).toMatchObject({
      httpStatus: 400,
      code: "validation_error",
    });
  });

  test("text can be counted, and 20 measures are allowed", async () => {
    await order({ title: "a", qty: 1 });
    const measures = [...measure("title", "count"), ...Array(19).fill(measure("qty", "sum")[0])];
    expect((await aggregate({ measures })).groups[0]?.measures).toEqual(Array(20).fill(1));
  });
});
