// Filter facets of a list: what the trigger names, the open menu, chips, and where the facets stand
// in the toolbar of a phone (pill, or behind the filter icon) and of a desktop.

import { describe, expect, mock, test } from "bun:test";
import type { NamedListFilterRef } from "@cosmicdrift/kumiko-types/named-list-filters";
import {
  buildNamedFilterCountQueries,
  buildNamedFilterFacet,
} from "../../app/named-filter-facet.ts";
import type { DataTableFacet } from "../../primitives.tsx";
import { SortOptionsSelect } from "../primitives/data-table/sort-options-select.tsx";
import { FacetFilter } from "../primitives/facet-filter.tsx";
import { byId, mountTable, PHONE, type TableProps, WIDE } from "./_table-stage.tsx";
import { fireEvent, render, restoreViewportWidthAfterEach, screen } from "./test-utils.tsx";

restoreViewportWidthAfterEach();

const multiFacet: DataTableFacet = {
  field: "status",
  label: "Status",
  options: [{ value: "open", label: "Open" }],
};
const searchFacet = { ...multiFacet, onSearchChange: () => {} };
const selectFacet: DataTableFacet = {
  field: "todo",
  label: "To do",
  options: [],
  display: "select",
  showCounts: true,
  chips: [
    { id: "overdue", label: "Overdue", values: ["overdue"], count: 4, separatorAfter: true },
    { id: "done", label: "Done", values: ["done"], count: 0 },
    { id: "all", label: "All", values: [], count: 0 },
  ],
};

const mountFacet = (facet: DataTableFacet, selected: readonly string[] = [], pill = false) =>
  render(<FacetFilter facet={facet} selected={selected} onChange={() => {}} pill={pill} />);

describe("facet trigger", () => {
  test.each<[string, DataTableFacet, string[], string, string | undefined]>([
    ["multi-select, empty", multiFacet, [], "Status", undefined],
    ["multi-select, one chosen: the count", multiFacet, ["open"], "Status1", undefined],
    ["searchable, empty", searchFacet, [], "Status", undefined],
    ["select, empty", selectFacet, [], "To do", undefined],
    ["select, an entry it does not offer: not All", selectFacet, ["gone"], "To do", undefined],
    ["select, an entry: named", selectFacet, ["overdue"], "To do: Overdue", "Overdue"],
  ])("%s", (_name, facet, selected, text, value) => {
    mountFacet(facet, selected);
    expect(byId(`facet-${facet.field}`).textContent).toBe(text);
    expect(screen.queryByTestId(`facet-${facet.field}-value`)?.textContent).toBe(value);
  });

  test("the label of a multi-select is grey only while nothing is chosen", () => {
    const greyLabel = () => byId("facet-status").querySelector("span.text-muted-foreground");
    const { unmount } = mountFacet(multiFacet);
    expect(greyLabel()?.textContent).toBe("Status");
    unmount();
    mountFacet(multiFacet, ["open"]);
    expect(greyLabel()).toBeNull();
  });

  test("a chosen select entry is primary in text and border, an empty one neutral", () => {
    const { unmount } = mountFacet(selectFacet, ["overdue"]);
    expect(byId("facet-todo-value").classList.contains("text-primary")).toBe(true);
    expect(byId("facet-todo").classList.contains("border-primary")).toBe(true);
    unmount();
    mountFacet(selectFacet);
    expect(byId("facet-todo").classList.contains("border-primary")).toBe(false);
  });

  test("a select is a button with a popup, findable by its visible name", () => {
    mountFacet(selectFacet);
    const trigger = screen.getByRole("button", { name: /To do/ });
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
  });

  test.each([
    ["multi-select", multiFacet],
    ["searchable", searchFacet],
  ])("as a pill a %s facet names itself only", (_name, facet) => {
    mountFacet(facet, [], true);
    expect(byId("facet-status").textContent).toBe("Status");
    expect(byId("facet-status").classList.contains("rounded-full")).toBe(true);
    expect(screen.queryByTestId("facet-status-value")).toBeNull();
  });

  test("the sort select splits prefix and active label into two spans", () => {
    const sort = { field: "due", dir: "desc" } as const;
    const options = [{ ...sort, label: "Urgency" }];
    render(<SortOptionsSelect options={options} sort={sort} onSortChange={() => {}} testId="s" />);
    expect(byId("s-label").textContent).toBe("Sorted by: Urgency");
    expect(byId("s-value").textContent).toBe("Urgency");
  });
});

describe("open select menu", () => {
  function openMenu(facet: DataTableFacet, selected: readonly string[] = []) {
    mountFacet(facet, selected);
    fireEvent.pointerDown(byId("facet-todo"), { button: 0, ctrlKey: false });
  }
  const entries = () =>
    [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].map(
      (entry) => entry.dataset["testid"],
    );

  test("counters are right-aligned, a separator follows the entry that asks for one", () => {
    openMenu(selectFacet);
    const overdue = byId("facet-todo-overdue");
    expect(overdue.querySelector(".ml-auto")?.textContent).toBe("4");
    expect(overdue.nextElementSibling?.getAttribute("role")).toBe("separator");
    expect(byId("facet-todo-all").nextElementSibling).toBeNull();
  });

  test("hideEmpty leaves out an entry at 0 but keeps All", () => {
    openMenu({ ...selectFacet, hideEmpty: true });
    expect(entries()).toStrictEqual(["facet-todo-overdue", "facet-todo-all"]);
  });

  test("hideEmpty keeps the active entry at 0, its counter stays grey", () => {
    openMenu({ ...selectFacet, hideEmpty: true }, ["done"]);
    const done = byId("facet-todo-done");
    expect(done.getAttribute("aria-checked")).toBe("true");
    expect(done.querySelector(".tabular-nums")?.textContent).toBe("0");
    expect(done.querySelector(".tabular-nums")?.className).toContain("text-muted-foreground");
  });

  test("hideEmpty of a named filter reaches the facet and asks for the counts", () => {
    const refs: readonly NamedListFilterRef[] = [
      { id: "todo", label: "To do" },
      { id: "done", label: "Done" },
    ];
    const options = { display: "select", hideEmpty: true } as const;
    const counts = { "__namedFilter:todo": 2 };
    const facet = buildNamedFilterFacet(refs, (key) => key, undefined, options, counts);
    expect(facet?.hideEmpty).toBe(true);
    expect(facet?.showCounts).toBeUndefined();
    expect(buildNamedFilterCountQueries(refs, undefined, options, () => ({}))).toHaveLength(3);
  });
});

const mountToolbar = (
  filterFacets: readonly DataTableFacet[],
  width: number,
  props: Partial<TableProps> = {},
) => mountTable({ filterFacets, filterValues: {}, onFilterChange: () => {}, ...props }, width);

// Without an "All" chip the active chip itself has to clear the selection.
test.each<[string, TableProps["defaultFilterValues"], string[]]>([
  ["clears the selection without a default", undefined, []],
  ["stays chosen with a default", { status: ["open"] }, ["open"]],
])("pressing the active chip %s", (_name, defaultFilterValues, expected) => {
  const onFilterChange = mock();
  const chips = [
    { id: "open", label: "Open", values: ["open"] },
    { id: "done", label: "Done", values: ["done"] },
  ];
  const filterValues = { status: ["open"] };
  mountToolbar([{ ...multiFacet, chips }], WIDE, {
    filterValues,
    onFilterChange,
    ...(defaultFilterValues !== undefined && { defaultFilterValues }),
  });
  fireEvent.click(byId("facet-status-open"));
  expect(onFilterChange.mock.calls).toEqual([["status", expected]]);
});

const PILLS = { narrowFacets: "pills" } as const;

describe("narrowFacets pills", () => {
  test.each<[string, DataTableFacet, number, Partial<TableProps>, boolean]>([
    ["select on a phone", selectFacet, PHONE, PILLS, true],
    ["multi-select on a phone", multiFacet, PHONE, PILLS, true],
    ["on a phone without the option", selectFacet, PHONE, {}, false],
    ["select from sm", selectFacet, WIDE, PILLS, false],
    ["multi-select from sm", multiFacet, WIDE, PILLS, false],
  ])("%s", (_name, facet, width, props, isPill) => {
    mountToolbar([facet], width, props);
    const { classList } = byId(`facet-${facet.field}`);
    expect(classList.contains("rounded-full")).toBe(isPill);
    expect(isPill && !classList.contains("border-border-strong")).toBe(false);
  });
});

describe("narrowPlacement behind-filter", () => {
  const behind: DataTableFacet = { ...selectFacet, narrowPlacement: "behind-filter" };
  const kind: DataTableFacet = { field: "kind", label: "Kind", options: [] };
  const toggle = () => byId("t-filter-toggle");
  const facets = () =>
    screen.queryAllByTestId(/^facet-(todo|kind|daterange-due)$/).map((facet) => {
      return facet.dataset["testid"]?.replace("facet-", "");
    });
  const search = { toolbarStart: <input aria-label="search" /> };
  const filled = { ...search, scrollBody: true };
  const chips = [{ id: "x", label: "X", values: [] }];

  test.each<[string, DataTableFacet[], Partial<TableProps>, string[], string[]]>([
    ["others stay inline as pills", [behind, kind], { ...filled, ...PILLS }, ["kind"], ["todo"]],
    [
      "a chips facet stays inline",
      [behind, { ...kind, chips }],
      { ...filled, ...PILLS },
      ["kind"],
      ["todo"],
    ],
    [
      "a date range joins behind the one toggle",
      [behind],
      {
        ...filled,
        dateRangeFacets: [{ field: "due", label: "When", from: "", to: "" }],
        onDateRangeChange: () => {},
      },
      [],
      ["todo", "daterange-due"],
    ],
    ["without fill height all wait behind it", [behind, kind], search, [], ["todo", "kind"]],
  ])("on a phone: %s", (_name, filterFacets, props, inline, behindToggle) => {
    mountToolbar(filterFacets, PHONE, props);
    expect(facets()).toEqual(inline);
    // Throws on a second toggle.
    fireEvent.click(toggle());
    expect(facets().toSorted()).toEqual([...inline, ...behindToggle].toSorted());
  });

  test("an inline chips facet stands in the wrapping row", () => {
    mountToolbar([behind, { ...kind, chips }], PHONE, { ...filled, ...PILLS });
    expect(byId("facet-kind").closest(".flex-wrap")).not.toBeNull();
  });

  test("without fill height the search shares the row with the toggle and fills the rest", () => {
    mountToolbar([behind, kind], PHONE, search);
    const wrapper = screen.getByLabelText("search").parentElement;
    expect(wrapper?.parentElement).toBe(toggle().parentElement);
    expect(wrapper?.className).toContain("max-sm:max-w-none");
  });

  test.each([
    ["an active facet marks", ["overdue"], true],
    ["an idle facet does not mark", [], false],
  ])("%s the closed toggle", (_name, selected, active) => {
    const filterValues = { todo: selected };
    mountToolbar([behind], PHONE, { ...filled, ...PILLS, filterValues });
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().getAttribute("data-active")).toBe(String(active));
    expect(toggle().className.includes("border-primary")).toBe(active);
  });

  test("from sm the facet stands in the toolbar and there is no filter icon", () => {
    mountToolbar([behind, kind], WIDE, { ...filled, ...PILLS });
    expect(facets()).toStrictEqual(["todo", "kind"]);
    expect(screen.queryByTestId("t-filter-toggle")).toBeNull();
  });

  test("named-filter chips wait in the filter panel with their counts", () => {
    const { display: _select, ...chipFacet } = selectFacet;
    mountToolbar([{ ...chipFacet, field: "__namedFilter" }], PHONE, filled);
    fireEvent.click(toggle());
    expect(screen.getByRole("button", { name: /Overdue/ }).textContent).toMatch(/Overdue\s*4/);
    expect(screen.getByRole("button", { name: /All/ }).textContent).toMatch(/All\s*0/);
  });
});
