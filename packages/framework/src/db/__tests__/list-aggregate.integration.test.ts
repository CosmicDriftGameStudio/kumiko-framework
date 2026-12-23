// aggregate on the entity list query: groups and measures are computed in SQL over the same WHERE
// as the rows, so what a table shows per group always adds up to what the list itself returns.

import { beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";

import type { SessionUser } from "../../engine/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  type AggResult,
  aggFeature,
  CREATE_CUSTOMER,
  CREATE_ORDER,
  LIST_ORDERS,
} from "./list-aggregate-fixture.ts";

const eur = (value: number) => ({ currency: "EUR", value });
const usd = (value: number) => ({ currency: "USD", value });
// Money as an order takes it, in minor units; `eur`/`usd` are how aggregates answer it.
const price = (amount: number, currency = "EUR") => ({ amount, currency });
const measure = (field: string, ...kinds: string[]) => kinds.map((kind) => ({ field, kind }));

type ListResult = { readonly rows: readonly { readonly id: string }[]; readonly total?: number };

describe("list aggregate", () => {
  const admin = TestUsers.admin;

  const stack = setupTestStackForSuite(() => ({ features: [aggFeature] }));

  beforeEach(async () => {
    await resetTestTables(stack.db, [eventsTable, "agg_orders", "agg_customers"]);
  });

  async function order(fields: Record<string, unknown>, owner = admin.id): Promise<string> {
    const res = await stack.http.writeOk<{ id: string }>(
      CREATE_ORDER,
      { ownerId: owner, ...fields },
      admin,
    );
    return res.id;
  }

  const queryList = (payload: Record<string, unknown>, user: SessionUser = admin) =>
    stack.http.queryOk<ListResult>(LIST_ORDERS, payload, user);
  const queryAgg = (payload: Record<string, unknown>, user: SessionUser = admin) =>
    stack.http.queryOk<AggResult>(LIST_ORDERS, payload, user);
  const createAcme = () =>
    stack.http.writeOk<{ id: string }>(CREATE_CUSTOMER, { name: "Acme" }, admin);

  async function seedMixed(): Promise<void> {
    await order({ title: "alpha", status: "open", qty: 2, amount: price(1050) });
    await order({ title: "alpha two", status: "open", qty: 4, amount: price(2000) });
    await order({ title: "beta", status: "paid", qty: 10, amount: price(125) });
    await order({ title: "no status", qty: 1 });
  }

  test("groups and sums equal the rows the list returns for the same payload", async () => {
    await seedMixed();
    const filter = { field: "qty", op: "gte", value: 2 };

    const list = await queryList({ limit: 50, totalCount: true, filter });
    const agg = await queryAgg({
      filter,
      aggregate: {
        groupBy: "status",
        measures: [...measure("qty", "sum", "avg"), ...measure("amount", "sum", "max")],
      },
    });

    expect(agg.groups.reduce((n, g) => n + g.count, 0)).toBe(list.total ?? -1);
    expect(agg.groups).toEqual([
      { key: "open", count: 2, measures: [6, 3, [eur(3050)], [eur(2000)]] },
      { key: "paid", count: 1, measures: [10, 10, [eur(125)], [eur(125)]] },
    ]);
  });

  test("without groupBy the answer is one summary group with a null key", async () => {
    await seedMixed();
    const agg = await queryAgg({ aggregate: { measures: measure("qty", "sum") } });
    expect(agg.groups).toEqual([{ key: null, count: 4, measures: [17] }]);
  });

  test("an empty result set gives no groups, or a zero summary group when ungrouped", async () => {
    const none = { filter: { field: "qty", op: "gt", value: 999 } };
    const grouped = await queryAgg({
      ...none,
      aggregate: { groupBy: "status", measures: measure("qty", "sum") },
    });
    const ungrouped = await queryAgg({
      ...none,
      aggregate: {
        measures: measure("qty", "sum", "count", "min"),
      },
    });
    expect(grouped.groups).toEqual([]);
    expect(ungrouped.groups).toEqual([{ key: null, count: 0, measures: [0, 0, null] }]);
  });

  test("a row without a value forms the null group, sorted last", async () => {
    await seedMixed();
    const agg = await queryAgg({ aggregate: { groupBy: "status", measures: [] } });
    expect(agg.groups.map((g) => g.key)).toEqual(["open", "paid", null]);
  });

  test("search narrows the groups like it narrows the rows", async () => {
    await seedMixed();
    const rows = await stack.http.queryOk<{ rows: { id: string; title: string }[] }>(
      LIST_ORDERS,
      {},
      admin,
    );
    for (const row of rows.rows) {
      await stack.search.index(admin.tenantId, {
        entityType: "order",
        entityId: row.id as EntityId,
        weight: 1,
        fields: { title: row.title },
      });
    }
    const search = "alpha";
    const list = await queryList({ search, totalCount: true });
    const agg = await queryAgg({ search, aggregate: { measures: [] } });
    expect(list.total).toBe(2);
    expect(agg.groups).toEqual([{ key: null, count: 2, measures: [] }]);
    const miss = await queryAgg({
      search: "zzz-nothing",
      aggregate: { groupBy: "status", measures: [] },
    });
    expect(miss.groups).toEqual([]);
  });

  test("the entity read ownership applies to groups exactly as to rows", async () => {
    await order({ title: "mine", status: "open", qty: 5 }, TestUsers.user.id);
    await order({ title: "theirs", status: "open", qty: 7 });
    const list = await queryList({ totalCount: true }, TestUsers.user);
    const agg = await queryAgg(
      { aggregate: { groupBy: "status", measures: measure("qty", "sum") } },
      TestUsers.user,
    );
    expect(list.total).toBe(1);
    expect(agg.groups).toEqual([{ key: "open", count: 1, measures: [5] }]);
  });

  test("min and max are typed: timestamp as ISO, date as yyyy-mm-dd, money as minor units", async () => {
    await order({
      title: "a",
      placedAt: "2026-03-01T10:00:00Z",
      dueOn: "2026-04-02",
      amount: price(1234),
    });
    await order({
      title: "b",
      placedAt: "2026-05-09T08:30:00.250Z",
      dueOn: "2026-01-15",
      amount: price(9900),
    });
    const agg = await queryAgg({
      aggregate: {
        measures: [
          ...measure("placedAt", "min", "max"),
          ...measure("dueOn", "min", "max"),
          ...measure("amount", "min", "avg"),
        ],
      },
    });
    expect(agg.groups[0]?.measures).toEqual([
      "2026-03-01T10:00:00.000Z",
      "2026-05-09T08:30:00.250Z",
      "2026-01-15",
      "2026-04-02",
      [eur(1234)],
      [eur(5567)],
    ]);
  });

  test("money measures answer one value per currency and never add across currencies", async () => {
    await order({ title: "a", status: "open", amount: price(1000) });
    await order({ title: "b", status: "open", amount: price(500, "USD") });
    await order({ title: "c", status: "open", amount: price(250) });
    await order({ title: "d", status: "paid", amount: price(700, "USD") });
    await order({ title: "e", status: "paid" });
    const agg = await queryAgg({
      aggregate: {
        groupBy: "status",
        measures: measure("amount", "sum", "avg", "count"),
      },
    });
    expect(agg.groups).toEqual([
      {
        key: "open",
        count: 3,
        measures: [[eur(1250), usd(500)], [eur(625), usd(500)], 3],
      },
      {
        key: "paid",
        count: 2,
        measures: [[usd(700)], [usd(700)], 1],
      },
    ]);
    const filtered = await queryAgg({
      filters: [{ field: "status", op: "eq", value: "paid" }],
      aggregate: { measures: measure("amount", "sum") },
    });
    expect(filtered.groups).toEqual([{ key: null, count: 2, measures: [[usd(700)]] }]);
  });

  test("a money range filter in minor units narrows the rows and the sum alike", async () => {
    await order({ title: "low", status: "open", amount: price(5000) });
    await order({ title: "mid", status: "open", amount: price(10000) });
    await order({ title: "high", status: "open", amount: price(15000) });
    await order({ title: "top", status: "open", amount: price(20000) });
    const filters = [
      { field: "amount", op: "gte", value: 10000 },
      { field: "amount", op: "lte", value: 15000 },
    ];
    const list = await stack.http.queryOk<{
      readonly rows: readonly { readonly title: string }[];
      readonly total?: number;
    }>(LIST_ORDERS, { filters, sort: "title", totalCount: true }, admin);
    expect(list.rows.map((row) => row.title)).toEqual(["high", "mid"]);
    expect(list.total).toBe(2);
    const agg = await queryAgg({ filters, aggregate: { measures: measure("amount", "sum") } });
    expect(agg.groups).toEqual([{ key: null, count: 2, measures: [[eur(25000)]] }]);
  });

  test("each group key filters the list back to exactly that group's rows", async () => {
    const acme = await createAcme();
    await order({ title: "a", rush: true, dueOn: "2026-04-02", customerId: acme.id, qty: 1 });
    await order({ title: "b", rush: false, dueOn: "2026-04-02", qty: 2 });
    await order({ title: "c", dueOn: "2026-05-01", customerId: acme.id, qty: 3 });
    for (const groupBy of ["rush", "dueOn", "customerId", "placedAt"]) {
      const agg = await queryAgg({ aggregate: { groupBy, measures: [] } });
      for (const group of agg.groups) {
        const list = await queryList({
          totalCount: true,
          filters: [{ field: groupBy, op: "eq", value: group.key }],
        });
        expect({ groupBy, key: group.key, rows: list.total }).toEqual({
          groupBy,
          key: group.key,
          rows: group.count,
        });
      }
    }
  });

  test("groupBy on a reference keys by id and labels by the target labelField", async () => {
    const acme = await createAcme();
    await order({ title: "a", customerId: acme.id, qty: 1 });
    await order({ title: "b", customerId: acme.id, qty: 2 });
    await order({ title: "c", qty: 3 });
    const agg = await queryAgg({
      aggregate: { groupBy: "customerId", measures: measure("qty", "sum") },
    });
    expect(agg.groups).toEqual([
      { key: acme.id, label: "Acme", count: 2, measures: [3] },
      { key: null, label: null, count: 1, measures: [3] },
    ]);
  });

  test("more than 200 groups are cut to 200 and flagged truncated", async () => {
    const batch = Array.from({ length: 201 }, (_, i) => i);
    for (let i = 0; i < batch.length; i += 20) {
      await Promise.all(
        batch
          .slice(i, i + 20)
          .map((n) => order({ title: `t${n}`, category: `c${String(n).padStart(3, "0")}` })),
      );
    }
    const agg = await queryAgg({ aggregate: { groupBy: "category", measures: [] } });
    expect(agg.groups).toHaveLength(200);
    expect(agg.truncated).toBe(true);
    expect(agg.groups[0]?.key).toBe("c000");
  });
});
