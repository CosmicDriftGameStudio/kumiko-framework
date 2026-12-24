// The DataTable primitive itself: chrome, scrolling, sorting, paging and cells. Row actions have
// their own file; offsets, the URL and server wiring are covered with KumikoScreen.
import { describe, expect, mock, test } from "bun:test";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import type { ReactElement } from "react";
import {
  type ColumnRendererProps,
  ColumnRenderersProvider,
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "../../index.ts";
import { defaultPrimitives, END_LABEL_MIN_ROWS, FormScreenShell } from "../primitives/index.tsx";
import { PageSection } from "../primitives/layout.tsx";
import { Pager } from "../primitives/pager.tsx";
import { paddingClasses, paddingOf } from "./_primitives-helpers.tsx";
import {
  absent,
  byId,
  classesOf,
  col,
  mountTable,
  rowsOf,
  type TableProps,
  WIDE,
} from "./_table-stage.tsx";
import { click, fireEvent, render, restoreViewportWidthAfterEach, screen } from "./test-utils.tsx";

const show = (props: Partial<TableProps> = {}) =>
  mountTable({ columns: [col("name")], rows: rowsOf({ name: "Ada" }), ...props });
const inGerman = (table: ReactElement) => (
  <LocaleProvider
    resolver={createStaticLocaleResolver({ locale: "de" })}
    fallbackBundles={[{ de: localeDeBundle }, kumikoDefaultTranslations]}
  >
    {table}
  </LocaleProvider>
);
const manyRows = (count: number) =>
  rowsOf(...Array.from({ length: count }, (_, index) => ({ name: `A${index}` })));

// table → [data-slot="table-container"] → card frame → padding wrapper
const cardFrame = () => byId("t").parentElement?.parentElement;
const attr = (testId: string, name: string) => byId(testId).getAttribute(name);
const text = (testId: string) => byId(testId).textContent;

restoreViewportWidthAfterEach();

const FillContainer = defaultPrimitives.FillContainer ?? (() => null);

const Swatch = ({ value, column, onChange }: ColumnRendererProps) => (
  <input
    data-testid={`edit-${column.field}`}
    value={String(value)}
    readOnly={onChange === undefined}
    onChange={(event) => onChange?.(event.target.value)}
  />
);

describe("DataTable cells", () => {
  test("rows and cells have testIds for E2E tests, which the caller can replace", () => {
    const { unmount } = show({
      columns: [col("name"), col("active", { type: "boolean" })],
      rows: rowsOf({ name: "Ada", active: true }),
    });
    expect([text("row-r1"), text("cell-r1-name"), text("cell-r1-active")]).toEqual([
      "AdaYes",
      "Ada",
      "Yes",
    ]);
    unmount();
    show({
      getRowTestId: (row) => `own-row-${row.id}`,
      getCellTestId: (row, field) => `own-cell-${row.id}-${field}`,
    });
    expect([text("own-row-r1"), text("own-cell-r1-name")]).toEqual(["Ada", "Ada"]);
    expect(absent("row-r1")).toBe(true);
  });

  test.each([false, true])(
    "header and cells of a highlighted column are marked (sortable %p)",
    (sortable) => {
      show({
        columns: [col("name"), col("y2026", { highlighted: true, sortable })],
        rows: rowsOf({ name: "Ada", y2026: 42 }),
        onSortChange: () => {},
      });
      const marks = ["column-name", "cell-r1-name", "column-y2026", "cell-r1-y2026"].map((testId) =>
        attr(testId, "data-highlighted"),
      );
      expect(marks).toEqual([null, null, "true", "true"]);
    },
  );

  test("without rows there is a translated empty state", () => {
    mountTable({ rows: [] }, WIDE, inGerman);
    expect(text("t-empty")).toBe("Noch keine Einträge.");
  });

  const swatch = { renderer: { react: { __component: "Swatch" } } };
  const showSwatch = (props: Partial<TableProps> = {}) => {
    const columns = [col("name"), col("color", swatch)];
    const rows = rowsOf({ name: "Ada", color: "red" });
    mountTable({ columns, rows, ...props }, WIDE, (table) => (
      <ColumnRenderersProvider value={{ Swatch }}>{table}</ColumnRenderersProvider>
    ));
    return screen.getByTestId<HTMLInputElement>("edit-color");
  };

  test("an editable cell reports row, field and value; the plain cell still opens the row", () => {
    const calls = { onCellChange: mock(), onRowClick: mock() };
    fireEvent.change(showSwatch(calls), { target: { value: "blue" } });
    expect(calls.onCellChange.mock.calls).toEqual([["r1", "color", "blue"]]);
    fireEvent.click(byId("cell-r1-name"));
    expect(calls.onRowClick.mock.calls).toEqual([
      [{ id: "r1", values: { name: "Ada", color: "red" } }],
    ]);
  });

  test("without onCellChange the renderer gets no onChange", () => {
    const { value, readOnly } = showSwatch();
    expect({ value, readOnly }).toEqual({ value: "red", readOnly: true });
  });

  test("a format renderer stays plain text beside onCellChange", () => {
    const euros = { format: "currency", currency: "EUR", locale: "de-DE" } as const;
    show({
      columns: [col("amount", { type: "number", renderer: euros })],
      rows: rowsOf({ amount: 4200 }),
      onCellChange: () => {},
    });
    expect(text("cell-r1-amount")).toBe("42,00\u00a0€");
    expect(byId("cell-r1-amount").querySelector("input")).toBeNull();
  });
});

describe("DataTable toolbar", () => {
  const chips = [
    { id: "all", label: "All", values: [], count: 5 },
    { id: "open", label: "Open", values: ["open"], count: 3 },
    { id: "done", label: "Done", values: ["done"], count: 0 },
  ];
  type Facet = NonNullable<TableProps["filterFacets"]>[number];
  function showStatusFacet(extra: Partial<Facet>) {
    const onFilterChange = mock();
    const facet = { field: "status", label: "Status", options: [], chips, ...extra };
    show({ filterFacets: [facet], filterValues: { status: ["open"] }, onFilterChange });
    return onFilterChange;
  }

  test("facet chips show count and selection; hideEmpty drops those without entries", async () => {
    const onFilterChange = showStatusFacet({ showCounts: true, hideEmpty: true });
    expect(absent("facet-status-done")).toBe(true);
    expect(attr("facet-status-open", "aria-pressed")).toBe("true");
    expect(attr("facet-status-all", "aria-pressed")).toBe("false");
    expect(text("facet-status-open")).toContain("3");
    await click(byId("facet-status-all"));
    expect(onFilterChange).toHaveBeenCalledWith("status", []);
  });

  test("in a select facet choosing the active entry again keeps the filter", async () => {
    const onFilterChange = showStatusFacet({ display: "select" });
    await click(byId("facet-status"));
    await click(await screen.findByTestId("facet-status-open"));
    expect(onFilterChange).not.toHaveBeenCalled();
    await click(byId("facet-status"));
    await click(await screen.findByTestId("facet-status-all"));
    expect(onFilterChange).toHaveBeenCalledWith("status", []);
  });

  test("start and end slot share the toolbar; the title is left to the breadcrumb", () => {
    show({ toolbarTitle: "Items", toolbarStart: <i>search</i>, toolbarEnd: <b>create</b> });
    expect(text("t-toolbar")).toBe("searchcreate");
  });

  test("without slots there is no toolbar", () => {
    show();
    expect(absent("t-toolbar")).toBe(true);
  });
});

describe("DataTable sorting", () => {
  const showSortable = (props: Partial<TableProps> = {}) =>
    show({
      columns: [col("name", { sortable: true }), col("created", { sortable: true }), col("id")],
      onSortChange: () => {},
      ...props,
    });
  const fields = ["name", "created", "id"];
  const sortButton = (field: string) => byId(`column-${field}`).querySelector("button");

  test("only sortable columns have a sort button, and only with onSortChange", () => {
    const { unmount } = showSortable();
    expect(fields.map((field) => sortButton(field) !== null)).toEqual([true, true, false]);
    unmount();
    showSortable({ onSortChange: undefined });
    expect(fields.map(sortButton)).toEqual([null, null, null]);
  });

  const nameAsc = { field: "name", dir: "asc" } as const;
  const nameDesc = { field: "name", dir: "desc" } as const;
  test.each<[string, TableProps["sort"], string, string, TableProps["sort"]]>([
    ["unsorted", undefined, "none", "name", nameAsc],
    ["ascending", nameAsc, "ascending", "name", nameDesc],
    ["descending", nameDesc, "descending", "name", null],
    ["another column", nameDesc, "descending", "created", { field: "created", dir: "asc" }],
  ])(
    "%s: the header says so and a click asks for the next state",
    (_name, sort, aria, field, next) => {
      const onSortChange = mock();
      showSortable({ sort, onSortChange });
      expect(attr("column-name", "aria-sort")).toBe(aria);
      expect(attr("column-created", "aria-sort")).toBe("none");
      fireEvent.click(sortButton(field) as HTMLElement);
      expect(onSortChange.mock.calls).toEqual([[next]]);
    },
  );
});

describe("DataTable pager", () => {
  const pager = (page: number, total = 3000, onPageChange: (page: number) => void = () => {}) => ({
    page,
    limit: 50,
    total,
    onPageChange,
  });
  const isDisabled = (testId: string) => byId(testId).matches(":disabled");

  test.each<[string, Partial<TableProps>]>([
    ["without a pager", {}],
    ["with nothing to page through", { rows: [], pager: pager(1, 0) }],
  ])("%s there is no footer", (_name, props) => {
    show(props);
    expect(absent("t-pager")).toBe(true);
  });

  test.each([
    ["first", 1, true, false],
    ["last", 60, false, true],
  ])("on the %s page the way out of range is disabled", (_name, page, previous, next) => {
    show({ pager: pager(page) });
    expect([isDisabled("t-pager-prev"), isDisabled("t-pager-next")]).toEqual([previous, next]);
  });

  test("an empty page past the end keeps the pager, so the user can page back", () => {
    show({ rows: [], pager: pager(3, 120) });
    expect(isDisabled("t-pager-prev")).toBe(false);
  });

  test("next and previous report the neighbouring page", () => {
    const onPageChange = mock();
    show({ pager: pager(3, 3000, onPageChange) });
    fireEvent.click(byId("t-pager-next"));
    fireEvent.click(byId("t-pager-prev"));
    expect(onPageChange.mock.calls).toEqual([[4], [2]]);
  });

  test.each([
    [
      "en",
      (table: ReactElement) => table,
      "51–100 of 3,000",
      "Page 2 of 60",
      "Previous page",
      "Next page",
    ],
    ["de", inGerman, "51–100 von 3.000", "Seite 2 von 60", "Vorherige Seite", "Nächste Seite"],
  ])("its texts follow the locale %s", (_locale, frame, status, page, previous, next) => {
    mountTable({ pager: pager(2) }, WIDE, frame);
    expect(text("t-pager-status")).toBe(status);
    expect(text("t-pager-page-label")).toBe(page);
    expect(attr("t-pager-prev", "aria-label")).toBe(previous);
    expect(attr("t-pager-next", "aria-label")).toBe(next);
  });

  test("only a pinned pager is a sticky footer, and a plain one never", () => {
    const { unmount } = show({ scrollBody: true, pager: pager(1) });
    expect(byId("t-pager").hasAttribute("data-kumiko-sticky-footer")).toBe(true);
    unmount();
    show({ pager: pager(1) });
    expect(byId("t-pager").hasAttribute("data-kumiko-sticky-footer")).toBe(false);
    render(<Pager testId="plain" {...pager(1)} pinned plain />);
    expect(byId("plain").hasAttribute("data-kumiko-sticky-footer")).toBe(false);
  });
});

// scrollBody bounds the table to the available height: rows scroll, toolbar and footer do not.
describe("DataTable scrollBody", () => {
  const rows = manyRows(3);
  const pager = { page: 1, limit: 50, total: 3, onPageChange: () => {} };
  const scrolls = (testId: string) => byId("t-scroll").contains(byId(testId));

  test("by default the table grows with its rows and has neither scroller nor footer", () => {
    show({ rows, pager });
    expect(cardFrame()?.className).toContain("overflow-hidden");
    expect(cardFrame()?.className).not.toContain("overflow-y-auto");
    expect([absent("t-scroll"), absent("t-footer"), absent("t-pager")]).toEqual([
      true,
      true,
      false,
    ]);
  });

  test.each([1, 50])("with %i rows the inner surface fills its container and scrolls", (count) => {
    show({ rows: manyRows(count), scrollBody: true });
    expect([...(cardFrame()?.classList ?? [])]).toEqual(
      expect.arrayContaining(["overflow-auto", "flex-1", "min-h-0"]),
    );
    expect(screen.getAllByTestId(/^row-/)).toHaveLength(count);
    // Else absolutely placed sr-only cell labels widen the page.
    expect(classesOf("t-scroll")).toContain("relative");
  });

  test("toolbar and pager stay outside the scroller and do not shrink, the wrapper may", () => {
    show({ rows, scrollBody: true, toolbarStart: "search", pager });
    expect([scrolls("t"), scrolls("t-toolbar"), scrolls("t-pager")]).toEqual([true, false, false]);
    expect(byId("t-scroll").parentElement).toBe(byId("t-pager").parentElement);
    expect(classesOf("t-toolbar")).toContain("shrink-0");
    expect(classesOf("t-pager")).toContain("shrink-0");
    const wrapper = byId("t-toolbar").parentElement;
    expect(wrapper?.className).toContain("min-h-0");
    expect(wrapper?.className).not.toContain("flex-1");
  });

  test.each([
    [1, "1 entry"],
    [3, "3 entries"],
  ])("without a pager the footer counts %i rows", (count, label) => {
    show({ rows: manyRows(count), scrollBody: true });
    expect(text("t-footer-count")).toBe(label);
  });

  test("an empty table shows its empty state in the scroller and no count", () => {
    show({ rows: [], scrollBody: true });
    expect(scrolls("t-empty")).toBe(true);
    expect([absent("t-footer"), absent("t-footer-count")]).toEqual([true, true]);
  });

  test("an endless list has its sentinel in the scroller and counts the loaded rows", () => {
    show({ rows, scrollBody: true, onReachEnd: () => {}, hasMore: true });
    expect(scrolls("t-sentinel")).toBe(true);
    expect(text("t-footer-count")).toBe("3 entries");
  });

  test("a FillContainer may shrink, and grows only with grow", () => {
    render(
      <>
        <FillContainer testId="plain">x</FillContainer>
        <FillContainer testId="grown" grow>
          x
        </FillContainer>
      </>,
    );
    const flexOf = (testId: string) =>
      ["min-h-0", "flex-1"].map((name) => classesOf(testId).includes(name));
    expect([flexOf("plain"), flexOf("grown")]).toEqual([
      [true, false],
      [true, true],
    ]);
  });
});

// Only the marker; the observer that calls onReachEnd is covered with KumikoScreen.
describe("DataTable end of an endless list", () => {
  const endless = (count: number, hasMore: boolean, loadingMore = false) => ({
    rows: manyRows(count),
    onReachEnd: () => {},
    hasMore,
    loadingMore,
  });

  test("without onReachEnd there is no sentinel", () => {
    show();
    expect(absent("t-sentinel")).toBe(true);
  });

  // END_LABEL_MIN_ROWS is the default page size: a shorter list shows its end on its own.
  test.each([
    ["more to load", endless(1, true), 0, "\u00a0"],
    ["loading more", endless(1, true, true), 1, ""],
    ["the end of one row", endless(1, false), 0, ""],
    ["the end just below a page", endless(END_LABEL_MIN_ROWS - 1, false), 0, ""],
    ["the end of a full page", endless(END_LABEL_MIN_ROWS, false), 0, "— End of list —"],
  ])("%s", (_name, props, spinners, label) => {
    show(props);
    expect(byId("t-sentinel").querySelectorAll("svg")).toHaveLength(spinners);
    expect(text("t-sentinel")).toBe(label);
    expect(absent("t-sentinel-end")).toBe(label.trim() === "");
  });

  test("the end marker is translated", () => {
    mountTable(endless(60, false), WIDE, inGerman);
    expect(text("t-sentinel-end")).toBe("— Ende der Liste —");
  });
});

describe("DataTable chrome", () => {
  const paddingWrapper = () => cardFrame()?.parentElement;

  // A relatedList in a tab already sits in a panel, a second frame would nest.
  test.each([
    [false, [true, true, true]],
    [true, [false, false, false]],
  ])("chromeless=%p: its card frame", (chromeless, framed) => {
    show({ chromeless });
    const frame = cardFrame()?.className ?? "";
    expect(["border", "rounded-lg", "bg-card"].map((name) => frame.includes(name))).toEqual(framed);
    expect(text("row-r1")).toBe("Ada");
  });

  // A list screen has no PageSection around it, so the table's wrapper is its screen chrome.
  test("screenPadding is the inset of PageSection and FormScreenShell", () => {
    render(<PageSection testId="page">x</PageSection>);
    render(<FormScreenShell testId="shell">x</FormScreenShell>);
    show({ screenPadding: true });
    expect(paddingClasses(paddingWrapper())).toEqual(paddingOf("page"));
    expect(paddingClasses(paddingWrapper())).toEqual(paddingOf("shell"));
  });

  // false: the body of a host card already pads, a second inset misaligns sibling banners.
  test.each([
    [undefined, ["p-6"]],
    [false, []],
  ])("screenPadding=%p leaves the inset %p", (screenPadding, padding) => {
    show({ screenPadding });
    expect(paddingClasses(paddingWrapper())).toEqual(padding);
  });

  test("with scrollBody the wrapper fills its container instead of adding the inset", () => {
    const wrapper = show({ scrollBody: true, screenPadding: true }).container.firstElementChild;
    expect(wrapper?.className).toContain("h-full");
    expect(paddingClasses(wrapper)).toEqual([]);
  });
});
