// Filters of a list, declared by the screen and driven by the URL: which facets the table gets and
// what a choice changes in the next query. Entity lists and projection lists behave alike.

import { describe, expect, test } from "bun:test";
import {
  type EntityDefinition,
  type ProjectionListScreenDefinition,
  translationValueOtherText,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { EntityListFacetExtraOption } from "@cosmicdrift/kumiko-types/screen";
import { REFERENCE_COMBOBOX_LIMIT } from "../../hooks/reference-limits.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { act, waitFor } from "../../web/__tests__/test-utils.tsx";
import {
  listScreen,
  pagedRows,
  projectionList,
  type ScreenSetup,
  settle,
  shown,
  showScreen,
  table,
  textField,
} from "./_screen-stage.tsx";

const withFields = (fields: EntityDefinition["fields"]): ScreenSetup => ({
  entity: { fields: { name: textField, ...fields } },
});
const RENT_LIST = "app:query:rent:list";
const emptyPage = { rows: [], nextCursor: null };
const select = (...options: string[]) =>
  ({ type: "select", options, filterable: true, required: false }) as const;
const active = { type: "boolean", filterable: true, required: false } as const;
const status = select("open", "done");
const chosen = (field: string, ...value: (string | boolean)[]) => [{ field, op: "in", value }];

/** Mounts the list; `after` runs a change and returns the payload of the query it caused. */
async function openList(definition: Parameters<typeof showScreen>[0], setup: ScreenSetup = {}) {
  const { queries } = showScreen(definition, setup);
  await table();
  await waitFor(() => expect(queries.length).toBeGreaterThan(0));
  await settle();
  const asked = (): Record<string, unknown> => Object(queries.at(-1)?.payload);
  return {
    queries,
    asked,
    async after(change: () => void) {
      const before = queries.length;
      await act(async () => change());
      await waitFor(() => expect(queries.length).toBeGreaterThan(before));
      return asked();
    },
  };
}

const facet = () => shown.table?.filterFacets?.[0];
const choose = (field: string, ...values: string[]) => shown.table?.onFilterChange?.(field, values);

describe("chips of a select facet", () => {
  const all = { id: "all", label: "All", values: [] };

  test("options become chips, extra options stand where their position says", async () => {
    const extraOptions = [
      all,
      { id: "active", label: "Active", values: ["open"], position: "end" as const },
    ];
    const facets = { status: { display: "chips" as const, extraOptions } };
    await openList(listScreen({ facets }), withFields({ status }));
    expect(facet()?.chips?.map(({ id, values }) => [id, values])).toEqual([
      ["all", []],
      ["open", ["open"]],
      ["done", ["done"]],
      ["active", ["open"]],
    ]);
  });

  /** Opens a list with counted status chips; the grouped count query gets `counted`. */
  async function openCounted(counted: object, extraOptions: EntityListFacetExtraOption[] = []) {
    const facet = { display: "chips", showCounts: true, extraOptions } as const;
    const { queries } = await openList(listScreen({ facets: { status: facet } }), {
      ...withFields({ status }),
      answers: { [RENT_LIST]: (payload) => (payload["aggregate"] ? counted : emptyPage) },
    });
    return queries.map(({ payload }) => Object(payload));
  }
  const chipCounts = () => facet()?.chips?.map(({ count }) => count);
  const group = (key: string, count: number) => ({ key, count, measures: [] });

  test("one grouped query without a limit counts every chip, a combined chip sums up", async () => {
    const payloads = await openCounted({ groups: [group("open", 7), group("done", 3)] }, [
      all,
      { id: "active", label: "Active", values: ["open", "done"], position: "end" },
    ]);
    await waitFor(() => expect(chipCounts()).toStrictEqual([10, 7, 3, 10]));
    expect(payloads.filter(({ aggregate }) => aggregate !== undefined)).toEqual([
      { aggregate: { groupBy: "status", measures: [] } },
    ]);
    expect(payloads.filter(({ limit }) => limit === 1)).toStrictEqual([]);
  });

  test("a truncated grouped answer leaves the chips without a count", async () => {
    const payloads = await openCounted({ groups: [group("open", 7)], truncated: true });
    expect(payloads.filter(({ aggregate }) => aggregate !== undefined)).toHaveLength(1);
    expect(chipCounts()).toStrictEqual([undefined, undefined]);
  });

  test("the count leaves the facet's own selection out and keeps the other facets", async () => {
    const { queries } = await openList(
      listScreen({
        facets: { status: { display: "chips", showCounts: true } },
        defaultFilters: { status: ["open"], priority: ["high"] },
      }),
      withFields({ status, priority: select("high", "low") }),
    );
    const counted = queries.find(({ payload }) => Object(payload).aggregate?.groupBy === "status");
    expect(Object(counted?.payload).filters).toEqual(chosen("priority", "high"));
  });

  test("a facet set to false is not shown", async () => {
    await openList(listScreen({ facets: { status: false } }), withFields({ status }));
    expect(shown.table?.filterFacets ?? []).toEqual([]);
  });
});

describe("default filters", () => {
  test("are in the first query and do not come back once the filter was cleared", async () => {
    const { queries, after } = await openList(
      listScreen({ defaultFilters: { status: ["open"] } }),
      withFields({ status }),
    );
    expect(Object(queries[0]?.payload).filters).toEqual(chosen("status", "open"));
    expect((await after(() => choose("status")))["filters"]).toBeUndefined();
  });

  test("a boolean default is sent as a boolean", async () => {
    const definition = listScreen({ defaultFilters: { active: true } });
    const { asked } = await openList(definition, withFields({ active }));
    expect(asked()["filters"]).toEqual(chosen("active", true));
  });
});

describe("boolean and select facets", () => {
  const activeFacet = {
    field: "active",
    type: "boolean",
    label: "app.active",
    trueLabel: "app.active.true",
    falseLabel: "app.active.false",
  } as const;
  const labelled = (trueLabel: string, falseLabel: string) => [
    { value: "true", label: trueLabel },
    { value: "false", label: falseLabel },
  ];

  test.each([
    [
      "a filterable entity field",
      listScreen(),
      "app:entity:rent:field:active",
      labelled(
        "app:entity:rent:field:active:option:true",
        "app:entity:rent:field:active:option:false",
      ),
    ],
    [
      // A label without a translation passes through, also when a language pack is missing.
      "a facet of a projection list",
      projectionList({ facets: [activeFacet] }),
      "app.active",
      labelled("app.active.true", "app.active.false"),
    ],
  ])("%s becomes a facet that filters by a real boolean", async (_what, list, label, options) => {
    const { after } = await openList(list, withFields({ active }));
    expect(shown.table?.filterFacets).toEqual([{ field: "active", label, options }]);
    expect((await after(() => choose("active", "true")))["filters"]).toEqual(
      chosen("active", true),
    );
  });

  test("the fixed filter of the screen is sent as declared", async () => {
    const filter = { field: "tier", op: "eq", value: "gold" } as const;
    const { asked } = await openList(projectionList({ filter }));
    expect(asked()["filter"]).toEqual(filter);
  });

  test("labels of a projection facet are translated when their key exists", async () => {
    const english = kumikoDefaultTranslations["en"] ?? {};
    const textOf = (key: string) => translationValueOtherText(english[key] ?? "");
    const options = [
      { value: "gold", label: "kumiko.actions.cancel" },
      { value: "silver", label: "app.tier.silver" },
    ];
    const tier = { field: "tier", type: "select", label: "kumiko.actions.save", options } as const;
    await openList(projectionList({ facets: [tier] }));
    expect(textOf("kumiko.actions.save")).not.toBe("");
    expect(facet()).toEqual({
      field: "tier",
      label: textOf("kumiko.actions.save"),
      options: [
        { value: "gold", label: textOf("kumiko.actions.cancel") },
        { value: "silver", label: "app.tier.silver" },
      ],
    });
  });
});

describe("reference facet", () => {
  const TENANTS = "app:query:tenant:list";
  const byTenant = projectionList({
    facets: [
      {
        field: "tenantId",
        type: "reference",
        label: "Tenant",
        entity: "tenant",
        labelField: "name",
      },
    ],
  });
  const search = (text: string) => act(async () => facet()?.onSearchChange?.(text));

  test("offers the rows of the referenced entity and filters by the chosen id", async () => {
    const tenants = [
      { id: "t1", name: "Acme" },
      { id: "t2", name: "Globex" },
    ];
    const { after } = await openList(byTenant, { answers: { [TENANTS]: tenants } });
    await waitFor(() =>
      expect(shown.table?.filterFacets).toEqual([
        {
          field: "tenantId",
          label: "Tenant",
          options: [
            { value: "t1", label: "Acme" },
            { value: "t2", label: "Globex" },
          ],
          onSearchChange: expect.any(Function),
          searching: false,
        },
      ]),
    );
    expect((await after(() => choose("tenantId", "t1")))["filters"]).toEqual(
      chosen("tenantId", "t1"),
    );
  });

  describe("with more rows than the first option page", () => {
    const tenants = Array.from({ length: 300 }, (_, index) => ({
      id: `t${index + 1}`,
      name: `Tenant ${index + 1}`,
    }));
    const tenant250 = { value: "t250", label: "Tenant 250" };
    const answers = {
      [TENANTS]: (payload: Readonly<Record<string, unknown>>) => {
        const wanted = String(payload["search"] ?? "");
        return pagedRows(tenants.filter(({ name }) => name.includes(wanted)))(payload);
      },
    };

    test("a search finds a later row, choosing it filters the list", async () => {
      const { asked } = await openList(byTenant, { answers });
      await waitFor(() => expect(facet()?.options).toHaveLength(REFERENCE_COMBOBOX_LIMIT));
      expect(facet()?.options).not.toContainEqual(tenant250);

      await search("Tenant 250");
      await waitFor(() => expect(facet()?.options).toEqual([tenant250]));
      await act(async () => choose("tenantId", "t250"));
      await waitFor(() => expect(asked()["filters"]).toEqual(chosen("tenantId", "t250")));
    });

    test("a value chosen in the URL keeps its label", async () => {
      await openList(byTenant, { answers, url: { "rent-list.f.tenantId": "t250" } });
      await waitFor(() => expect(facet()?.options).toContainEqual(tenant250));
      expect(facet()?.options).toHaveLength(REFERENCE_COMBOBOX_LIMIT + 1);
    });
  });

  test("a field with an optionsQuery asks that handler for options and chosen rows", async () => {
    const OPTIONS = "app:query:tenant-options";
    const fields: EntityDefinition["fields"] = {
      tenantId: {
        type: "reference",
        entity: "tenant",
        labelField: "name",
        optionsQuery: OPTIONS,
        filterable: true,
        required: false,
      },
    };
    const rows = [
      { id: "a1", label: "Alpha GmbH" },
      { id: "b2", label: "Beta AG" },
    ];
    type OptionsPayload = { readonly search?: string; readonly ids?: readonly string[] };
    const { queries } = await openList(listScreen(), {
      ...withFields(fields),
      url: { "rent-list.f.tenantId": "b2" },
      answers: {
        [OPTIONS]: ({ search: text = "", ids }: OptionsPayload) =>
          rows.filter(({ id, label }) => label.includes(text) && (ids?.includes(id) ?? true)),
      },
    });
    const beta = { value: "b2", label: "Beta AG" };
    await waitFor(() =>
      expect(facet()?.options).toEqual([{ value: "a1", label: "Alpha GmbH" }, beta]),
    );
    expect(queries.map(({ type }) => type)).not.toContain(TENANTS);
    await search("Beta");
    await waitFor(() => expect(facet()?.options).toEqual([beta]));
  });
});

// The two bounds travel as the params the screen declares, not in `filters`.
describe("date range facet", () => {
  const events: ProjectionListScreenDefinition = projectionList({
    facets: [
      { field: "createdAt", type: "dateRange", label: "When", params: { from: "from", to: "to" } },
    ],
  });
  const inVienna = createStaticLocaleResolver({ locale: "de-DE", timeZone: "Europe/Vienna" });
  const frame: ScreenSetup["frame"] = (view) => (
    <LocaleProvider resolver={inVienna}>{view}</LocaleProvider>
  );
  const range = (from: string, to: string) => [{ field: "createdAt", label: "When", from, to }];
  const pick = (bound: "from" | "to", day: string) =>
    shown.table?.onDateRangeChange?.("createdAt", bound, day);

  test("is no dropdown, but the reset stays reachable", async () => {
    const { asked } = await openList(events);
    expect(shown.table?.dateRangeFacets).toEqual(range("", ""));
    expect(shown.table?.filterFacets).toBeUndefined();
    expect(shown.table?.onFilterReset).toBeDefined();
    expect(asked()).not.toHaveProperty("from");
  });

  test("only the picked bound is sent, as an instant in the viewer's zone", async () => {
    const { after } = await openList(events, { frame });
    const payload = await after(() => pick("to", "2020-06-14"));
    expect(payload["to"]).toBe("2020-06-14T21:59:59.999999999Z");
    expect(payload).not.toHaveProperty("from");
    expect(payload).not.toHaveProperty("filters");
    expect(shown.table?.dateRangeFacets).toEqual(range("", "2020-06-14"));
  });

  test("a start after the end moves the end, so no inverted range is asked", async () => {
    const { after } = await openList(events, { frame });
    await after(() => pick("to", "2020-06-14"));
    const payload = await after(() => pick("from", "2020-06-20"));
    expect(shown.table?.dateRangeFacets).toEqual(range("2020-06-20", "2020-06-20"));
    expect(payload).toMatchObject({
      from: "2020-06-19T22:00:00Z",
      to: "2020-06-20T21:59:59.999999999Z",
    });
  });
});

// A query parameter without options: a link sets it in the URL, a chip only removes it.
describe("param facet", () => {
  const log = projectionList({ facets: [{ field: "tokenId", type: "param", label: "Token" }] });
  const chip = (valueText: string) => [{ field: "tokenId", label: "Token", valueText }];
  const labelled = { "rent-list.f.tokenId": "t-1", "rent-list.fl.tokenId": "n8n Growth team" };

  test.each([
    ["the label the link gave", labelled, "t-1", "n8n Growth team"],
    ["the raw value without a label", { "rent-list.f.tokenId": "t-1" }, "t-1", "t-1"],
    [
      "a value with a comma, whole",
      { "rent-list.f.tokenId": "Muller, A" },
      "Muller, A",
      "Muller, A",
    ],
  ])("the chip shows %s, the value is its own param", async (_what, url, sent, text) => {
    const { asked } = await openList(log, { url });
    expect(shown.table?.paramFilters).toEqual(chip(text));
    expect(shown.table?.filterFacets).toBeUndefined();
    expect(asked()["tokenId"]).toBe(sent);
    expect(asked()).not.toHaveProperty("filters");
  });

  test("removing the chip drops the param from the next query", async () => {
    const { after } = await openList(log, { url: labelled });
    const payload = await after(() => shown.table?.onParamFilterRemove?.("tokenId"));
    expect(payload).not.toHaveProperty("tokenId");
    expect(shown.table?.paramFilters).toBeUndefined();
  });

  test("a value for a field the screen does not declare is ignored", async () => {
    const { asked } = await openList(log, { url: { "rent-list.f.unknown": "x" } });
    expect(shown.table?.paramFilters).toBeUndefined();
    expect(asked()).not.toHaveProperty("unknown");
    expect(asked()).not.toHaveProperty("filters");
  });
});
