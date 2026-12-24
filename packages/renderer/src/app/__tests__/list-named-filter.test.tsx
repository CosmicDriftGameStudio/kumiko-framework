// Named filters of a list: the URL key `<screenId>.filter` drives the list payload, every count
// query and the removable chip. Entity lists and projection lists behave alike.

import { describe, expect, test } from "bun:test";
import {
  type EntityListScreenDefinition,
  entityListDeclaresFilters,
  entityListDeclaresSearch,
  listPayloadKeysSent,
} from "@cosmicdrift/kumiko-types/screen";
import { listResetUpdates } from "../../hooks/list-reset.ts";
import { act, waitFor } from "../../web/__tests__/test-utils.tsx";
import {
  listScreen,
  projectionList,
  type ScreenSetup,
  settle,
  shown,
  showScreen,
  table,
  textField,
} from "./_screen-stage.tsx";

const status = {
  type: "select",
  options: ["open", "done"],
  filterable: true,
  required: false,
} as const;
const URL_KEY = "rent-list.filter";
const inUrl = { [URL_KEY]: "overdue" };
const overdue = { id: "overdue", label: "Overdue" };
const namedFilters = [overdue];

type Payload = Readonly<Record<string, unknown>>;
async function openList(definition: Parameters<typeof showScreen>[0], setup: ScreenSetup = {}) {
  const { queries } = showScreen(definition, {
    entity: { fields: { name: textField, status } },
    ...setup,
  });
  await table();
  await waitFor(() => expect(queries.length).toBeGreaterThan(0));
  await settle();
  const payloads = () => queries.map(({ payload }): Payload => Object(payload));
  return {
    payloads,
    /** The distinct named filters of all queries so far. */
    askedFilters: () => [...new Set(payloads().map((payload) => payload["namedFilter"]))],
  };
}

const chipIds = () =>
  shown.table?.filterFacets
    ?.find(({ field }) => field === "__namedFilter")
    ?.chips?.map(({ id }) => id);
const activeChip = () => shown.table?.filterValues?.["__namedFilter"];
const pressChip = (...values: string[]) =>
  act(async () => shown.table?.onFilterChange?.("__namedFilter", values));
const isCount = ({ limit }: Payload) => limit === 1;

describe("which named filter is active", () => {
  const twoWithDefault = listScreen({
    namedFilters: [overdue, { id: "open", label: "Open" }],
    defaultNamedFilter: "overdue",
  });
  const counted = { status: { display: "chips", showCounts: true } } as const;
  test.each<[string, Parameters<typeof showScreen>[0], Record<string, string>, string[]]>([
    ["the one in the URL", listScreen({ namedFilters, facets: counted }), inUrl, ["overdue"]],
    ["the one in the URL, projection", projectionList({ namedFilters }), inUrl, ["overdue"]],
    ["none without the URL key", listScreen({ namedFilters }), {}, []],
    ["none on a screen that declares none", listScreen(), inUrl, []],
    ["the default of the screen", twoWithDefault, {}, ["overdue"]],
    ["the URL before the default", twoWithDefault, { [URL_KEY]: "open" }, ["open"]],
  ])("%s: the chip and every query agree", async (_what, definition, url, active) => {
    const { askedFilters } = await openList(definition, { url });
    expect(askedFilters()).toEqual([active[0]]);
    expect(activeChip() ?? []).toEqual(active);
  });

  test("a counted facet asks with the named filter too", async () => {
    const definition = listScreen({ namedFilters, facets: counted });
    const { payloads } = await openList(definition, { url: inUrl });
    expect(payloads().filter(({ aggregate }) => aggregate !== undefined)).toEqual([
      { namedFilter: "overdue", aggregate: { groupBy: "status", measures: [] } },
    ]);
  });

  test("default filters are not applied while a named filter is active", async () => {
    const definition = listScreen({ namedFilters, defaultFilters: { status: ["open"] } });
    const { payloads } = await openList(definition, { url: inUrl });
    expect(payloads()[0]).not.toHaveProperty("filters");
  });
});

describe("chips", () => {
  const withAllChip = { display: "chips", allChip: true } as const;
  test.each<[string, Parameters<typeof showScreen>[0], string[], string[]]>([
    ["the active chip", listScreen({ namedFilters }), ["overdue"], ["overdue"]],
    ["the active chip, projection", projectionList({ namedFilters }), ["overdue"], ["overdue"]],
    [
      "the all chip in front",
      listScreen({ namedFilters, namedFilterFacet: withAllChip }),
      [],
      ["all", "overdue"],
    ],
  ])("pressing %s removes the filter from the next query", async (...testCase) => {
    const [, definition, pressed, offered] = testCase;
    const { payloads } = await openList(definition, { url: inUrl });
    expect(chipIds()).toEqual(offered);
    const before = payloads().length;
    await pressChip(...pressed);
    await waitFor(() => expect(payloads().length).toBeGreaterThan(before));
    expect(payloads().at(-1)).not.toHaveProperty("namedFilter");
    expect(JSON.stringify(payloads())).not.toContain("__namedFilter");
  });

  test("pressing the chip of the default filter keeps it active", async () => {
    await openList(listScreen({ namedFilters, defaultNamedFilter: "overdue" }));
    await pressChip("overdue");
    expect(activeChip()).toEqual(["overdue"]);
  });

  test("placement first puts the named filter before the facets", async () => {
    const facets = { status: { display: "chips" } } as const;
    const namedFilterFacet = { placement: "first" } as const;
    await openList(listScreen({ namedFilters, facets, namedFilterFacet }));
    expect(shown.table?.filterFacets?.map(({ field }) => field)).toEqual([
      "__namedFilter",
      "status",
    ]);
  });

  test.each([
    ["User", ["overdue"]],
    ["Auditor", ["overdue", "audit"]],
  ])("a chip restricted to auditors, seen as %s", async (role, offered) => {
    const audit = { id: "audit", label: "Audit", access: { roles: ["Auditor"] } };
    await openList(listScreen({ namedFilters: [overdue, audit] }), { roles: [role] });
    expect(chipIds()).toEqual(offered);
  });
});

describe("as a select with counts", () => {
  const namedFilterFacet = { display: "select", showCounts: true } as const;
  const sorted = (field: string) => ({
    namedFilterFacet,
    namedFilters: [
      { ...overdue, sort: { field, dir: "desc" as const }, emptyState: { title: "none.overdue" } },
    ],
  });
  test.each<[string, Parameters<typeof showScreen>[0], string]>([
    ["an entity list", listScreen(sorted("status")), "status"],
    [
      "a projection list",
      projectionList({ ...sorted("name"), sortable: true, paginated: true }),
      "name",
    ],
  ])("%s counts all entries and takes sort and empty text of the filter", async (...testCase) => {
    const [, definition, sort] = testCase;
    const { payloads } = await openList(definition, { url: inUrl });
    const facet = shown.table?.filterFacets?.find(({ field }) => field === "__namedFilter");
    expect(facet?.display).toBe("select");
    expect(chipIds()).toEqual(["all", "overdue"]);
    const counts = payloads().filter(isCount);
    expect(counts.map((payload) => payload["namedFilter"]).sort()).toEqual(["overdue", undefined]);
    for (const count of counts) expect(count).not.toHaveProperty("sort");
    const listQuery = payloads().find((payload) => !isCount(payload));
    expect(listQuery).toMatchObject({ sort, sortDirection: "desc" });
    expect(document.body.textContent).toContain("none.overdue");
  });

  test("a sort in the URL wins over the sort of the filter", async () => {
    const url = { ...inUrl, "rent-list.sort": "status", "rent-list.dir": "asc" };
    const { payloads } = await openList(listScreen(sorted("status")), { url });
    expect(payloads().find((payload) => !isCount(payload))).toMatchObject({ sortDirection: "asc" });
  });

  test("a count asks what the list asks: default filters only without a named filter", async () => {
    const definition = listScreen({
      namedFilters,
      namedFilterFacet,
      defaultFilters: { status: ["open"] },
    });
    const { payloads } = await openList(definition);
    const counting = { limit: 1, totalCount: true };
    const byDefault = [{ field: "status", op: "in", value: ["open"] }];
    const counts = payloads().filter(isCount);
    expect(counts).toHaveLength(2);
    expect(counts).toContainEqual({ ...counting, filters: byDefault });
    expect(counts).toContainEqual({ ...counting, namedFilter: "overdue" });
  });
});

test("the URL key resets with the list and does not collide with a facet key", () => {
  const url = { [URL_KEY]: "overdue", "rent-list.f.status": "open" };
  expect(listResetUpdates(url, "rent-list")).toEqual({
    [URL_KEY]: null,
    "rent-list.f.status": null,
  });
});

// Expected keys come from the derivation the boot validator uses, not from literals.
describe("optional payload keys are the ones the boot validator derives", () => {
  const OPTIONAL_KEYS = ["search", "filters", "namedFilter", "filter"];
  const declaredKeys = (definition: EntityListScreenDefinition): readonly string[] => {
    const entity = { name: "rent", fields: { status } };
    return listPayloadKeysSent({
      searchable: entityListDeclaresSearch(definition, entity),
      filters: entityListDeclaresFilters(definition, entity),
      namedFilters: definition.namedFilters !== undefined,
      screenFilter: definition.filter !== undefined,
    });
  };
  async function sentKeys(definition: EntityListScreenDefinition, url: Record<string, string>) {
    const { payloads } = await openList(definition, { url });
    return Object.keys(payloads()[0] ?? {}).filter((key) => OPTIONAL_KEYS.includes(key));
  }

  test("a screen that declares all sends all", async () => {
    const definition = listScreen({
      searchable: true,
      facets: { status: { display: "chips" } },
      namedFilters,
      filter: { field: "status", op: "eq", value: "open" },
    });
    const url = { ...inUrl, "rent-list.q": "x", "rent-list.f.status": "open" };
    expect(declaredKeys(definition)).toEqual(OPTIONAL_KEYS);
    expect((await sentKeys(definition, url)).sort()).toEqual([...OPTIONAL_KEYS].sort());
  });

  test("a bare screen sends none; filters are declared but wait for an active one", async () => {
    const definition = listScreen();
    expect(declaredKeys(definition)).toEqual(["filters"]);
    expect(await sentKeys(definition, {})).toEqual([]);
  });

  test("a search term in the URL of a screen without search is not sent", async () => {
    const definition = listScreen({ searchable: false });
    expect(await sentKeys(definition, { "rent-list.q": "stale" })).toEqual([]);
  });
});
