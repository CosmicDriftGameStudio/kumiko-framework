import { describe, expect, test } from "bun:test";
import { ListEmptyStateBody } from "../../components/list-empty-state.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Translate } from "../../headless/index.ts";
import { createStubNav } from "../../testing.ts";
import { makeDispatcher, render, screen } from "../../web/__tests__/test-utils.tsx";
import { buildFilterFacets, resolveProjectionFacetSpecs } from "../list-facets.ts";
import {
  buildNamedFilterCountQueries,
  buildNamedFilterEmpty,
  buildNamedFilterFacet,
  namedFilterCountKey,
  namedFilterSort,
} from "../named-filter-facet.ts";
import { buildSubtitleParts } from "../projection-detail-navigation.ts";

type NamedFilters = NonNullable<Parameters<typeof buildNamedFilterFacet>[0]>;
type NamedFilter = NamedFilters[number];
type FacetOptions = Parameters<typeof buildNamedFilterFacet>[3];

const translate = (key: string): string => key;
const OPEN = { id: "open", label: "Open" };
const AUDIT = { id: "audit", label: "Audit", access: { roles: ["Auditor", "TenantAdmin"] } };
const facetOf = (refs: NamedFilters, options?: FacetOptions, counts?: Record<string, number>) =>
  buildNamedFilterFacet(refs, translate, ["Auditor"], options, counts);

describe("which named filters a user is offered", () => {
  const guarded = (access: NamedFilter["access"]): NamedFilter => ({ id: "x", label: "X", access });
  const publicToo = guarded({ roles: ["anonymous"], anySignedIn: true });
  test.each<[string, NamedFilters, string[] | undefined, string[] | undefined]>([
    ["no rule, no roles", [OPEN], [], ["open"]],
    ["no rule, unknown roles", [OPEN], undefined, ["open"]],
    ["a rule without a matching role", [AUDIT], ["User"], undefined],
    ["a rule with one matching role", [AUDIT], ["User", "Auditor"], ["audit"]],
    ["a rule and unknown roles deny", [AUDIT], undefined, undefined],
    ["anySignedIn next to anonymous, signed in", [publicToo], ["User"], ["x"]],
    ["anySignedIn next to anonymous, anonymous", [publicToo], ["anonymous"], ["x"]],
    [
      "anySignedIn without anonymous stays closed",
      [guarded({ roles: ["Auditor"], anySignedIn: true })],
      ["User"],
      undefined,
    ],
    ["openToAll with a reason", [guarded({ openToAll: { reason: "intake" } })], ["User"], ["x"]],
    [
      "openToAll with a blank reason",
      [guarded({ openToAll: { reason: " " } })],
      ["User"],
      undefined,
    ],
    ["a mixed list, one denied", [OPEN, AUDIT], ["User"], ["open"]],
    ["a mixed list, all allowed", [OPEN, AUDIT], ["TenantAdmin"], ["open", "audit"]],
  ])("%s", (_name, refs, roles, offered) => {
    const facet = buildNamedFilterFacet(refs, translate, roles);
    expect(facet?.chips?.map((chip) => chip.id)).toEqual(offered as string[]);
  });

  test("no declared filters, no facet", () => {
    expect(buildNamedFilterFacet(undefined, translate, ["User"])).toBeUndefined();
  });
});

describe("display and counts", () => {
  const ALL = namedFilterCountKey(undefined);
  const counts = { [ALL]: 8, [namedFilterCountKey("open")]: 5 };
  const chipsWithAll: FacetOptions = { display: "chips", allChip: true, showCounts: true };
  test.each<[string, FacetOptions, string | undefined, unknown[][]]>([
    [
      "select leads with an all entry and counts every entry it knows",
      { display: "select", showCounts: true },
      "select",
      [
        ["all", [], 8],
        ["open", ["open"], 5],
        ["audit", ["audit"], undefined],
      ],
    ],
    [
      "chips have no all entry and no counts without showCounts",
      { display: "chips" },
      undefined,
      [
        ["open", ["open"], undefined],
        ["audit", ["audit"], undefined],
      ],
    ],
    [
      "chips with allChip lead with an all chip and count it",
      chipsWithAll,
      undefined,
      [
        ["all", [], 8],
        ["open", ["open"], 5],
        ["audit", ["audit"], undefined],
      ],
    ],
  ])("%s", (_name, options, display, chips) => {
    const facet = facetOf([OPEN, AUDIT], options, counts);
    expect(facet?.display).toBe(display as "select");
    expect<unknown>(facet?.chips?.map(({ id, values, count }) => [id, values, count])).toEqual(
      chips,
    );
  });

  // Stands in for the list payload builder: defaultFilters apply only without a named filter.
  const listPayloadFor = (namedFilter: string | undefined): Record<string, unknown> => ({
    limit: 25,
    sort: "due",
    sortDirection: "asc",
    offset: 50,
    cursor: "c1",
    search: "acme",
    filters: namedFilter === undefined ? [{ field: "status", value: "default" }] : [],
    ...(namedFilter !== undefined && { namedFilter }),
  });
  const countQueries = (refs: NamedFilters, options: FacetOptions) =>
    buildNamedFilterCountQueries(refs, ["User"], options, listPayloadFor);

  test("a count asks the list's payload without sort and paging, only for offered filters", () => {
    const counting = { limit: 1, totalCount: true, search: "acme" };
    const filters = [{ field: "status", value: "default" }];
    expect(countQueries([OPEN, AUDIT], { display: "select", showCounts: true })).toEqual([
      { key: ALL, payload: { ...counting, filters } },
      {
        key: namedFilterCountKey("open"),
        payload: { ...counting, filters: [], namedFilter: "open" },
      },
    ]);
  });

  test.each<[string, NamedFilters, FacetOptions, string[]]>([
    ["chips with allChip count all", [OPEN], chipsWithAll, [ALL, namedFilterCountKey("open")]],
    [
      "plain chips do not",
      [OPEN],
      { display: "chips", showCounts: true },
      [namedFilterCountKey("open")],
    ],
    ["nothing offered, nothing asked", [AUDIT], { display: "select", showCounts: true }, []],
  ])("%s", (_name, refs, options, keys) => {
    expect(countQueries(refs, options).map(({ key }) => key)).toEqual(keys);
  });

  test("separatorAfter lands on the chip of that filter only", () => {
    const due = { id: "due", label: "Due", separatorAfter: true };
    const facet = facetOf([due, OPEN], { display: "select" });
    expect(facet?.chips?.map((chip) => chip.separatorAfter === true)).toEqual([false, true, false]);
  });
});

describe("narrowPlacement reaches the facet, undeclared ones stay inline", () => {
  const narrowPlacement = "behind-filter";
  test("of a named filter", () => {
    expect(facetOf([OPEN], { display: "select", narrowPlacement })?.narrowPlacement).toBe(
      narrowPlacement,
    );
    expect(facetOf([OPEN], { display: "select" })?.narrowPlacement).toBeUndefined();
  });

  test("of a projection list's facets", () => {
    const status = { field: "status", type: "select", label: "Status", options: [] } as const;
    const declared = [
      { ...status, narrowPlacement },
      { ...status, field: "city" },
    ] as const;
    const facets = buildFilterFacets(resolveProjectionFacetSpecs(declared, translate, "lease"));
    expect(facets.map((facet) => facet.narrowPlacement)).toStrictEqual([
      narrowPlacement,
      undefined,
    ]);
  });
});

test("a named filter brings its own sort while it is active", () => {
  const sort = { field: "urgency", dir: "desc" } as const;
  const refs = [OPEN, { id: "todo", label: "Todo", sort }];
  expect(namedFilterSort(refs, "todo")).toEqual(sort);
  expect(namedFilterSort(refs, "open")).toBeUndefined();
  expect(namedFilterSort(refs, undefined)).toBeUndefined();
});

describe("a named filter's own empty state", () => {
  const onReset = () => {};
  const emptyState = { title: "all.done", description: "all.done.hint" };
  const refs = [OPEN, { id: "todo", label: "Todo", emptyState }];
  test.each([
    ["the filter alone empties the list", "todo", "", false, { ...emptyState, onReset }],
    ["a search term narrows as well", "todo", "abc", false, undefined],
    ["a facet or date range narrows as well", "todo", "", true, undefined],
    ["another filter is active", "open", "", false, undefined],
  ] as const)("%s", (_name, active, search, narrowed, shown) => {
    expect<unknown>(
      buildNamedFilterEmpty(refs, active, search, narrowed, translate, onReset),
    ).toEqual(shown);
  });

  const withParams: Translate = (key, params) =>
    params === undefined ? key : `${key}|${JSON.stringify(params)}`;
  async function openEmptyState(data: object | null, paramsQuery?: string) {
    const asked: string[] = [];
    const filter = {
      id: "todo",
      label: "Todo",
      emptyState: { ...emptyState, ...(paramsQuery && { paramsQuery }) },
    };
    const dispatcher = makeDispatcher({
      query: (type) => {
        asked.push(type);
        return { isSuccess: true, data };
      },
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <ListEmptyStateBody
          content={undefined}
          narrowed
          namedFilterEmpty={buildNamedFilterEmpty([filter], "todo", "", false, withParams, onReset)}
          createButton={null}
          translate={translate}
        />
      </DispatcherProvider>,
    );
    await screen.findByText("all.done");
    return asked;
  }

  test("static texts ask no query", async () => {
    expect(await openEmptyState({})).toEqual([]);
    expect(screen.queryByText("all.done.hint")).not.toBeNull();
  });

  test("a params query fills the description", async () => {
    const asked = await openEmptyState({ name: "Meier" }, "dunning:query:next");
    expect((await screen.findByText(/^all.done.hint/)).textContent).toBe(
      'all.done.hint|{"name":"Meier"}',
    );
    expect(asked[0]).toBe("dunning:query:next");
  });

  test("without params the description is left out, never a raw placeholder", async () => {
    await openEmptyState(null, "dunning:query:next");
    expect(screen.queryByText(/all.done.hint/)).toBeNull();
  });
});

test("a subtitle prefix is translated and kept apart; an empty value drops the part", () => {
  const parts = buildSubtitleParts(
    [
      { field: "owner", prefix: "detail.owner" },
      { field: "empty", prefix: "detail.owner" },
    ],
    { owner: "Meier", empty: "" },
    createStubNav(),
    [],
    undefined,
    undefined,
    (key) => `t(${key})`,
    "en",
  );
  expect(parts).toEqual([{ field: "owner", text: "Meier", prefix: "t(detail.owner)" }]);
});
