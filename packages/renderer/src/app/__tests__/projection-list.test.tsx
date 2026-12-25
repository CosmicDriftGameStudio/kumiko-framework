// projectionList: what the URL, a click and the screen's own defaults put into the query, and how
// its columns resolve references. Its columns have no entity behind them, only a query's rows.

import { describe, expect, test } from "bun:test";
import {
  type ListColumnSpec,
  type ProjectionListScreenDefinition,
  SYSTEM_REFERENCE_LABELS,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { listPayloadKeysSent } from "@cosmicdrift/kumiko-types/screen";
import { EmbeddedScreenProvider } from "../../context/embedded-screen-context.tsx";
import { REFERENCE_LIST_LOOKUP_LIMIT } from "../../hooks/reference-limits.ts";
import { type Answer, act, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { synthesizeProjectionEntity, synthesizeProjectionScreen } from "../projection-list-shim.ts";
import {
  failedWrite,
  pagedRows,
  projectionList,
  type ScreenSetup,
  settle,
  shown,
  showScreen,
  table,
} from "./_screen-stage.tsx";

type ListOverrides = Partial<ProjectionListScreenDefinition>;

/** Opens the list and returns the payloads it has sent so far. */
async function open(overrides: ListOverrides, setup: ScreenSetup = {}) {
  const view = showScreen(projectionList(overrides), setup);
  await table();
  await waitFor(() => expect(view.queries.length).toBeGreaterThan(0));
  return () => view.queries.map(({ payload }) => Object(payload) as Record<string, unknown>);
}
const statusFacet = {
  field: "status",
  type: "select",
  label: "Status",
  options: [{ value: "open", label: "Open" }],
} as const;

describe("projectionList answers that break the { rows, nextCursor } contract", () => {
  const BAD_SHAPE = "kumiko-screen-projection-list-bad-shape";
  const answered = (data: unknown): ScreenSetup => ({
    server: { query: async () => ({ isSuccess: true, data }) as never },
  });

  test.each<[string, unknown]>([
    ["a bare array", [{ id: "1", name: "acme" }]],
    ["rows that are no list", { rows: { id: "1" }, nextCursor: null }],
  ])("%s shows a banner naming screen and query, no empty table", async (_what, data) => {
    showScreen(projectionList(), answered(data));
    const { textContent } = await screen.findByTestId(BAD_SHAPE);
    expect(textContent).toContain("rent-list");
    expect(textContent).toContain("app:query:rent:list");
    expect(shown.table).toBeUndefined();
  });

  test("a correct answer shows its rows and no banner", async () => {
    showScreen(projectionList(), answered({ rows: [{ id: "1" }], nextCursor: null }));
    expect((await table()).rows).toHaveLength(1);
    expect(screen.queryByTestId(BAD_SHAPE)).toBeNull();
  });
});

describe("projectionList search and sort", () => {
  test("the payload has exactly the optional keys the boot validator derives", async () => {
    const payloads = await open(
      {
        searchable: true,
        facets: [statusFacet],
        namedFilters: [{ id: "overdue", label: "Overdue" }],
        filter: { field: "name", op: "eq", value: "acme" },
      },
      {
        url: {
          "rent-list.q": "acme",
          "rent-list.f.status": "open",
          "rent-list.filter": "overdue",
        },
      },
    );
    const optionalKeys = ["search", "filters", "namedFilter", "filter"];
    const sent = Object.keys(payloads()[0] ?? {}).filter((key) => optionalKeys.includes(key));
    const declared = listPayloadKeysSent({
      searchable: true,
      filters: true,
      namedFilters: true,
      screenFilter: true,
    });
    expect(sent.sort()).toEqual([...declared].sort());
  });

  test("a facet on the field the screen filter pins is neither offered nor sent", async () => {
    const payloads = await open(
      { facets: [statusFacet], filter: { field: "status", op: "eq", value: "open" } },
      { url: { "rent-list.f.status": "open" } },
    );
    expect(shown.table?.filterFacets?.map(({ field }) => field) ?? []).toEqual([]);
    expect(payloads()[0]).not.toHaveProperty("filters");
    expect(payloads()[0]).toMatchObject({ filter: { field: "status", op: "eq", value: "open" } });
  });

  test("a search term in the URL is sent", async () => {
    const payloads = await open({ searchable: true }, { url: { "rent-list.q": "acme" } });
    expect(payloads()[0]).toMatchObject({ search: "acme" });
  });

  test("a query without search support never gets it: its schema would reject the key", async () => {
    const payloads = await open({ searchable: false }, { url: { "rent-list.q": "acme" } });
    expect(payloads()[0]).not.toHaveProperty("search");
  });

  const byName = { field: "name", dir: "asc" } as const;
  const columnSortable = () => shown.table?.columns.find(({ field }) => field === "name")?.sortable;

  test("a header click on a sortable list sorts the query", async () => {
    const payloads = await open({ sortable: true, defaultSort: byName });
    expect(columnSortable()).toBe(true);
    const loads = payloads().length;
    act(() => shown.table?.onSortChange?.({ field: "name", dir: "desc" }));
    await waitFor(() => expect(payloads().length).toBeGreaterThan(loads));
    expect(payloads().at(-1)).toMatchObject({ sort: "name", sortDirection: "desc" });
  });

  test("a list that is not sortable has no sortable column", async () => {
    await open({});
    expect(columnSortable()).toBe(false);
  });

  test("toolbarSort hands the table its flag, options and handler", async () => {
    const sortOptions = [
      { ...byName, label: "app:sort:name-asc" },
      { field: "name", dir: "desc", label: "app:sort:name-desc" },
    ] as const;
    await open({ sortable: true, toolbarSort: true, sortOptions });
    expect(shown.table?.toolbarSort).toBe(true);
    expect(shown.table?.sortOptions).toHaveLength(2);
    expect(shown.table?.onSortChange).toBeInstanceOf(Function);
  });

  test.each<[string, string, Record<string, string>]>([
    ["on a sortable column is sent", "amount", { sort: "amount", sortDirection: "desc" }],
    ["on a sortable: false column", "fixed", { sort: "name", sortDirection: "asc" }],
    ["on an unknown column", "doesNotExist", { sort: "name", sortDirection: "asc" }],
  ])("a URL sort %s (else defaultSort)", async (_what, field, sent) => {
    const payloads = await open(
      {
        columns: ["name", "amount", { field: "fixed", sortable: false }],
        sortable: true,
        defaultSort: byName,
      },
      { url: { "rent-list.sort": field, "rent-list.dir": "desc" } },
    );
    expect(payloads()[0]).toMatchObject(sent);
    expect(new Set(payloads().map(({ sort }) => sort))).toEqual(new Set([sent["sort"]]));
  });
});

describe.each<[string, ScreenSetup]>([
  ["as its own screen", {}],
  [
    "embedded as a dashboard panel",
    { frame: (view) => <EmbeddedScreenProvider>{view}</EmbeddedScreenProvider> },
  ],
])("projectionList defaultNamedFilter %s", (_where, setup) => {
  const namedFilters = [
    { id: "open", label: "Open" },
    { id: "overdue", label: "Overdue" },
  ];
  const openFiltered = (url: Record<string, string> = {}) =>
    open({ namedFilters, defaultNamedFilter: "open" }, { ...setup, url });
  const activeChip = () => shown.table?.filterValues?.["__namedFilter"];
  const pick = (id: string) =>
    act(async () => shown.table?.onFilterChange?.("__namedFilter", [id]));

  test("opens with the default chip active and never queries without it", async () => {
    const payloads = await openFiltered();
    expect(activeChip()).toEqual(["open"]);
    expect(new Set(payloads().map(({ namedFilter }) => namedFilter))).toEqual(new Set(["open"]));
  });

  test("another chip replaces the default; the default chip itself cannot be switched off", async () => {
    const payloads = await openFiltered();
    await pick("overdue");
    expect(activeChip()).toEqual(["overdue"]);
    await waitFor(() => expect(payloads().at(-1)?.["namedFilter"]).toBe("overdue"));
    await pick("open");
    expect(activeChip()).toEqual(["open"]);
    await pick("open");
    expect(activeChip()).toEqual(["open"]);
  });

  test("a filter named in the URL beats the default", async () => {
    await openFiltered({ "rent-list.filter": "overdue" });
    expect(activeChip()).toEqual(["overdue"]);
  });
});

describe("projectionList facets", () => {
  test.each<[string, ListOverrides, string[]]>([
    ["follow the facets by default", {}, ["status", "__namedFilter"]],
    [
      "stand before them with placement first",
      { namedFilterFacet: { placement: "first" } },
      ["__namedFilter", "status"],
    ],
  ])("named filters %s", async (_where, overrides, fields) => {
    await open({
      facets: [statusFacet],
      namedFilters: [{ id: "open", label: "Open" }],
      ...overrides,
    });
    expect(shown.table?.filterFacets?.map(({ field }) => field)).toEqual(fields);
  });

  const withDefault: ListOverrides = {
    facets: [
      {
        field: "language",
        type: "select",
        display: "segment",
        allLabel: false,
        label: "Language",
        options: [
          { value: "de", label: "DE" },
          { value: "en", label: "EN" },
        ],
      },
    ],
    defaultFilters: { language: ["de"] },
  };
  const language = () => shown.table?.filterValues?.["language"];

  test("defaultFilters are chosen and sent; a reset comes back to them", async () => {
    const payloads = await open(withDefault);
    expect(language()).toEqual(["de"]);
    expect(JSON.stringify(payloads()[0]?.["filters"])).toContain('"de"');
    act(() => shown.table?.onFilterChange?.("language", ["en"]));
    await waitFor(() => expect(language()).toEqual(["en"]));
    act(() => shown.table?.onFilterReset?.());
    await waitFor(() => expect(language()).toEqual(["de"]));
    await waitFor(() => expect(JSON.stringify(payloads().at(-1)?.["filters"])).toContain('"de"'));
  });

  test("a value in the URL beats defaultFilters", async () => {
    await open(withDefault, { url: { "rent-list.f.language": "en" } });
    expect(language()).toEqual(["en"]);
  });

  test("next to a default named filter defaultFilters are neither shown nor sent", async () => {
    const payloads = await open({
      ...withDefault,
      namedFilters: [{ id: "open", label: "Open" }],
      defaultNamedFilter: "open",
    });
    expect(language() ?? []).toEqual([]);
    expect(JSON.stringify(payloads()[0]?.["filters"] ?? [])).not.toContain('"de"');
  });
});

describe("projectionList reference column", () => {
  const systemId = (entity: string) => SYSTEM_REFERENCE_LABELS[entity]?.id ?? "no system id";
  const [tenant, erasedTenant, member, deletedMember] = ["t-1", "t-2", "u-1", "u-2"];
  // More owners than one lookup page holds; the row points at the last one.
  const owners = Array.from({ length: REFERENCE_LIST_LOOKUP_LIMIT + 50 }, (_, index) => ({
    id: `owner-${index + 1}`,
    name: `Owner ${index + 1}`,
  }));
  const lastOwner = owners.at(-1) ?? { id: "", name: "" };
  const TENANT = { field: "tenantId", refEntity: "tenant:tenant", refLabelField: "name" };
  const ACTOR = { field: "createdBy", refEntity: "user:user", refLabelField: "displayName" };
  const OWNER = { field: "ownerId", refEntity: "owner", refLabelField: "name" };
  const members = { rows: [{ id: member, label: "Ada Lovelace" }], nextCursor: null };

  function openLog(column: ListColumnSpec, memberDirectory: Answer = members) {
    const view = showScreen(projectionList({ columns: [column] }), {
      answers: {
        "app:query:rent:list": [
          { id: "row-1", tenantId: tenant, createdBy: member, ownerId: lastOwner.id },
          { id: "row-2", tenantId: systemId("tenant:tenant"), createdBy: systemId("user:user") },
          { id: "row-3", tenantId: tenant, createdBy: deletedMember },
        ],
        "app:query:owner:list": pagedRows(owners),
        // Directories a tenant admin may read, unlike the lists of tenant and user themselves.
        "tenant:query:tenant-directory": [
          { id: tenant, label: "Acme Inc" },
          { id: erasedTenant, label: PII_ERASED_SENTINEL },
        ],
        "tenant:query:member-directory": memberDirectory,
      },
    });
    const cell = (id: string): unknown => {
      const field = typeof column === "string" ? column : column.field;
      const renderer = shown.table?.columns.find(
        (shownColumn) => shownColumn.field === field,
      )?.renderer;
      return typeof renderer === "function" ? renderer(id, { [field]: id }) : undefined;
    };
    return { view, cell };
  }

  test.each<[string, ListColumnSpec, string, string]>([
    ["a tenant shows its name", TENANT, tenant, "Acme Inc"],
    ["the system tenant shows the system label", TENANT, systemId("tenant:tenant"), "System"],
    ["an erased tenant shows as deleted", TENANT, erasedTenant, "Deleted"],
    ["a user shows the display name", ACTOR, member, "Ada Lovelace"],
    ["the system user shows the system label", ACTOR, systemId("user:user"), "System"],
    ["the literal system actor too", ACTOR, "system", "System"],
    ["a deleted user reads Unknown, never the raw id", ACTOR, deletedMember, "Unknown"],
    ["a target past the first lookup page is found", OWNER, lastOwner.id, lastOwner.name],
  ])("%s", async (_what, column, id, text) => {
    const { cell } = openLog(column);
    await waitFor(() => expect(cell(id)).toBe(text));
  });

  test("a failed directory lookup keeps the placeholder instead of claiming Unknown", async () => {
    const { view, cell } = openLog(ACTOR, failedWrite);
    await waitFor(() =>
      expect(view.queries.map(({ type }) => type)).toContain("tenant:query:member-directory"),
    );
    await settle();
    expect(cell(member)).toBe("—");
  });

  test("a directory with more pages shows a missing actor's id instead of Unknown", async () => {
    const { cell } = openLog(ACTOR, { ...members, nextCursor: "more-members" });
    await waitFor(() => expect(cell(member)).toBe("Ada Lovelace"));
    expect(cell(deletedMember)).toBe(deletedMember);
  });
});

// The shims turn a projection into the entity and list screen the shared list code reads.
describe("projection list shims", () => {
  test.each([
    [true, { name: true, status: false, createdAt: true }],
    [false, { name: false, status: false, createdAt: false }],
  ])("sortable %s applies to every column that does not opt out", (sortable, expected) => {
    const { fields } = synthesizeProjectionEntity(
      ["name", { field: "status", sortable: false }, { field: "createdAt", sortable: true }],
      sortable,
    );
    for (const [field, isSortable] of Object.entries(expected)) {
      expect(fields[field]).toMatchObject({ sortable: isSortable });
    }
  });

  test("screen options reach the list screen and stay unset without them", () => {
    const options = {
      toolbarSort: true,
      toolbarActionsPlacement: "toolbar",
      narrowFacets: "pills",
      createIcon: "calendar",
    } as const;
    expect(synthesizeProjectionScreen(projectionList(options))).toMatchObject(options);
    const plain = synthesizeProjectionScreen(projectionList());
    for (const option of Object.keys(options)) expect(plain).not.toHaveProperty(option);
  });
});
