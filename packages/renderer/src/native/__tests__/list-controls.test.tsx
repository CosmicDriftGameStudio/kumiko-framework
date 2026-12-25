import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { act, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import type { DataTableFacet } from "../../data-table-facet-types.ts";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { LEASE_ROWS } from "../test-setup/lease-fixture.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import {
  leaseTable,
  renderAsScreen,
  renderTable,
  type TableProps,
  tap,
  toolbarAction,
} from "./_list-stage.tsx";
import { onPlatform, renderNative } from "./native-test-utils.tsx";

mockSafeAreaContext();
const { Alert } = await import("react-native");
const { SafeAreaInsetsContext } = await import("react-native-safe-area-context");
const model = await import("../list-controls-model.ts");

const STATUS_FACET = {
  field: "filter",
  label: "View",
  options: [],
  chips: [
    { id: "all", label: "All", values: [], count: 4 },
    { id: "open", label: "Open", values: ["open"], count: 3 },
    { id: "closed", label: "Closed", values: ["closed"], count: 0 },
  ],
  showCounts: true,
  hideEmpty: true,
} satisfies DataTableFacet;

const TYPE_FACET: DataTableFacet = {
  field: "type",
  label: "Type",
  options: [
    { value: "flat", label: "Flat" },
    { value: "house", label: "House" },
  ],
};

const START_RANGE = { field: "start", label: "Start", from: "2026-12-01", to: "" };
const PRICE_RANGE = { field: "price", label: "Price", min: "", max: "", unit: "EUR" };

const byTenant: TableProps = {
  sortOptions: [
    { field: "tenant", dir: "asc", label: "Tenant A-Z" },
    { field: "tenant", dir: "desc", label: "Tenant Z-A" },
  ],
  sort: { field: "tenant", dir: "asc" },
};

const chip = (id: string) => screen.getByTestId(`list-filter-chip-${id}`);
const attribute = (testId: string, name: string) => screen.getByTestId(testId).getAttribute(name);
const gone = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();
const openFilters = () => tap("list-filter-button");

describe("filters that stand above the rows", () => {
  test("chips show their counts, an empty one is hidden, a tap sets its values", async () => {
    const onFilterChange = mock(() => {});
    renderTable({ filterFacets: [STATUS_FACET], filterValues: {}, onFilterChange });
    screen.getByText("All (4)");
    expect(screen.queryByText("Closed (0)")).toBeNull();
    await tap("list-filter-chip-filter-open");
    expect(onFilterChange).toHaveBeenCalledWith("filter", ["open"]);
  });

  test("the chip that matches the selection is the pressed one", () => {
    renderTable({ filterFacets: [STATUS_FACET], filterValues: { filter: ["open"] } });
    expect(chip("filter-open").getAttribute("aria-pressed")).toBe("true");
    expect(chip("filter-all").getAttribute("aria-pressed")).toBe("false");
  });

  test("a query parameter shows as a chip with its text and its cross removes it", async () => {
    const onParamFilterRemove = mock(() => {});
    renderTable({
      paramFilters: [{ field: "tokenId", label: "Token", valueText: "Growth team" }],
      onParamFilterRemove,
    });
    expect(screen.getByTestId("list-param-filter-tokenId").textContent).toContain(
      "Token: Growth team",
    );
    await tap("list-param-filter-tokenId");
    expect(onParamFilterRemove).toHaveBeenCalledWith("tokenId");
  });
});

describe("the more menu of a list without its own bar", () => {
  test("a sort entry checks the current order and picking another one changes it", async () => {
    const onSortChange = mock(() => {});
    renderTable({ ...byTenant, onSortChange });
    await tap("list-more-menu");
    expect(attribute("list-more-sort:tenant:asc", "aria-checked")).toBe("true");
    await tap("list-more-sort:tenant:desc");
    expect(onSortChange).toHaveBeenCalledWith({ field: "tenant", dir: "desc" });
  });

  test("without sort options or extra actions there is none", () => {
    renderTable();
    gone("list-more-menu");
  });
});

describe("a list that owns the navigation header", () => {
  test("a lone toolbar action stays visible in the list", () => {
    renderAsScreen({
      toolbarEnd: toolbarAction({ id: "export", label: "Export all", onTrigger: () => {} }),
    });
    screen.getByTestId("render-list-toolbar-action-export");
  });

  test("filter, sort and toolbar actions go into the bar's menus, not into the toolbar", () => {
    const onTrigger = mock(() => {});
    const onFilterChange = mock(() => {});
    const onSortChange = mock(() => {});
    const { button, entry, pick } = renderAsScreen({
      filterFacets: [TYPE_FACET],
      filterValues: { type: ["flat"] },
      onFilterChange,
      ...byTenant,
      onSortChange,
      toolbarEnd: (
        <>
          {toolbarAction({ id: "export", label: "Export all", onTrigger })}
          {toolbarAction({ id: "print", label: "Print", onTrigger: () => {} })}
        </>
      ),
    });
    gone("render-list-toolbar-action-export");
    gone("list-filter-button");
    gone("list-more-menu");

    expect(button("filter").symbol).toBe("line.3.horizontal.decrease.circle.fill");
    expect(entry("filter", "filter:type:flat").checked).toBe(true);
    pick("filter", "filter:type:flat");
    expect(onFilterChange).toHaveBeenCalledWith("type", []);

    expect(entry("more", "sort:tenant:asc")).toMatchObject({
      section: expect.any(String),
      checked: true,
    });
    pick("more", "sort:tenant:desc");
    expect(onSortChange).toHaveBeenCalledWith({ field: "tenant", dir: "desc" });
    pick("more", "action:export");
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("the segment control of a named filter stays under the title", () => {
    renderAsScreen({ filterFacets: [STATUS_FACET], filterValues: {}, onFilterChange: () => {} });
    chip("filter-open");
  });

  test("a date range sends the filter button to the sheet and marks it active", () => {
    const { button, press } = renderAsScreen({
      dateRangeFacets: [START_RANGE],
      onDateRangeChange: () => {},
    });
    expect(button("filter").menu).toBeUndefined();
    expect(button("filter").active).toBe(true);
    gone("list-filter-sheet");
    press("filter");
    screen.getByTestId("list-filter-sheet");
    screen.getByText("Start");
  });
});

describe("longer chip facets on iOS", () => {
  onPlatform("ios");

  const PHASE_FACET: DataTableFacet = {
    field: "phase",
    label: "Phase",
    options: [],
    chips: ["new", "active", "paused", "done"].map((id) => ({ id, label: id, values: [id] })),
  };
  const TRASH_FACET: DataTableFacet = {
    field: "trash",
    label: "Trash",
    options: [],
    chips: [{ id: "trash", label: "Trash", values: ["trash"] }],
  };

  test("they go into the filter button's menu instead of standing above the rows", () => {
    const onFilterChange = mock(() => {});
    const { menu, pick } = renderAsScreen({
      filterFacets: [PHASE_FACET, TRASH_FACET],
      filterValues: { phase: ["active"] },
      onFilterChange,
    });
    gone("list-filter-chips");
    expect(menu("filter").map((entry) => [entry.section, entry.label, entry.checked])).toEqual([
      ["Phase", "new", false],
      ["Phase", "active", true],
      ["Phase", "paused", false],
      ["Phase", "done", false],
      [undefined, "Trash", false],
    ]);
    pick("filter", "filter:phase:done");
    expect(onFilterChange).toHaveBeenLastCalledWith("phase", ["done"]);
    pick("filter", "filter:phase:active");
    expect(onFilterChange).toHaveBeenLastCalledWith("phase", []);
  });

  test.each([false, true])("long labels stay above the rows, counts shown: %p", (showCounts) => {
    const { bar } = renderAsScreen({
      filterFacets: [
        {
          field: "cert",
          label: "Certificate",
          options: [],
          chips: [
            { id: "missing", label: "Energy certificate missing", values: ["missing"], count: 2 },
            { id: "partial", label: "Shares not yet complete", values: ["partial"], count: 5 },
          ],
          showCounts,
        },
      ],
      filterValues: {},
      onFilterChange: () => {},
    });
    chip("cert-missing");
    chip("cert-partial");
    expect(bar().buttons).toEqual([]);
  });

  test("a range beside them puts them into the filter sheet", async () => {
    const onFilterChange = mock(() => {});
    const { press } = renderAsScreen({
      filterFacets: [PHASE_FACET],
      filterValues: {},
      onFilterChange,
      rangeFacets: [PRICE_RANGE],
      onRangeChange: () => {},
    });
    press("filter");
    await tap("list-filter-option-phase-paused");
    expect(onFilterChange).toHaveBeenCalledWith("phase", ["paused"]);
  });
});

describe("select mode on iOS", () => {
  onPlatform("ios");
  afterEach(() => mock.restore());

  const rows = LEASE_ROWS.slice(0, 3);
  function renderDeletable() {
    const deleted: string[] = [];
    const onTrigger = (row: { readonly id: string }) => void deleted.push(row.id);
    const rowActions = [{ id: "delete", label: "Delete", style: "danger", onTrigger }] as const;
    return { ...renderAsScreen({ rows, rowActions }), deleted };
  }

  test("Select enters the mode: circles, count title, Done and a toolbar with a red delete", () => {
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    const { bar, pick, titles, deleted } = renderDeletable();
    gone("row-select-circle");
    pick("more", "select");
    expect(screen.getAllByTestId("row-select-circle")).toHaveLength(3);
    expect(titles.at(-1)).toBe("0 selected");
    expect(bar().buttons?.map((button) => button.key)).toEqual(["done"]);
    expect(attribute("selection-action-delete", "aria-disabled")).toBe("true");

    fireEvent.click(screen.getByTestId("row-l1-open"));
    expect(screen.getAllByTestId("row-select-circle-on")).toHaveLength(1);
    expect(titles.at(-1)).toBe("1 selected");
    fireEvent.click(screen.getByTestId("selection-action-delete"));
    expect(alert).toHaveBeenCalledTimes(1);
    const answers = alert.mock.calls[0]?.[2];
    act(() => answers?.find((answer) => answer.style === "destructive")?.onPress?.());
    expect(deleted).toEqual(["l1"]);
    gone("selection-toolbar");
    expect(bar().buttons?.map((button) => button.key)).not.toContain("done");
  });

  test("Done ends the mode without running anything", () => {
    const { pick, press, deleted } = renderDeletable();
    pick("more", "select");
    fireEvent.click(screen.getByTestId("row-l1-open"));
    press("done");
    gone("row-select-circle");
    gone("selection-toolbar");
    expect(deleted).toEqual([]);
  });

  test("a list without anything to run on rows offers no Select", () => {
    const { menu } = renderAsScreen({ rows });
    expect(menu("more").map((entry) => entry.key)).not.toContain("select");
  });
});

const PICKED_DAY = Temporal.PlainDateTime.from("2026-06-09T00:30:00");

function FakePicker(props: {
  readonly value: Temporal.PlainDateTime;
  readonly onChange: (next: Temporal.PlainDateTime) => void;
}): ReactElement {
  return (
    <button type="button" data-testid="picker-date" onClick={() => props.onChange(PICKED_DAY)} />
  );
}

describe("the filter sheet", () => {
  test("its rows toggle the values of an option facet", async () => {
    const onFilterChange = mock(() => {});
    renderTable({ filterFacets: [TYPE_FACET], filterValues: { type: ["flat"] }, onFilterChange });
    await openFilters();
    expect(attribute("list-filter-option-type-flat", "aria-checked")).toBe("true");
    await tap("list-filter-option-type-house");
    expect(onFilterChange).toHaveBeenCalledWith("type", ["flat", "house"]);
  });

  const typeByDefaultFlat = {
    filterFacets: [TYPE_FACET],
    defaultFilterValues: { type: ["flat"] },
  };
  const rangeFrom = (from: string): TableProps => ({
    dateRangeFacets: [{ ...START_RANGE, from }],
    onDateRangeChange: () => {},
  });

  test.each<[string, TableProps]>([
    ["the selection differs from the default", { filterValues: { type: ["house"] } }],
    ["a range is set", rangeFrom("2026-12-01")],
  ])("offers the list's reset while %s", async (_name, props) => {
    const onFilterReset = mock(() => {});
    renderTable({
      ...typeByDefaultFlat,
      filterValues: { type: ["flat"] },
      ...props,
      onFilterReset,
    });
    await openFilters();
    await tap("list-filter-reset");
    expect(onFilterReset).toHaveBeenCalledTimes(1);
  });

  test.each<[string, TableProps]>([
    ["the selection is the default", { ...typeByDefaultFlat, filterValues: { type: ["flat"] } }],
    ["no range is set", rangeFrom("")],
  ])("offers no reset while %s", async (_name, props) => {
    renderTable({ ...props, onFilterReset: () => {} });
    await openFilters();
    gone("list-filter-reset");
  });

  test("the button of a list without its own header counts ranges", () => {
    renderTable(rangeFrom("2026-12-01"));
    expect(screen.getByTestId("list-filter-button").textContent).toContain("Filter (1)");
  });

  test("picking a date and clearing a bound report field, bound and value", async () => {
    const onDateRangeChange = mock(() => {});
    renderTable(
      { dateRangeFacets: [{ ...START_RANGE, to: "2026-12-15" }], onDateRangeChange },
      { controls: { DateTimePicker: FakePicker } },
    );
    const user = userEvent.setup();
    await openFilters();
    await user.click(screen.getAllByTestId("picker-date")[0] as HTMLElement);
    expect(onDateRangeChange).toHaveBeenCalledWith("start", "from", "2026-06-09");
    await user.click(screen.getAllByRole("button", { name: "Clear" })[1] as HTMLElement);
    expect(onDateRangeChange).toHaveBeenCalledWith("start", "to", "");
  });

  /** Opens the sheet and types a price without leaving the field. */
  async function typePrice(bound: "min" | "max", value: string, props: TableProps = {}) {
    const onRangeChange = mock(() => {});
    const { unmount } = renderTable({ rangeFacets: [PRICE_RANGE], onRangeChange, ...props });
    await openFilters();
    const input = screen.getByTestId(`list-filter-range-price-${bound}`);
    fireEvent.change(input, { target: { value } });
    return { onRangeChange, unmount, input };
  }

  test("a number bound commits when the field loses focus, not per keystroke", async () => {
    const { onRangeChange, input } = await typePrice("min", "12");
    expect(onRangeChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onRangeChange).toHaveBeenCalledWith("price", "min", "12");
    expect(screen.getAllByText("EUR")).toHaveLength(2);
  });

  test("a number still being typed is committed when the sheet closes", async () => {
    const { onRangeChange, unmount } = await typePrice("max", "40");
    unmount();
    expect(onRangeChange).toHaveBeenCalledWith("price", "max", "40");
  });

  test("reset drops a number still being typed instead of committing it afterwards", async () => {
    const { onRangeChange, unmount, input } = await typePrice("min", "5", {
      ...rangeFrom("2026-12-01"),
      onFilterReset: () => {},
    });
    // fireEvent.click does not move focus, like a tap on a native row under an open keyboard.
    fireEvent.click(screen.getByTestId("list-filter-reset"));
    expect(input).toHaveProperty("value", "");
    unmount();
    expect(onRangeChange).not.toHaveBeenCalled();
  });

  test("a facet with server search reports the typed term", async () => {
    const onSearchChange = mock(() => {});
    const options = Array.from({ length: 9 }, (_, index) => ({
      value: `t${index}`,
      label: `Tenant ${index}`,
    }));
    renderTable({
      filterFacets: [{ field: "tenant", label: "Tenant", options, onSearchChange }],
      filterValues: { tenant: ["t3"] },
      onFilterChange: () => {},
    });
    const user = userEvent.setup();
    await openFilters();
    await user.click(screen.getByRole("combobox", { name: "Tenant" }));
    await user.type(screen.getByPlaceholderText("Search…"), "ab");
    await waitFor(() => expect(onSearchChange).toHaveBeenCalledWith("ab"));
  });
});

describe("filters on Android", () => {
  onPlatform("android");

  test("the sheet keeps the status bar height free above the handle", async () => {
    renderNative(
      <SafeAreaInsetsContext value={{ top: 24, left: 0, right: 0, bottom: 0 }}>
        {leaseTable({ filterFacets: [TYPE_FACET], filterValues: {} })}
      </SafeAreaInsetsContext>,
    );
    await openFilters();
    // The keyboard room lies between the handle and the padded root.
    const sheetRoot = screen.getByTestId("sheet-handle").parentElement?.parentElement;
    expect(getComputedStyle(sheetRoot as HTMLElement).paddingTop).toBe("24px");
  });

  test("a long chip label is drawn whole as a Material chip", () => {
    const label = "Shares not yet complete";
    const long = { id: "weg", label, values: ["weg"], count: 1 };
    const facet = { ...STATUS_FACET, chips: [long, ...STATUS_FACET.chips] };
    renderTable({ filterFacets: [facet], filterValues: {} });
    expect(screen.getByText(`${label} (1)`).textContent).toBe(`${label} (1)`);
    expect(chip("filter-weg").getAttribute("aria-pressed")).toBe("false");
  });
});

const Hidden = () => null;

describe("the list header slot", () => {
  test("a mounted header that draws nothing takes no room", () => {
    renderTable({ testId: "l", headerSlot: <Hidden /> });
    // happy-dom lays nothing out: report the heights the way the layout observer would.
    const content = [...screen.getByTestId("l").querySelectorAll("*")].find(
      (node) => Reflect.has(node, "__reactLayoutHandler") && node.childElementCount === 0,
    );
    const marginAt = (height: number) => {
      act(() =>
        Reflect.get(content ?? {}, "__reactLayoutHandler")({ nativeEvent: { layout: { height } } }),
      );
      const slot = content?.parentElement;
      return slot ? getComputedStyle(slot).marginTop : undefined;
    };
    expect([marginAt(0), marginAt(40)]).toEqual(["0px", "12px"]);
  });
});

describe("list-controls-model", () => {
  const chipsNamed = (labels: readonly string[]) =>
    labels.map((label, index) => ({ id: `c${index}`, label, values: [`c${index}`] }));
  const times = (count: number, label: string) => Array.from({ length: count }, () => label);

  // Fewer segments leave room for longer labels; counts take room up front; CJK counts double.
  test.each<[string, readonly string[], boolean, ReturnType<typeof model.chipLookOf>]>([
    ["three short labels", ["All", "Open", "Closed"], true, "segment"],
    ["a fourth chip", ["All", "Open", "Closed", "X"], true, "menu"],
    ["one label too long", ["Open", "Energy certificate missing"], true, "chips"],
    ["3 x 16 letters", times(3, "x".repeat(16)), false, "segment"],
    ["3 x 17 letters", times(3, "x".repeat(17)), false, "chips"],
    ["3 x 11 letters and counts", times(3, "x".repeat(11)), true, "segment"],
    ["3 x 12 letters and counts", times(3, "x".repeat(12)), true, "chips"],
    ["2 x 24 letters", times(2, "x".repeat(24)), false, "segment"],
    ["2 x 25 letters", times(2, "x".repeat(25)), false, "chips"],
    ["3 x 5 kana and counts", times(3, "あ".repeat(5)), true, "segment"],
    ["3 x 6 kana and counts", times(3, "あ".repeat(6)), true, "chips"],
  ])("look on iOS: %s", (_name, labels, showCounts, look) => {
    const facet = { ...STATUS_FACET, showCounts };
    expect(model.chipLookOf({ facet, android: false, visible: chipsNamed(labels) })).toBe(look);
  });

  test("four chips stay chips on Android", () => {
    const visible = chipsNamed(["All", "Open", "Closed", "X"]);
    expect(model.chipLookOf({ facet: STATUS_FACET, android: true, visible })).toBe("chips");
  });

  test("only a facet with chips is a chip facet", () => {
    expect([STATUS_FACET, TYPE_FACET].map(model.isChipFacet)).toEqual([true, false]);
  });

  test("a label's width counts by code point, wide characters double", () => {
    expect(["abc", "未完成", "😀"].map(model.labelWidthOf)).toEqual([3, 6, 2]);
  });

  test("menu entries group by consecutive section", () => {
    const groups = model.menuGroupsOf([
      { id: "a", title: "A", section: "Type" },
      { id: "b", title: "B", section: "Type" },
      { id: "c", title: "C", section: "Status" },
      { id: "d", title: "D" },
    ]);
    expect(groups.map((group) => [group.section, group.entries.map((entry) => entry.id)])).toEqual([
      ["Type", ["a", "b"]],
      ["Status", ["c"]],
      [undefined, ["d"]],
    ]);
  });

  test("a pressed chip clears the facet only without an all chip", () => {
    const open = { id: "open", label: "Open", values: ["open"] };
    expect(model.valuesAfterChipTap(STATUS_FACET, open, open)).toEqual(["open"]);
    expect(model.valuesAfterChipTap({ ...STATUS_FACET, chips: [open] }, open, open)).toEqual([]);
  });

  test("toggledValues adds and removes", () => {
    expect(model.toggledValues(["a"], "b")).toEqual(["a", "b"]);
    expect(model.toggledValues(["a", "b"], "a")).toEqual(["b"]);
  });
});
