import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { act, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ContextType, ReactElement } from "react";
import type { DataTableFacet } from "../../data-table-facet-types.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { Alert, Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeButton } = await import("../button.tsx");
const { NativeDialog } = await import("../dialog.tsx");
const { NativeBanner } = await import("../banner.tsx");
const { ToolbarActionView } = await import("../../components/render-list-toolbar-action.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const model = await import("../list-controls-model.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const STATUS_FACET: DataTableFacet = {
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
};

const TYPE_FACET: DataTableFacet = {
  field: "type",
  label: "Type",
  options: [
    { value: "flat", label: "Flat" },
    { value: "house", label: "House" },
  ],
};

function list(overrides: Partial<DataTableProps>): ReactElement {
  return <NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS} {...overrides} />;
}

describe("chip facets (named filters)", () => {
  test("chips show their counts, a chip without matches is hidden, a tap sets its values", async () => {
    const onFilterChange = mock(() => {});
    render(list({ filterFacets: [STATUS_FACET], filterValues: {}, onFilterChange }));
    screen.getByText("All (4)");
    expect(screen.queryByText("Closed (0)")).toBeNull();
    await userEvent.setup().click(screen.getByTestId("list-filter-chip-filter-open"));
    expect(onFilterChange).toHaveBeenCalledWith("filter", ["open"]);
  });

  test("the chip that matches the selection is the pressed one", () => {
    render(list({ filterFacets: [STATUS_FACET], filterValues: { filter: ["open"] } }));
    expect(screen.getByTestId("list-filter-chip-filter-open").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByTestId("list-filter-chip-filter-all").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });
});

describe("query-parameter filters", () => {
  test("a set filter shows as a chip with its text and its cross removes it", async () => {
    const onParamFilterRemove = mock(() => {});
    render(
      list({
        paramFilters: [{ field: "tokenId", label: "Token", valueText: "Growth team" }],
        onParamFilterRemove,
      }),
    );
    expect(screen.getByTestId("list-param-filter-tokenId").textContent).toContain(
      "Token: Growth team",
    );
    await userEvent.setup().click(screen.getByTestId("list-param-filter-tokenId"));
    expect(onParamFilterRemove).toHaveBeenCalledWith("tokenId");
  });
});

describe("option facets", () => {
  test("the filter button opens a sheet whose rows toggle values", async () => {
    const onFilterChange = mock(() => {});
    const user = userEvent.setup();
    render(
      list({
        filterFacets: [TYPE_FACET],
        filterValues: { type: ["flat"] },
        onFilterChange,
      }),
    );
    await user.click(screen.getByTestId("list-filter-button"));
    expect(screen.getByTestId("list-filter-option-type-flat").getAttribute("aria-checked")).toBe(
      "true",
    );
    await user.click(screen.getByTestId("list-filter-option-type-house"));
    expect(onFilterChange).toHaveBeenCalledWith("type", ["flat", "house"]);
  });

  test("reset shows only while the selection differs from the defaults", async () => {
    const onFilterReset = mock(() => {});
    const user = userEvent.setup();
    render(
      list({
        filterFacets: [TYPE_FACET],
        filterValues: { type: ["house"] },
        defaultFilterValues: { type: ["flat"] },
        onFilterReset,
      }),
    );
    await user.click(screen.getByTestId("list-filter-button"));
    await user.click(screen.getByTestId("list-filter-reset"));
    expect(onFilterReset).toHaveBeenCalledTimes(1);
  });

  test("no reset while the selection is the default", async () => {
    render(
      list({
        filterFacets: [TYPE_FACET],
        filterValues: { type: ["flat"] },
        defaultFilterValues: { type: ["flat"] },
        onFilterReset: () => {},
      }),
    );
    await userEvent.setup().click(screen.getByTestId("list-filter-button"));
    expect(screen.queryByTestId("list-filter-reset")).toBeNull();
  });
});

describe("sort order and toolbar actions in the more menu", () => {
  const sortOptions = [
    { field: "tenant", dir: "asc", label: "Tenant A-Z" },
    { field: "tenant", dir: "desc", label: "Tenant Z-A" },
  ] as const;

  test("a sort entry checks the current order and picking another one changes it", async () => {
    const onSortChange = mock(() => {});
    const user = userEvent.setup();
    render(list({ sortOptions, sort: { field: "tenant", dir: "asc" }, onSortChange }));
    await user.click(screen.getByTestId("list-more-menu"));
    expect(screen.getByTestId("list-more-sort:tenant:asc").getAttribute("aria-checked")).toBe(
      "true",
    );
    await user.click(screen.getByTestId("list-more-sort:tenant:desc"));
    expect(onSortChange).toHaveBeenCalledWith({ field: "tenant", dir: "desc" });
  });

  test("a list without sort options or extra actions draws no more menu", () => {
    render(list({}));
    expect(screen.queryByTestId("list-more-menu")).toBeNull();
  });
});

type HeaderSpec = Parameters<NonNullable<ContextType<typeof ScreenHeaderContext>>["setSpec"]>[0];

function renderAsScreen(table: Partial<DataTableProps>): {
  readonly latest: () => HeaderSpec | undefined;
  readonly titles: string[];
} {
  const specs: HeaderSpec[] = [];
  const titles: string[] = [];
  render(
    <ScreenTitleContext value="Leases">
      <ScreenHeaderContext
        value={{
          setSpec: (spec) => specs.push(spec),
          enableLargeTitle: () => {},
          setTitle: (title) => titles.push(title),
        }}
      >
        {list({ toolbarTitle: "Leases", ...table })}
      </ScreenHeaderContext>
    </ScreenTitleContext>,
  );
  return { latest: () => specs.at(-1), titles };
}

function menuOf(spec: HeaderSpec | undefined, key: string) {
  return spec?.buttons?.find((button) => button.key === key)?.menu ?? [];
}

describe("a list that owns the navigation header", () => {
  test("filter, sort and toolbar actions go into the bar's menus, not into the toolbar", () => {
    const onTrigger = mock(() => {});
    const onFilterChange = mock(() => {});
    const onSortChange = mock(() => {});
    const { latest } = renderAsScreen({
      filterFacets: [TYPE_FACET],
      filterValues: { type: ["flat"] },
      onFilterChange,
      sortOptions: [
        { field: "tenant", dir: "asc", label: "Tenant A-Z" },
        { field: "tenant", dir: "desc", label: "Tenant Z-A" },
      ],
      sort: { field: "tenant", dir: "asc" },
      onSortChange,
      toolbarEnd: (
        <ToolbarActionView
          action={{ id: "export", label: "Export all", onTrigger }}
          Button={NativeButton}
          Dialog={NativeDialog}
          Banner={NativeBanner}
        />
      ),
    });
    expect(screen.queryByTestId("render-list-toolbar-action-export")).toBeNull();
    expect(screen.queryByTestId("list-filter-button")).toBeNull();
    expect(screen.queryByTestId("list-more-menu")).toBeNull();

    const spec = latest();
    const filter = spec?.buttons?.find((button) => button.key === "filter");
    expect(filter?.symbol).toBe("line.3.horizontal.decrease.circle.fill");
    const flat = menuOf(spec, "filter").find((entry) => entry.key === "filter:type:flat");
    expect(flat?.checked).toBe(true);
    flat?.onPress();
    expect(onFilterChange).toHaveBeenCalledWith("type", []);

    const more = menuOf(spec, "more");
    expect(more.find((entry) => entry.key === "sort:tenant:asc")).toMatchObject({
      section: expect.any(String),
      checked: true,
    });
    more.find((entry) => entry.key === "sort:tenant:desc")?.onPress();
    expect(onSortChange).toHaveBeenCalledWith({ field: "tenant", dir: "desc" });
    more.find((entry) => entry.key === "action:export")?.onPress();
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("the segment control of a named filter stays under the title", () => {
    renderAsScreen({ filterFacets: [STATUS_FACET], filterValues: {}, onFilterChange: () => {} });
    screen.getByTestId("list-filter-chip-filter-open");
  });
});

describe("longer chip facets on iOS", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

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
    const { latest } = renderAsScreen({
      filterFacets: [PHASE_FACET, TRASH_FACET],
      filterValues: { phase: ["active"] },
      onFilterChange,
    });
    expect(screen.queryByTestId("list-filter-chips")).toBeNull();
    const menu = menuOf(latest(), "filter");
    expect(menu.map((entry) => [entry.section, entry.label, entry.checked])).toEqual([
      ["Phase", "new", false],
      ["Phase", "active", true],
      ["Phase", "paused", false],
      ["Phase", "done", false],
      [undefined, "Trash", false],
    ]);
    menu.find((entry) => entry.key === "filter:phase:done")?.onPress();
    expect(onFilterChange).toHaveBeenLastCalledWith("phase", ["done"]);
    menu.find((entry) => entry.key === "filter:phase:active")?.onPress();
    expect(onFilterChange).toHaveBeenLastCalledWith("phase", []);
  });

  test("long labels stay above the rows as scrolling chips, with or without counts", () => {
    const LONG_FACET: DataTableFacet = {
      field: "cert",
      label: "Certificate",
      options: [],
      chips: [
        { id: "missing", label: "Energy certificate missing", values: ["missing"], count: 2 },
        { id: "partial", label: "Shares not yet complete", values: ["partial"], count: 5 },
      ],
    };
    const { latest } = renderAsScreen({ filterFacets: [LONG_FACET], filterValues: {} });
    screen.getByTestId("list-filter-chip-cert-missing");
    screen.getByTestId("list-filter-chip-cert-partial");
    expect(menuOf(latest(), "filter").some((entry) => entry.key.startsWith("filter:cert"))).toBe(
      false,
    );
    cleanup();
    renderAsScreen({ filterFacets: [{ ...LONG_FACET, showCounts: true }], filterValues: {} });
    screen.getByTestId("list-filter-chip-cert-missing");
  });

  test("a range beside them puts them into the filter sheet", async () => {
    const onFilterChange = mock(() => {});
    const { latest } = renderAsScreen({
      filterFacets: [PHASE_FACET],
      filterValues: {},
      onFilterChange,
      rangeFacets: [PRICE_RANGE],
      onRangeChange: () => {},
    });
    act(() =>
      latest()
        ?.buttons?.find((button) => button.key === "filter")
        ?.onPress(),
    );
    await userEvent.setup().click(screen.getByTestId("list-filter-option-phase-paused"));
    expect(onFilterChange).toHaveBeenCalledWith("phase", ["paused"]);
  });
});

describe("select mode on iOS", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

  const rows = LEASE_ROWS.slice(0, 3);
  const withDelete = (onDelete: (id: string) => void): Partial<DataTableProps> => ({
    rows,
    rowActions: [
      { id: "delete", label: "Delete", style: "danger", onTrigger: (row) => onDelete(row.id) },
    ],
  });

  test("Select enters the mode: circles, count title, Done and a toolbar with a red delete", () => {
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    const deleted: string[] = [];
    const { latest, titles } = renderAsScreen(withDelete((id) => deleted.push(id)));
    expect(screen.queryByTestId("row-select-circle")).toBeNull();
    act(() =>
      menuOf(latest(), "more")
        .find((entry) => entry.key === "select")
        ?.onPress(),
    );

    expect(screen.getAllByTestId("row-select-circle")).toHaveLength(3);
    expect(titles.at(-1)).toBe("0 selected");
    expect(latest()?.buttons?.map((button) => button.key)).toEqual(["done"]);
    expect(screen.getByTestId("selection-action-delete").getAttribute("aria-disabled")).toBe(
      "true",
    );

    fireEvent.click(screen.getByTestId("row-l1-open"));
    expect(screen.getAllByTestId("row-select-circle-on")).toHaveLength(1);
    expect(titles.at(-1)).toBe("1 selected");
    fireEvent.click(screen.getByTestId("selection-action-delete"));
    expect(alert).toHaveBeenCalledTimes(1);
    const buttons = alert.mock.calls[0]?.[2];
    const confirm = buttons?.find((button) => button.style === "destructive");
    act(() => confirm?.onPress?.());
    expect(deleted).toEqual(["l1"]);
    expect(screen.queryByTestId("selection-toolbar")).toBeNull();
    expect(latest()?.buttons?.some((button) => button.key === "done")).toBe(false);
    alert.mockRestore();
  });

  test("Done ends the mode without running anything", () => {
    const { latest } = renderAsScreen(withDelete(() => {}));
    act(() =>
      menuOf(latest(), "more")
        .find((entry) => entry.key === "select")
        ?.onPress(),
    );
    fireEvent.click(screen.getByTestId("row-l1-open"));
    act(() =>
      latest()
        ?.buttons?.find((button) => button.key === "done")
        ?.onPress(),
    );
    expect(screen.queryByTestId("row-select-circle")).toBeNull();
    expect(screen.queryByTestId("selection-toolbar")).toBeNull();
  });

  test("a list without anything to run on rows offers no Select", () => {
    const { latest } = renderAsScreen({ rows });
    expect(menuOf(latest(), "more").some((entry) => entry.key === "select")).toBe(false);
  });
});

const START_RANGE = { field: "start", label: "Start", from: "2026-12-01", to: "" };
const PRICE_RANGE = { field: "price", label: "Price", min: "", max: "", unit: "EUR" };
const PICKED_DAY = Temporal.PlainDateTime.from("2026-06-09T00:30:00");

function FakePicker(props: {
  readonly value: Temporal.PlainDateTime;
  readonly onChange: (next: Temporal.PlainDateTime) => void;
}): ReactElement {
  return (
    <button type="button" data-testid="picker-date" onClick={() => props.onChange(PICKED_DAY)} />
  );
}

function withPicker(node: ReactElement): ReactElement {
  return (
    <SystemControlsContext.Provider value={{ DateTimePicker: FakePicker }}>
      {node}
    </SystemControlsContext.Provider>
  );
}

describe("filter sheet for ranges and server search", () => {
  test("simple option facets keep the system menu at the filter button", () => {
    const { latest } = renderAsScreen({
      filterFacets: [TYPE_FACET],
      filterValues: {},
      onFilterChange: () => {},
    });
    const filter = latest()?.buttons?.find((button) => button.key === "filter");
    expect(filter?.menu?.length).toBeGreaterThan(0);
  });

  test("a date range sends the bar's filter button to the sheet and marks it active", () => {
    const { latest } = renderAsScreen({
      dateRangeFacets: [START_RANGE],
      onDateRangeChange: () => {},
    });
    const filter = latest()?.buttons?.find((button) => button.key === "filter");
    expect(filter?.menu).toBeUndefined();
    expect(filter?.active).toBe(true);
    expect(screen.queryByTestId("list-filter-sheet")).toBeNull();
    act(() => filter?.onPress());
    screen.getByTestId("list-filter-sheet");
    screen.getByText("Start");
  });

  test("a list without its own header counts ranges in the button", () => {
    render(list({ dateRangeFacets: [START_RANGE], onDateRangeChange: () => {} }));
    expect(screen.getByTestId("list-filter-button").textContent).toContain("Filter (1)");
  });

  test("picking a date and clearing a bound report the field, the bound and the value", async () => {
    const onDateRangeChange = mock(() => {});
    const user = userEvent.setup();
    render(
      withPicker(
        list({
          dateRangeFacets: [{ ...START_RANGE, to: "2026-12-15" }],
          onDateRangeChange,
        }),
      ),
    );
    await user.click(screen.getByTestId("list-filter-button"));
    await user.click(screen.getAllByTestId("picker-date")[0] as HTMLElement);
    expect(onDateRangeChange).toHaveBeenCalledWith("start", "from", "2026-06-09");
    await user.click(screen.getAllByRole("button", { name: "Clear" })[1] as HTMLElement);
    expect(onDateRangeChange).toHaveBeenCalledWith("start", "to", "");
  });

  test("a number bound commits when the field loses focus, not per keystroke", async () => {
    const onRangeChange = mock(() => {});
    render(list({ rangeFacets: [PRICE_RANGE], onRangeChange }));
    await userEvent.setup().click(screen.getByTestId("list-filter-button"));
    const min = screen.getByTestId("list-filter-range-price-min");
    fireEvent.change(min, { target: { value: "12" } });
    expect(onRangeChange).not.toHaveBeenCalled();
    fireEvent.blur(min);
    expect(onRangeChange).toHaveBeenCalledWith("price", "min", "12");
    expect(screen.getAllByText("EUR")).toHaveLength(2);
  });

  test("a number still being typed is committed when the sheet closes", async () => {
    const onRangeChange = mock(() => {});
    const { unmount } = render(list({ rangeFacets: [PRICE_RANGE], onRangeChange }));
    await userEvent.setup().click(screen.getByTestId("list-filter-button"));
    fireEvent.change(screen.getByTestId("list-filter-range-price-max"), {
      target: { value: "40" },
    });
    unmount();
    expect(onRangeChange).toHaveBeenCalledWith("price", "max", "40");
  });

  test("reset drops a number still being typed instead of committing it afterwards", async () => {
    const onRangeChange = mock(() => {});
    const { unmount } = render(
      list({
        rangeFacets: [PRICE_RANGE],
        onRangeChange,
        dateRangeFacets: [START_RANGE],
        onDateRangeChange: () => {},
        onFilterReset: () => {},
      }),
    );
    await userEvent.setup().click(screen.getByTestId("list-filter-button"));
    const min = screen.getByTestId("list-filter-range-price-min");
    fireEvent.change(min, { target: { value: "5" } });
    // fireEvent.click does not move focus, like a tap on a native row under an open keyboard.
    fireEvent.click(screen.getByTestId("list-filter-reset"));
    expect((min as HTMLInputElement).value).toBe("");
    unmount();
    expect(onRangeChange).not.toHaveBeenCalled();
  });

  test("reset shows while a range is set and calls the list's reset", async () => {
    const onFilterReset = mock(() => {});
    const user = userEvent.setup();
    render(
      list({
        dateRangeFacets: [START_RANGE],
        onDateRangeChange: () => {},
        onFilterReset,
      }),
    );
    await user.click(screen.getByTestId("list-filter-button"));
    await user.click(screen.getByTestId("list-filter-reset"));
    expect(onFilterReset).toHaveBeenCalledTimes(1);
  });

  test("no reset while no range is set", async () => {
    render(
      list({
        dateRangeFacets: [{ ...START_RANGE, from: "" }],
        onDateRangeChange: () => {},
        onFilterReset: () => {},
      }),
    );
    await userEvent.setup().click(screen.getByTestId("list-filter-button"));
    expect(screen.queryByTestId("list-filter-reset")).toBeNull();
  });

  test("a facet with server search reports the typed term and keeps chosen names", async () => {
    const onSearchChange = mock(() => {});
    const options = Array.from({ length: 9 }, (_, index) => ({
      value: `t${index}`,
      label: `Tenant ${index}`,
    }));
    const user = userEvent.setup();
    render(
      list({
        filterFacets: [{ field: "tenant", label: "Tenant", options, onSearchChange }],
        filterValues: { tenant: ["t3"] },
        onFilterChange: () => {},
      }),
    );
    await user.click(screen.getByTestId("list-filter-button"));
    await user.click(screen.getByRole("combobox", { name: "Tenant" }));
    await user.type(screen.getByPlaceholderText("Search…"), "ab");
    await waitFor(() => expect(onSearchChange).toHaveBeenCalledWith("ab"));
  });
});

describe("list-controls-model", () => {
  const chipFacet = STATUS_FACET;
  const isChip = model.isChipFacet(chipFacet);

  test("segments for two or three chips on iOS, pressed or not; four chips open a menu", () => {
    expect(isChip).toBe(true);
    if (!model.isChipFacet(chipFacet)) return;
    const base = { facet: chipFacet, android: false } as const;
    expect(model.chipLookOf({ ...base, visible: chipFacet.chips })).toBe("segment");
    const four = [...chipFacet.chips, { id: "x", label: "X", values: ["x"] }];
    expect(model.chipLookOf({ ...base, visible: four })).toBe("menu");
    expect(model.chipLookOf({ ...base, android: true, visible: four })).toBe("chips");
  });

  test("chips with labels too long for a segment scroll as chips instead of being cut", () => {
    if (!model.isChipFacet(chipFacet)) return;
    const long = [
      { id: "a", label: "Energy certificate missing", values: ["a"] },
      { id: "b", label: "Shares not yet complete", values: ["b"] },
    ];
    expect(model.chipLookOf({ facet: chipFacet, android: false, visible: long })).toBe("chips");
  });

  test("wide characters count double and by code point, so CJK labels move to chips earlier", () => {
    expect(model.labelWidthOf("abc")).toBe(3);
    expect(model.labelWidthOf("未完成")).toBe(6);
    expect(model.labelWidthOf("😀")).toBe(2);
    if (!model.isChipFacet(chipFacet)) return;
    const lookOf = (label: string) =>
      model.chipLookOf({
        facet: chipFacet,
        android: false,
        visible: [
          { id: "a", label, values: ["a"] },
          { id: "b", label, values: ["b"] },
          { id: "c", label, values: ["c"] },
        ],
      });
    expect([lookOf("あ".repeat(5)), lookOf("あ".repeat(6))]).toEqual(["segment", "chips"]);
  });

  test("the fewer the segments, the longer a label may be; counts take room up front", () => {
    if (!model.isChipFacet(chipFacet)) return;
    const lookOf = (count: number, length: number, showCounts: boolean) =>
      model.chipLookOf({
        facet: { ...chipFacet, showCounts },
        android: false,
        visible: Array.from({ length: count }, (_, i) => ({
          id: `c${i}`,
          label: "x".repeat(length),
          values: [`c${i}`],
        })),
      });
    expect([lookOf(3, 16, false), lookOf(3, 17, false)]).toEqual(["segment", "chips"]);
    expect([lookOf(3, 11, true), lookOf(3, 12, true)]).toEqual(["segment", "chips"]);
    expect([lookOf(2, 24, false), lookOf(2, 25, false)]).toEqual(["segment", "chips"]);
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
    if (!model.isChipFacet(chipFacet)) return;
    const open = chipFacet.chips[1];
    if (open === undefined) return;
    expect(model.valuesAfterChipTap(chipFacet, open, open)).toEqual(["open"]);
    const noAll = { ...chipFacet, chips: [open] };
    expect(model.valuesAfterChipTap(noAll, open, open)).toEqual([]);
  });

  test("toggledValues adds and removes", () => {
    expect(model.toggledValues(["a"], "b")).toEqual(["a", "b"]);
    expect(model.toggledValues(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("filter sheet on Android", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

  test("the sheet keeps the status bar height free above the handle", async () => {
    const { SafeAreaInsetsContext } = await import("react-native-safe-area-context");
    render(
      <SafeAreaInsetsContext value={{ top: 24, left: 0, right: 0, bottom: 0 }}>
        {list({ filterFacets: [TYPE_FACET], filterValues: {} })}
      </SafeAreaInsetsContext>,
    );
    await userEvent.setup().click(screen.getByTestId("list-filter-button"));
    const sheetRoot = screen.getByTestId("sheet-handle").parentElement;
    expect(sheetRoot).not.toBeNull();
    expect(getComputedStyle(sheetRoot as HTMLElement).paddingTop).toBe("24px");
  });
});

describe("Material chips on Android", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

  test("a long chip label is drawn whole as a Material chip", () => {
    const longLabel = "Shares not yet complete";
    const facet: DataTableFacet = {
      ...STATUS_FACET,
      chips: [
        { id: "weg", label: longLabel, values: ["weg"], count: 1 },
        ...(STATUS_FACET.chips ?? []),
      ],
    };
    render(list({ filterFacets: [facet], filterValues: {} }));
    expect(screen.getByText(`${longLabel} (1)`).textContent).toBe(`${longLabel} (1)`);
    expect(screen.getByTestId("list-filter-chip-filter-weg").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });
});

const Hidden = () => null;

describe("the list header slot", () => {
  test("stacked notices keep a gap between them", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS}
        headerSlot={
          <>
            <NativeBanner variant="error">Refused</NativeBanner>
            <NativeBanner variant="info">Stale</NativeBanner>
          </>
        }
      />,
    );
    const slot = screen.getByText("Refused").closest("[role=alert]")?.parentElement;
    expect(slot).not.toBeNull();
    expect(getComputedStyle(slot as HTMLElement).gap).toBe("12px");
  });

  test("a mounted header that draws nothing takes no room", () => {
    render(
      <NativeDataTable
        columns={LEASE_COLUMNS}
        rows={LEASE_ROWS}
        testId="l"
        headerSlot={<Hidden />}
      />,
    );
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
