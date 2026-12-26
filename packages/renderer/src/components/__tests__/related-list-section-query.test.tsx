// What a related list asks its query for, and the order of the rows it answers with.

import { describe, expect, test } from "bun:test";
import {
  createDateField,
  createEntity,
  createReferenceField,
} from "@cosmicdrift/kumiko-framework/engine";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import {
  type Rows,
  type SectionOverrides,
  settle,
  showRelatedList,
} from "./_related-list-stage.tsx";

const statusFacet = {
  field: "status",
  type: "select",
  label: "Status",
  options: [
    { value: "active", label: "Active" },
    { value: "ended", label: "Ended" },
  ],
} as const;
const onlyActive = [{ field: "status", op: "in", value: ["active"] }];

// Short lists offer no filters, so the answer is longer than that.
const longList = {
  rows: Array.from({ length: 6 }, (_, i) => ({ id: `r${i}` })),
  nextCursor: null,
};

describe("search and facets", () => {
  const searchBox = () => screen.queryByTestId("render-list-search");

  /** Shows the list, types a search and returns the payload it leads to. */
  async function searchAli(overrides: SectionOverrides, hideTitle = false) {
    const { listCalls, table } = await showRelatedList(
      { searchable: true, ...overrides },
      {
        props: { hideTitle },
        // Short lists draw no search field, so the unsearched answer is longer than that.
        answer: (call) => ({
          rows: Array.from({ length: "search" in call.payload ? 1 : 6 }, (_, i) => ({
            id: `r${i}`,
            name: "Alice",
          })),
          nextCursor: null,
        }),
      },
    );
    fireEvent.change(screen.getByTestId("render-list-search"), { target: { value: "ali" } });
    // The search box waits for a pause in typing.
    await waitFor(() => expect(listCalls()).toHaveLength(2), { timeout: 2000 });
    await settle();
    expect(table().rows).toHaveLength(1);
    return listCalls().at(-1)?.payload;
  }

  test.each([
    ["stacked", false],
    ["in a tab", true],
  ])("a typed search is sent, %s", async (_name, hideTitle) => {
    expect(await searchAli({}, hideTitle)).toMatchObject({ search: "ali" });
  });

  test("without searchable there is no search box and no search key", async () => {
    const { listCalls } = await showRelatedList();
    expect(searchBox()).toBeNull();
    expect(listCalls().map(({ payload }) => "search" in payload)).toEqual([false]);
  });

  test("a picked facet value is sent, a reset drops it", async () => {
    const { change, listCalls } = await showRelatedList({ facets: [statusFacet] });
    await change((table) => table.onFilterChange?.("status", ["active"]));
    expect(listCalls().at(-1)?.payload["filters"]).toEqual(onlyActive);
    await change((table) => table.onFilterReset?.());
    expect(listCalls()).toHaveLength(3);
    expect(listCalls().at(-1)?.payload["filters"]).toBeUndefined();
  });

  test("a boolean facet sends a real boolean", async () => {
    const paid = { field: "paid", type: "boolean", label: "Paid" } as const;
    const facets = [{ ...paid, trueLabel: "Yes", falseLabel: "No" }];
    const { change, table, listCalls } = await showRelatedList(
      { facets },
      { answer: () => longList },
    );
    const options = table().filterFacets?.[0]?.options ?? [];
    expect(options.map((option) => option.label)).toEqual(["Yes", "No"]);
    await change((props) => props.onFilterChange?.("paid", [options[0]?.value ?? ""]));
    const isPaid = { field: "paid", op: "in", value: [true] };
    expect(listCalls().at(-1)?.payload["filters"]).toEqual([isPaid]);
  });

  test("defaultFilters ride along on the first query", async () => {
    const { listCalls } = await showRelatedList({
      facets: [{ ...statusFacet, display: "chips" }],
      defaultFilters: { status: ["active"] },
    });
    expect(listCalls()[0]?.payload["filters"]).toEqual(onlyActive);
  });

  test("a reference facet offers the referenced records and filters by id", async () => {
    const tenant = { field: "name", type: "reference", label: "Tenant", entity: "tenant" } as const;
    const { table, change, listCalls } = await showRelatedList(
      { facets: [{ ...tenant, labelField: "name" }] },
      {
        props: { hideTitle: true },
        answer: ({ type }) =>
          type === "orders:query:tenant:list"
            ? { rows: [{ id: "t1", name: "Acme" }], nextCursor: null }
            : longList,
      },
    );
    expect(table().filterFacets).toEqual([
      {
        field: "name",
        label: "Tenant",
        options: [{ value: "t1", label: "Acme" }],
        onSearchChange: expect.any(Function),
        searching: false,
      },
    ]);
    await change((props) => props.onFilterChange?.("name", ["t1"]));
    expect(listCalls().at(-1)?.payload["filters"]).toEqual([
      { field: "name", op: "in", value: ["t1"] },
    ]);
  });

  describe("with parentFilter", () => {
    const ownOrder = { filter: { field: "parentId", op: "eq", value: "order-1" }, limit: 25 };
    const section = {
      parentFilter: { field: "parentId" },
      pageSize: 25,
      searchable: true,
      facets: [statusFacet],
    };

    test("the parent is an eq filter and no key of its own; a facet adds to it", async () => {
      const { change, listCalls } = await showRelatedList(section);
      expect(listCalls()[0]?.payload).toEqual(ownOrder);
      await change((table) => table.onFilterChange?.("status", ["active"]));
      expect(listCalls().at(-1)?.payload).toEqual({ ...ownOrder, filters: onlyActive });
    });

    test("a search adds to it", async () => {
      expect(await searchAli(section)).toEqual({ ...ownOrder, search: "ali" });
    });
  });
});

const itemFeature = (
  fields: Parameters<typeof createEntity>[0]["fields"],
): { readonly features: readonly FeatureSchema[] } => {
  const item = createEntity({ name: "item", fields });
  return { features: [{ featureName: "orders", entities: { item }, screens: [] }] };
};

const ascBy = (field: string, extra: SectionOverrides = {}): SectionOverrides => ({
  columns: [{ field, sortable: true }],
  defaultSort: { field, dir: "asc" },
  ...extra,
});

// Money rows reach the client rehydrated, as { amount (minor units), currency }.
const money = (amount: number, currency = "EUR") => ({ amount, currency });
const moneyColumns = [{ field: "amount", sortable: true, valueType: "money" as const }];
const moneyAsc = ascBy("amount", { columns: moneyColumns });

/** Rows r1, r2, … with these values of one field; undefined leaves the field out. */
const rowsOf = (field: string, ...values: readonly unknown[]): Rows =>
  values.map((value, index) => ({
    id: `r${index + 1}`,
    ...(value !== undefined && { [field]: value }),
  }));

describe("sorting the loaded rows", () => {
  const amounts = rowsOf("amount", 300, 100, 200);
  const offers = rowsOf("amount", money(120000), money(98000), money(150000));
  const mixedCurrencies = rowsOf("amount", money(500, "USD"), money(300), money(400, "USD"));
  const sameSecond = ["2026-03-01T10:00:00.5Z", "2026-03-01T10:00:00Z", "2026-03-01T10:00:00.25Z"];
  const inNewYork = {
    at: "2026-03-01T09:00:00",
    tz: "America/New_York",
    utc: "2026-03-01T14:00:00Z",
  };
  const inBerlin = { at: "2026-03-01T10:00:00", tz: "Europe/Berlin", utc: "2026-03-01T09:00:00Z" };
  const sortNulls = itemFeature({ dueDate: createDateField({ sortNulls: "first" }) });

  test.each<[string, Rows, SectionOverrides, string[]]>([
    ["defaultSort sorts by the column", amounts, ascBy("amount"), ["r2", "r3", "r1"]],
    [
      "without defaultSort the query order stays",
      amounts,
      { columns: [{ field: "amount" }] },
      ["r1", "r2", "r3"],
    ],
    ["money by amount", offers, moneyAsc, ["r2", "r1", "r3"]],
    [
      "mixed currencies by amount alone, like the server's column sort",
      mixedCurrencies,
      moneyAsc,
      ["r2", "r3", "r1"],
    ],
    [
      "a locatedTimestamp by the instant, not the local wall clock",
      rowsOf("pickup", inNewYork, inBerlin),
      ascBy("pickup"),
      ["r2", "r1"],
    ],
    [
      "timestamps within one second by their fraction, whatever its digit count",
      rowsOf("createdAt", ...sameSecond),
      ascBy("createdAt"),
      ["r2", "r3", "r1"],
    ],
    [
      "booleans false before true, like Postgres",
      rowsOf("active", true, false),
      ascBy("active"),
      ["r2", "r1"],
    ],
    [
      "a declared sortNulls places empty values like the server list",
      rowsOf("dueDate", "2026-02-01", null, "2026-01-01"),
      ascBy("dueDate", { entity: "orders:item" }),
      ["r2", "r3", "r1"],
    ],
  ])("%s", async (_name, rows, section, order) => {
    const { rowIds } = await showRelatedList(section, { rows, ...sortNulls });
    expect(rowIds()).toEqual(order);
  });

  test.each<[string, Rows, string[], string[]]>([
    ["money", offers, ["r2", "r1", "r3"], ["r3", "r1", "r2"]],
    [
      "empty values like the server list: last ascending, first descending",
      rowsOf("amount", money(200), undefined, money(100)),
      ["r3", "r1", "r2"],
      ["r2", "r1", "r3"],
    ],
    [
      "equal values by id, the server list's tie order",
      ["id-c", "id-a", "id-b"].map((id) => ({ id, amount: money(id === "id-b" ? 50 : 100) })),
      ["id-b", "id-a", "id-c"],
      ["id-a", "id-c", "id-b"],
    ],
  ])("a header click turns the order around: %s", async (_name, rows, ascending, descending) => {
    const { rowIds, change } = await showRelatedList(moneyAsc, { rows });
    expect(rowIds()).toEqual(ascending);
    await change((table) => table.onSortChange?.({ field: "amount", dir: "desc" }));
    expect(rowIds()).toEqual(descending);
  });

  test("a header click sorts a list without a defaultSort", async () => {
    const { rowIds, change } = await showRelatedList({ columns: moneyColumns }, { rows: offers });
    await change((table) => table.onSortChange?.({ field: "amount", dir: "desc" }));
    expect(rowIds()).toEqual(["r3", "r1", "r2"]);
  });

  test("a reference column the query cannot sort by label offers no sort by uuid", async () => {
    const reference = { entity: "contact", personal: false, reason: "test_fixture" } as const;
    const contactId = createReferenceField(reference);
    const { table, rowIds, change } = await showRelatedList(
      {
        ...ascBy("contactId", { entity: "orders:item", serverSortFields: [] }),
        columns: ["contactId", "dueDate"].map((field) => ({ field, sortable: true })),
      },
      {
        rows: [
          { id: "r1", contactId: "c9", dueDate: "2026-02-01" },
          { id: "r2", contactId: "c1", dueDate: "2026-01-01" },
        ],
        ...itemFeature({ contactId, dueDate: createDateField() }),
      },
    );
    // The source field of dueDate declares no `sortable`; the flag of the column counts.
    const sortable = table().columns.filter((column) => column.sortable);
    expect(sortable.map((column) => column.field)).toEqual(["dueDate"]);
    expect(rowIds()).toEqual(["r1", "r2"]);
    await change((props) => props.onSortChange?.({ field: "dueDate", dir: "asc" }));
    expect(rowIds()).toEqual(["r2", "r1"]);
  });
});

// The stub answers every page in one fixed order; the server's order is final.
describe("a sort the query handles", () => {
  const rows = rowsOf("amount", 300, 100, 200);
  const columns = [{ field: "amount", sortable: true }];

  test("a header click reloads with the sort and keeps the server order", async () => {
    const { listCalls, change, rowIds } = await showRelatedList(
      { columns, serverSortFields: ["amount"] },
      { rows },
    );
    expect(listCalls().map(({ payload }) => "sort" in payload)).toEqual([false]);
    await change((table) => table.onSortChange?.({ field: "amount", dir: "desc" }));
    expect(listCalls().at(-1)?.payload).toMatchObject({ sort: "amount", sortDirection: "desc" });
    expect(rowIds()).toEqual(["r1", "r2", "r3"]);
  });

  const serverSortFields = ["amount", "insertedAt"];
  test.each<[string, SectionOverrides, object]>([
    [
      "defaultSort goes with the first load",
      ascBy("amount", { serverSortFields, pageSize: 2 }),
      { limit: 2, sort: "amount", sortDirection: "asc" },
    ],
    [
      "without a sort the query is asked for creation order",
      { columns, serverSortFields },
      { sort: "insertedAt", sortDirection: "asc" },
    ],
  ])("%s", async (_name, section, payload) => {
    const { listCalls, rowIds } = await showRelatedList(section, { rows });
    expect(listCalls()[0]?.payload).toMatchObject(payload);
    expect(rowIds()).toEqual(["r1", "r2", "r3"]);
  });
});
