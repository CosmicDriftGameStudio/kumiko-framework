// Boot rules of table.grouping, table.totals and the facets that count or take a range.
import { describe, expect, test } from "bun:test";
import { withEnvForEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import { booting } from "../../__tests__/boot-fixtures.ts";
import {
  createEntity,
  createMoneyField,
  createNumberField,
  createReferenceField,
  createSelectField,
  createTextField,
} from "../../factories.ts";
import { validateEntityListAggregateOptions } from "../entity-list-aggregate-options.ts";
import { type Loose, registerQueries, screenFrom } from "./_screen-fixtures.ts";

// The encrypted field needs a key at boot.
const testKey = Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");
withEnvForEachTest({ KUMIKO_SECRETS_MASTER_KEY_V1: testKey });

const plain = { personal: false, reason: "test_fixture" } as const;
const orderEntity = createEntity({
  name: "order",
  fields: {
    name: createTextField(plain),
    status: createSelectField({ options: ["open", "paid"] as const }),
    amount: createMoneyField({ filterable: true }),
    qty: createNumberField({ filterable: true }),
    vaultKey: createTextField({ ...plain, encrypted: true }),
  },
});
/** The generated list query takes `aggregate`, a query without that input does not. */
const query = "shop:query:order:list";
const withoutAggregate = "shop:query:order:rows";
const columns = ["name", "status", "amount", "qty", { field: "vaultKey", hideOnNarrow: true }];

const shop = (screen: Loose) =>
  booting("shop", (r) => {
    r.crud(orderEntity, {
      write: { access: { roles: ["Admin"] } },
      read: { access: { openToAll: { reason: "test handler for any signed-in test user" } } },
    });
    registerQueries(r, "order:rows");
    r.screen(screenFrom(screen));
  });
const orderList = { id: "order-list", type: "entityList", entity: "order" };
const entityList = (rest: Loose) => shop({ ...orderList, columns, ...rest });
const projectionList = (rest: Loose) => {
  const defaultSort = { field: "name", direction: "asc" };
  return shop({ id: "order-rows", type: "projectionList", query, columns, defaultSort, ...rest });
};
const rows = (rest: Loose) => ({ kind: "relatedList", title: "Orders", query, columns, ...rest });
const relatedList = (rest: Loose) =>
  shop({
    id: "order-detail",
    type: "projectionDetail",
    query: withoutAggregate,
    layout: { sections: [rows(rest)] },
  });
const expandableRow = (rest: Loose) =>
  shop({ ...orderList, columns: ["name"], expandableRow: rows(rest) });

const grouping = (block: Loose) => ({ table: { grouping: block } });
const total = (field: string, kind: string) => ({ table: { totals: [{ field, kind }] } });

describe.each([
  ["entityList", entityList],
  ["projectionList", projectionList],
  ["relatedList", relatedList],
] as const)("table.grouping and table.totals of a %s", (_kind, list) => {
  test("grouping with userChoice and totals boot", () => {
    const table = {
      grouping: { field: "status", userChoice: true, fields: ["name"], collapsedWhen: "paid" },
      totals: [
        { field: "amount", kind: "sum" },
        { field: "qty", kind: "avg" },
        { field: "name", kind: "count" },
      ],
    };
    expect(list({ table })).not.toThrow();
  });

  test.each<[RegExp, Loose]>([
    [/table\.totals\[0\]\.field "price" is not a column of this screen/, total("price", "sum")],
    [
      /table\.grouping field "customer" is not a column of this screen/,
      grouping({ field: "customer" }),
    ],
    [/"vaultKey" is encrypted, personal or secret/, grouping({ field: "vaultKey" })],
    [/"sum" is not supported on text field "name"/, total("name", "sum")],
    [
      /table\.grouping field "amount" \(money\) cannot be grouped by/,
      grouping({ field: "amount" }),
    ],
    [/table\.totals\[0\]\.kind must be one of sum, avg, count, min, max/, total("qty", "median")],
    [
      /table\.grouping has unknown key\(s\) "dateField"/,
      grouping({ field: "status", dateField: "x" }),
    ],
    // Without a field the user must be able to choose one of several.
    [/table\.grouping has no field/, grouping({ userChoice: true })],
    [/table\.grouping has no field/, grouping({ fields: ["status"] })],
  ])("rejects %p", (message, rest) => {
    expect(list(rest)).toThrow(message);
  });
});

test.each([
  ["projectionList", projectionList],
  ["relatedList", relatedList],
  ["expandableRow", expandableRow],
] as const)("the query of a grouped %s must accept aggregate", (_kind, list) => {
  expect(list({ query: withoutAggregate, ...grouping({ field: "status" }) })).toThrow(
    /table\.grouping\/table\.totals need query "shop:query:order:rows" to accept "aggregate"/,
  );
});

test.each([
  ["relatedList", relatedList],
  ["expandableRow", expandableRow],
] as const)("the removed groupBy of a %s points to table.grouping", (_kind, list) => {
  expect(list({ groupBy: { field: "status", label: "shop.group" } })).toThrow(
    /uses groupBy, which was removed\. Use table\.grouping/,
  );
});

describe("table of an expandableRow", () => {
  const byStatus = (rest: Loose) => expandableRow(grouping({ field: "status", ...rest }));

  test("a fixed grouping field boots", () => {
    expect(byStatus({ collapsedWhen: "paid", labels: { paid: "shop.paid" } })).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [/does not support table\.grouping\.userChoice/, byStatus({ userChoice: true })],
    [/does not support table\.grouping\.fields/, byStatus({ fields: ["name"] })],
    [
      /supports only table\.grouping, not table\.totals/,
      expandableRow({ table: { grouping: { field: "status" }, ...total("qty", "sum").table } }),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("facets of an entityList", () => {
  const counted = { display: "chips", showCounts: true } as const;

  test.each<[string, Loose]>([
    [
      "display range on filterable number and money fields",
      { qty: { display: "range" }, amount: { display: "range" } },
    ],
    ["chips with showCounts on a select field", { status: counted }],
  ])("accept %s", (_name, facets) => {
    expect(entityList({ facets })).not.toThrow();
  });

  test.each<[RegExp, Loose]>([
    [
      /facets\.name: display "range" needs a number, decimal, money or bigInt field/,
      { name: { display: "range" } },
    ],
    [/facets\.vaultKey: chips with showCounts or hideEmpty/, { vaultKey: counted }],
    [
      /facets\.name: chips with showCounts or hideEmpty/,
      { name: { display: "chips", hideEmpty: true } },
    ],
  ])("reject %p", (message, facets) => {
    expect(entityList({ facets })).toThrow(message);
  });

  test("chips with showCounts on a multiple reference are rejected", () => {
    const tags = createReferenceField({ entity: "tag", multiple: true, filterable: true });
    const list = { id: "x", type: "entityList", entity: "order", columns: ["tags"] } as const;
    expect(() =>
      validateEntityListAggregateOptions(
        '[Feature shop] Screen "x" (entityList)',
        { ...list, facets: { tags: counted } },
        createEntity({ name: "entity", fields: { tags } }),
      ),
    ).toThrow(/facets\.tags: chips with showCounts or hideEmpty/);
  });
});
