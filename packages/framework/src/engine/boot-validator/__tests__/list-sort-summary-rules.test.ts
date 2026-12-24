import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { booting, ruleIdsOf, stubQuery } from "../../__tests__/boot-fixtures.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { type Loose, screenFrom } from "./_screen-fixtures.ts";

const SORTABLE_LIST = z.object({
  sort: z.string().optional(),
  sortDirection: z.string().optional(),
  namedFilter: z.string().optional(),
});
type World = {
  /** Input of the list query. */
  readonly list?: z.ZodObject;
  /** Input of the summary query. */
  readonly summary?: z.ZodObject;
  /** Extra options of the text field `name`. */
  readonly name?: Record<string, boolean>;
};

const shop = (screen: Loose, { list = SORTABLE_LIST, summary = z.object({}), name }: World = {}) =>
  booting("shop", (r) => {
    const marker = { personal: false, reason: "test_fixture", sortable: true } as const;
    const fields = { name: createTextField({ ...marker, ...name }) };
    r.entity(createEntity({ name: "item", fields }));
    r.queryHandler(stubQuery("order:list", { schema: list }));
    r.queryHandler(stubQuery("order:summary", { schema: summary, result: { items: [] } }));
    r.screen(screenFrom(screen));
  });
const orders = (rest: Loose, world?: World) =>
  shop(
    {
      id: "orders",
      type: "projectionList",
      query: "shop:query:order:list",
      columns: ["number", "urgency"],
      defaultSort: { field: "number", dir: "asc" },
      ...rest,
    },
    world,
  );
const items = (rest: Loose, world?: World) =>
  shop(
    {
      id: "item-list",
      type: "entityList",
      entity: "item",
      columns: ["name"],
      defaultSort: { field: "name", dir: "asc" },
      ...rest,
    },
    world,
  );

type Case = readonly [string, string, () => void];

describe("sortOptions", () => {
  const number = { field: "number", dir: "asc", label: "shop:sort:number" };
  const urgency = { field: "urgency", dir: "desc", label: "shop:sort:urgency" };
  const both = { sortOptions: [number, urgency] };
  const onName = (field: string) => items({ sortOptions: [{ ...number, field }] });
  const enums = (sort: string[], sortDirection: string[]) => ({
    list: z.object({ sort: z.enum(sort).optional(), sortDirection: z.enum(sortDirection) }),
  });

  test.each<[string, () => void]>([
    ["the defaultSort among the options", orders(both)],
    ["enums that list every option", orders(both, enums(["number", "urgency"], ["asc", "desc"]))],
    // The query sorts, so the field needs no column of its own.
    [
      "a field without a column",
      orders({ sortOptions: [number, { ...urgency, field: "hidden" }] }),
    ],
    ["a listed column of an entityList", onName("name")],
  ])("accept %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  test.each<Case>([
    ["an empty list", "list/sort-options-invalid", orders({ sortOptions: [] })],
    [
      "the same field and dir twice",
      "list/sort-options-invalid",
      orders({ sortOptions: [number, { ...number, label: "shop:sort:again" }] }),
    ],
    [
      "a defaultSort that is no option",
      "list/sort-options-default-not-listed",
      orders({ sortOptions: [urgency] }),
    ],
    [
      "a sort enum without an option field",
      "list/sort-option-not-sortable",
      orders(both, enums(["number"], ["asc", "desc"])),
    ],
    [
      "a sortDirection enum without an option dir",
      "list/sort-option-not-sortable",
      orders(both, enums(["number", "urgency"], ["desc"])),
    ],
    [
      "a query without sort and sortDirection",
      "list/sort-option-not-sortable",
      orders({ sortOptions: [urgency], defaultSort: undefined }, { list: z.object({}) }),
    ],
    ["an entityList option on no listed column", "list/sort-option-not-sortable", onName("ghost")],
    // Only the stored order may lack its column, a choice of the user may not.
    [
      "such an option on a list whose rows can be arranged",
      "list/sort-option-not-sortable",
      items({
        sortOptions: [{ ...number, field: "ghost" }],
        expandableRow: {
          kind: "relatedList",
          title: "shop:rows",
          query: "shop:query:order:summary",
          parentParam: "item",
          columns: ["name"],
          arrange: { handler: "shop:write:item:arrange" },
        },
      }),
    ],
  ])("reject %s: %s", (_name, rule, boot) => {
    expect(ruleIdsOf(boot)).toContain(rule);
  });
});

describe("table.summaryRow", () => {
  const query = "shop:query:order:summary";
  const summaryRow = { query };
  const withParams = { table: { summaryRow: { query, params: { status: "open" } } } };
  const table = { summaryRow };
  const shaped = (row: unknown) => orders({ table: { summaryRow: row } });
  const filtered = { namedFilters: [{ id: "open", label: "shop:filter:open" }], table };
  const optional = z.string().optional();
  const related = {
    kind: "relatedList",
    title: "shop:rows",
    query: "shop:query:order:summary",
    columns: ["name"],
    table,
  };

  test.each<[string, () => void]>([
    ["a list without search and filters", items({ table })],
    [
      "a summary query with search under a searchable list",
      items({ table }, { name: { searchable: true }, summary: z.object({ search: optional }) }),
    ],
    ["a known param", items(withParams, { summary: z.object({ status: z.string() }) })],
    ["a projectionList without totals", shaped(summaryRow)],
    [
      "a summary query with the namedFilter key",
      orders(filtered, { summary: z.object({ namedFilter: optional }) }),
    ],
  ])("accepts %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  const listKeys = "list/summary-row-query-accepts-list-keys";
  test.each<Case>([
    [
      "a searchable list, query without search",
      listKeys,
      items({ table }, { name: { searchable: true } }),
    ],
    [
      "a filterable list, query without filters",
      listKeys,
      items({ table }, { name: { filterable: true } }),
    ],
    ["a named filter, query without namedFilter", listKeys, orders(filtered)],
    ["a param the query does not know", listKeys, items(withParams)],
    [
      "an unregistered query",
      "list/summary-row-query-unknown",
      shaped({ query: "shop:query:ghost" }),
    ],
    ["no object", "list/summary-row-shape", shaped(query)],
    ["an empty query", "list/summary-row-shape", shaped({ query: "" })],
    ["params that are no object", "list/summary-row-shape", shaped({ query, params: "x" })],
    ["an unknown key", "list-table/unknown-keys", shaped({ query, extra: 1 })],
    [
      "totals next to it",
      "list/summary-row-with-totals",
      orders({ table: { summaryRow, totals: [{ field: "number", kind: "count" }] } }),
    ],
    [
      "a relatedList section",
      "list/summary-row-on-related-list",
      shop({
        id: "item-detail",
        type: "projectionDetail",
        query: "shop:query:order:list",
        layout: { sections: [related] },
      }),
    ],
    [
      "an expandableRow",
      "list/summary-row-on-related-list",
      items({ expandableRow: { ...related, parentParam: "item" } }),
    ],
  ])("rejects %s: %s", (_name, rule, boot) => {
    expect(ruleIdsOf(boot)).toContain(rule);
  });
});

describe("column width and notice link", () => {
  const column = (rest: Loose) =>
    orders({ columns: [{ field: "number", label: "shop:col:number", width: 320, ...rest }] });
  const noticeTo = (screen: string) =>
    orders({ notice: { text: "shop:notice", link: { label: "shop:go", screen } } });

  test.each<[string, () => void]>([
    [
      "width and minWidth on a hint column without table.resizing",
      column({ hint: { emptyLabel: "shop:nothing" }, minWidth: 240 }),
    ],
    ["a notice link to a registered screen", noticeTo("orders")],
  ])("accept %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  test.each<Case>([
    ["width on any other column", "list-table/column-width-without-resizing", column({})],
    ["a notice link to an unknown screen", "dashboard/panel-link-target", noticeTo("nowhere")],
  ])("reject %s: %s", (_name, rule, boot) => {
    expect(ruleIdsOf(boot)).toContain(rule);
  });
});
