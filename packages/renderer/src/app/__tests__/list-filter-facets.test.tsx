// ProjectionListBody had neither `filter` nor faceted filters —
// only EntityListBody did (see kumiko-screen.tsx's buildFilterPayload/
// buildFilterFacets doc). This proves both directions of the fix: entityList
// keeps its exact pre-refactor payload/facet behavior after the shared
// function extraction, and projectionList gains the same capability —
// screen.filter and screen.facets reach payload.filter/payload.filters,
// with boolean facets coerced from URL-state strings to real booleans.

import { describe, expect, test } from "bun:test";
import {
  type EntityDefinition,
  type EntityListScreenDefinition,
  type ProjectionListScreenDefinition,
  translationValueOtherText,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, render, waitFor } from "@testing-library/react";
import { type ComponentType, type ReactNode, useState } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { REFERENCE_COMBOBOX_LIMIT } from "../../hooks/reference-limits.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import { createMockDispatcher, createStubNav, createStubPrimitives } from "../../testing.ts";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import { NavProvider } from "../nav.tsx";

let capturedProps: DataTableProps | undefined;
const captureDataTable: ComponentType<DataTableProps> = (props) => {
  capturedProps = props;
  return null;
};
// Indirection defeats TS narrowing `capturedProps` to `undefined` at read
// sites — the compiler can't see that `captureDataTable` (a React render
// callback) reassigns it between the reset and the read.
const getCapturedProps = (): DataTableProps | undefined => capturedProps;
const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const testPrimitives = createStubPrimitives({
  Button: noop,
  Banner: passChildren,
  Field: passChildren,
  Input: noop,
  DataTable: captureDataTable,
  Form: passChildren,
  Section: passChildren,
  Card: passChildren,
  Grid: passChildren,
  GridCell: passChildren,
  Text: passChildren,
  Heading: noop,
  Dialog: noop,
  Modal: noop,
  Lightbox: noop,
  ConfigSourceBadge: noop,
  ConfigCascadeView: noop,
  Link: noop,
});

let queryCalls: Array<{ readonly type: string; readonly payload: unknown }> = [];

// Stateful nav so setSearchParams (called by useListUrlState.setFilter)
// actually re-renders the tree — a plain mock object wouldn't trigger React,
// and toggling a facet would never reach a second query() call.
function StatefulNav({
  children,
  initialParams,
}: {
  readonly children: ReactNode;
  readonly initialParams: Record<string, string>;
}): ReactNode {
  const [params, setParams] = useState<Record<string, string>>(initialParams);
  const value = createStubNav({
    route: { screenId: "unused" },
    searchParams: params,
    setSearchParams: (updates) => {
      setParams((prev) => {
        const next = { ...prev };
        for (const [k, v] of Object.entries(updates)) {
          if (v === null) delete next[k];
          else next[k] = v;
        }
        return next;
      });
    },
  });
  return <NavProvider value={value}>{children}</NavProvider>;
}

type ShowOptions = {
  readonly featureName?: string;
  readonly entities?: FeatureSchema["entities"];
  readonly params?: Record<string, string>;
  readonly timeZone?: string;
  readonly rows?: (type: string, payload: unknown) => readonly unknown[];
};

function show(
  screen: EntityListScreenDefinition | ProjectionListScreenDefinition,
  options: ShowOptions = {},
): void {
  const { featureName = "ledger", entities = {}, timeZone = "UTC", rows = () => [] } = options;
  const schema: FeatureSchema = { featureName, entities, screens: [screen] };
  queryCalls = [];
  capturedProps = undefined;
  const dispatcher = createMockDispatcher({
    query: async (type: string, payload: unknown) => {
      queryCalls.push({ type, payload });
      return { isSuccess: true, data: { rows: rows(type, payload), nextCursor: null } };
    },
  });
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de-DE", timeZone })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <StatefulNav initialParams={options.params ?? {}}>
          <PrimitivesProvider value={testPrimitives}>
            <KumikoScreen schema={schema} qn={`${featureName}:screen:${screen.id}`} />
          </PrimitivesProvider>
        </StatefulNav>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

const lastPayload = () => queryCalls.at(-1)?.payload;
const firstFacet = () => getCapturedProps()?.filterFacets?.[0];

async function tableProps(): Promise<DataTableProps> {
  await waitFor(() => expect(capturedProps).toBeDefined());
  const props = getCapturedProps();
  if (props === undefined) throw new Error("DataTable was not rendered");
  return props;
}

/** Runs a DataTable callback and returns the payload of the query it triggered. */
async function payloadAfter(change: () => void): Promise<unknown> {
  const before = queryCalls.length;
  await act(async () => change());
  await waitFor(() => expect(queryCalls.length).toBeGreaterThan(before));
  return lastPayload();
}

const memberList = (
  columns: string[],
  extra: Partial<ProjectionListScreenDefinition> = {},
): ProjectionListScreenDefinition => ({
  id: "member-list",
  type: "projectionList",
  query: "ledger:query:member:list",
  columns,
  ...extra,
});

const memberEntityList: EntityListScreenDefinition = {
  id: "member-list",
  type: "entityList",
  entity: "member",
  columns: ["tenantId"],
};

const activeFilter = { filters: [{ field: "active", op: "in", value: [true] }] };

describe("entityList facets — unchanged after the shared buildFilterFacets/buildFilterPayload extraction", () => {
  test("a filterable boolean field renders as a facet, and toggling it sends a coerced boolean in payload.filters", async () => {
    const entity: EntityDefinition = {
      name: "entity",
      fields: { active: { type: "boolean", filterable: true, required: false } },
    };
    show(
      { id: "unit-list", type: "entityList", entity: "unit", columns: ["active"] },
      { featureName: "units", entities: { unit: entity } },
    );

    const props = await tableProps();
    expect(props.filterFacets).toHaveLength(1);
    expect(props.filterFacets?.[0]?.field).toBe("active");
    expect(props.filterFacets?.[0]?.options).toEqual([
      { value: "true", label: expect.any(String) },
      { value: "false", label: expect.any(String) },
    ]);

    const payload = await payloadAfter(() => props.onFilterChange?.("active", ["true"]));
    expect(payload).toMatchObject(activeFilter);
  });
});

describe("projectionList filter + facets", () => {
  test("screen.filter is sent verbatim in the query payload", async () => {
    const filter = { field: "tier", op: "eq", value: "gold" } as const;
    show(memberList(["status"], { filter }));

    await waitFor(() => expect(queryCalls.length).toBeGreaterThan(0));
    expect(queryCalls[0]?.payload).toMatchObject({ filter });
  });

  test("a boolean facet renders with the screen's explicit labels, and toggling it sends a coerced boolean in payload.filters", async () => {
    const facet = {
      field: "active",
      type: "boolean",
      label: "Active",
      trueLabel: "Active",
      falseLabel: "Inactive",
    } as const;
    show(memberList(["active"], { facets: [facet] }));

    const props = await tableProps();
    const options = [
      { value: "true", label: "Active" },
      { value: "false", label: "Inactive" },
    ];
    expect(props.filterFacets).toEqual([{ field: "active", label: "Active", options }]);

    const payload = await payloadAfter(() => props.onFilterChange?.("active", ["true"]));
    expect(payload).toMatchObject(activeFilter);
  });

  // Labels without a translation key must pass through unchanged — otherwise shipping
  // translate() alone regresses Members filters to raw keys when locale packs are missing.
  test("projection facet labels without a translation key pass through unchanged", async () => {
    const tierOptions = [
      { value: "gold", label: "ledger.member.tier.gold" },
      { value: "silver", label: "ledger.member.tier.silver" },
    ];
    show(
      memberList(["tier", "active"], {
        facets: [
          { field: "tier", type: "select", label: "ledger.member.tier", options: tierOptions },
          {
            field: "active",
            type: "boolean",
            label: "ledger.member.active",
            trueLabel: "ledger.member.active.true",
            falseLabel: "ledger.member.active.false",
          },
        ],
      }),
    );

    const props = await tableProps();
    expect(props.filterFacets).toEqual([
      { field: "tier", label: "ledger.member.tier", options: tierOptions },
      {
        field: "active",
        label: "ledger.member.active",
        options: [
          { value: "true", label: "ledger.member.active.true" },
          { value: "false", label: "ledger.member.active.false" },
        ],
      },
    ]);
  });

  test("projection facet labels resolve when a translation key exists", async () => {
    show(
      memberList(["tier"], {
        facets: [
          {
            field: "tier",
            type: "select",
            label: "kumiko.actions.save",
            options: [{ value: "gold", label: "kumiko.actions.cancel" }],
          },
        ],
      }),
    );

    const facet = (await tableProps()).filterFacets?.[0];
    // The harness renders de-DE, but only the `en` default bundle ships in the
    // framework (de lives in a locale package), so de-DE resolves through it.
    const en = kumikoDefaultTranslations["en"];
    if (en === undefined) throw new Error("missing en default translations");
    const save = en["kumiko.actions.save"];
    const cancel = en["kumiko.actions.cancel"];
    expect(facet?.label).toBe(save === undefined ? undefined : translationValueOtherText(save));
    expect(facet?.options?.[0]?.label).toBe(
      cancel === undefined ? undefined : translationValueOtherText(cancel),
    );
  });

  const tenantFacet = {
    field: "tenantId",
    type: "reference",
    label: "Tenant",
    entity: "tenant",
    labelField: "name",
  } as const;
  const tenantMemberList = memberList(["tenantId"], { facets: [tenantFacet] });

  test("a reference facet loads its options from the referenced entity's list query, and selecting one sends an id filter", async () => {
    const tenantRows = [
      { id: "t1", name: "Acme" },
      { id: "t2", name: "Globex" },
    ];
    show(tenantMemberList, {
      rows: (type) => (type === "ledger:query:tenant:list" ? tenantRows : []),
    });

    await waitFor(() =>
      expect(queryCalls.some((c) => c.type === "ledger:query:tenant:list")).toBe(true),
    );
    await waitFor(() => expect(firstFacet()?.options).toHaveLength(2));
    const props = await tableProps();
    expect(props.filterFacets).toEqual([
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
    ]);

    const payload = await payloadAfter(() => props.onFilterChange?.("tenantId", ["t1"]));
    expect(payload).toMatchObject({ filters: [{ field: "tenantId", op: "in", value: ["t1"] }] });
  });

  describe("reference facet beyond the first option page", () => {
    const tenants = Array.from({ length: 300 }, (_, i) => ({
      id: `t${i + 1}`,
      name: `Tenant ${i + 1}`,
    }));

    // Mirrors an entity list handler: `search` narrows by name, `id in` by id, `limit` caps.
    function answerTenantList(type: string, payload: unknown) {
      if (type !== "ledger:query:tenant:list") return [];
      const { search, limit, filters } = payload as {
        readonly search?: string;
        readonly limit: number;
        readonly filters?: readonly { field: string; op: string; value: readonly string[] }[];
      };
      const idFilter = filters?.find((filter) => filter.field === "id" && filter.op === "in");
      const matching = tenants.filter(
        (row) =>
          (search === undefined || row.name.includes(search)) &&
          (idFilter === undefined || idFilter.value.includes(row.id)),
      );
      return matching.slice(0, limit);
    }

    const tenant250 = { value: "t250", label: "Tenant 250" };

    test("searching finds a row beyond the first page and selecting it filters the list", async () => {
      show(tenantMemberList, { rows: answerTenantList });
      await waitFor(() => expect(firstFacet()?.options).toHaveLength(REFERENCE_COMBOBOX_LIMIT));
      const initialFacet = firstFacet();
      expect(initialFacet?.options.some((option) => option.value === "t250")).toBe(false);

      await act(async () => {
        initialFacet?.onSearchChange?.("Tenant 250");
      });
      await waitFor(() => expect(firstFacet()?.options).toEqual([tenant250]));

      await act(async () => {
        getCapturedProps()?.onFilterChange?.("tenantId", ["t250"]);
      });
      await waitFor(() =>
        expect(lastPayload()).toMatchObject({
          filters: [{ field: "tenantId", op: "in", value: ["t250"] }],
        }),
      );
    });

    test("a value chosen from the URL keeps its label although it is not on the first page", async () => {
      show(tenantMemberList, {
        rows: answerTenantList,
        params: { "member-list.f.tenantId": "t250" },
      });
      await waitFor(() => expect(firstFacet()?.options).toContainEqual(tenant250));
      expect(firstFacet()?.options).toHaveLength(REFERENCE_COMBOBOX_LIMIT + 1);
    });
  });

  test("a reference facet on a field with an optionsQuery asks that handler for options and chosen rows", async () => {
    const optionsRows = [
      { id: "a1", label: "Alpha GmbH" },
      { id: "b2", label: "Beta AG" },
    ];
    const entity = {
      name: "entity",
      fields: {
        tenantId: {
          type: "reference",
          entity: "tenant",
          labelField: "name",
          optionsQuery: "ledger:query:tenant-options",
          filterable: true,
          required: false,
        },
      },
    } as unknown as EntityDefinition;
    show(memberEntityList, {
      entities: { member: entity },
      params: { "member-list.f.tenantId": "b2" },
      rows: (type, payload) => {
        if (type !== "ledger:query:tenant-options") return [];
        const { search, ids } = payload as { search?: string; ids?: readonly string[] };
        return optionsRows.filter(
          (row) =>
            (search === undefined || row.label.includes(search)) &&
            (ids === undefined || ids.includes(row.id)),
        );
      },
    });
    const alpha = { value: "a1", label: "Alpha GmbH" };
    const beta = { value: "b2", label: "Beta AG" };
    await waitFor(() => expect(firstFacet()?.options).toEqual([alpha, beta]));
    expect(queryCalls.some((call) => call.type === "ledger:query:tenant:list")).toBe(false);

    await act(async () => {
      firstFacet()?.onSearchChange?.("Beta");
    });
    await waitFor(() => expect(firstFacet()?.options).toEqual([beta]));
  });
});

// A dateRange facet is the first facet that does NOT travel in payload.filters — its two bounds
// go out as the top-level params the screen declares. A screen may declare it as its only facet,
// so the wiring must not hang off the option-facet path.
describe("projectionList dateRange facet", () => {
  const dateRangeScreen: ProjectionListScreenDefinition = {
    id: "event-list",
    type: "projectionList",
    query: "ledger:query:event:list",
    columns: ["createdAt"],
    facets: [
      { field: "createdAt", type: "dateRange", label: "When", params: { from: "from", to: "to" } },
    ],
  };
  const whenFacet = (from: string, to: string) => ({
    field: "createdAt",
    label: "When",
    from,
    to,
  });
  const pickBound = (bound: "from" | "to", value: string) =>
    getCapturedProps()?.onDateRangeChange?.("createdAt", bound, value);

  test("reaches the DataTable as a dateRange facet, not as a filter dropdown", async () => {
    show(dateRangeScreen);

    const props = await tableProps();
    expect(props.dateRangeFacets).toEqual([whenFacet("", "")]);
    expect(props.filterFacets).toBeUndefined();
    // Reset still has to be reachable on a dateRange-only screen.
    expect(props.onFilterReset).toBeDefined();
    expect(queryCalls[0]?.payload).not.toHaveProperty("from");
  });

  test("picking a bound sends it as the declared query param, in the viewer's zone", async () => {
    show(dateRangeScreen, { timeZone: "Europe/Vienna" });
    await tableProps();

    const payload = await payloadAfter(() => pickBound("to", "2020-06-14"));
    // Open interval: only the bound the user picked travels.
    expect(payload).toMatchObject({ to: "2020-06-14T21:59:59.999999999Z" });
    expect(payload).not.toHaveProperty("from");
    expect(payload).not.toHaveProperty("filters");
    expect(getCapturedProps()?.dateRangeFacets).toEqual([whenFacet("", "2020-06-14")]);
  });

  test("a `from` past the current `to` is clamped before it can reach the handler's refine", async () => {
    show(dateRangeScreen, { timeZone: "Europe/Vienna" });

    await tableProps();
    await act(async () => {
      pickBound("to", "2020-06-14");
    });
    await act(async () => {
      pickBound("from", "2020-06-20");
    });
    await waitFor(() =>
      expect(getCapturedProps()?.dateRangeFacets).toEqual([whenFacet("2020-06-20", "2020-06-20")]),
    );
    const payload = lastPayload() as Record<string, string>;
    const from = payload["from"];
    const to = payload["to"];
    expect(from).toBeString();
    expect(to).toBeString();
    expect((from ?? "") <= (to ?? "")).toBe(true);
  });
});

// A param facet is a query parameter without options: a navigation target sets it in the URL, the
// value travels as the top-level key (not in `filters`), and it shows as a chip that only removes it.
describe("projectionList param facet", () => {
  const paramScreen: ProjectionListScreenDefinition = {
    id: "log-list",
    type: "projectionList",
    query: "audit:query:log:list",
    columns: ["createdAt"],
    facets: [{ field: "tokenId", type: "param", label: "Token" }],
  };
  const params = { "log-list.f.tokenId": "t-1", "log-list.fl.tokenId": "n8n Wachstumsteam" };
  const showLog = (urlParams: Record<string, string>) =>
    show(paramScreen, { featureName: "audit", params: urlParams });
  const chips = () => getCapturedProps()?.paramFilters;

  test("the value is sent as its own query param and the chip shows the label the target gave", async () => {
    showLog(params);

    await waitFor(() => expect(chips()).toBeDefined());
    expect(chips()).toEqual([{ field: "tokenId", label: "Token", valueText: "n8n Wachstumsteam" }]);
    expect(getCapturedProps()?.filterFacets).toBeUndefined();
    expect(lastPayload()).toMatchObject({ tokenId: "t-1" });
    expect(lastPayload()).not.toHaveProperty("filters");
  });

  test("without a label the chip shows the raw value", async () => {
    showLog({ "log-list.f.tokenId": "t-1" });
    await waitFor(() => expect(chips()?.[0]?.valueText).toBe("t-1"));
  });

  test("a value with a comma is sent whole, not cut at the comma", async () => {
    showLog({ "log-list.f.tokenId": "Müller, Anna" });
    await waitFor(() => expect(lastPayload()).toMatchObject({ tokenId: "Müller, Anna" }));
    expect(chips()?.[0]?.valueText).toBe("Müller, Anna");
  });

  test("removing the chip drops the param from the next query", async () => {
    showLog(params);
    await waitFor(() => expect(chips()).toBeDefined());

    await act(async () => {
      getCapturedProps()?.onParamFilterRemove?.("tokenId");
    });
    await waitFor(() => expect(chips()).toBeUndefined());
    expect(lastPayload()).not.toHaveProperty("tokenId");
  });

  test("a value for a field the screen does not declare is ignored", async () => {
    showLog({ "log-list.f.unknown": "x" });
    await waitFor(() => expect(queryCalls.length).toBeGreaterThan(0));
    expect(chips()).toBeUndefined();
    expect(lastPayload()).not.toHaveProperty("unknown");
    expect(lastPayload()).not.toHaveProperty("filters");
  });
});
