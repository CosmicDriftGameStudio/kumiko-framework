import { describe, expect, mock, test } from "bun:test";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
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
import { DataTable, paddingClasses, paddingOf } from "./_primitives-helpers.tsx";
import { fireEvent, render, screen } from "./test-utils.tsx";

function EditableSwatch({ value, column, onChange }: ColumnRendererProps): ReactNode {
  return (
    <input
      data-testid={`edit-${column.field}`}
      value={String(value)}
      onChange={(e) => onChange?.(e.target.value)}
    />
  );
}

type TableProps = ComponentProps<typeof DataTable>;

const column = (field: string, label: string) =>
  ({ field, label, type: "string", sortable: false }) as const;
const nameCols = [column("name", "Name")];
const oneRow = [{ id: "r1", values: { name: "Alice" } }];
const rowsOfCount = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i}`, values: { name: `A${i}` } }));

const table = (props: Partial<TableProps> = {}) => (
  <DataTable columns={nameCols} rows={oneRow} testId="dt" {...props} />
);
const renderTable = (props: Partial<TableProps> = {}) => render(table(props));

const renderGerman = (ui: ReactNode) =>
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de" })}
      fallbackBundles={[{ de: localeDeBundle }, kumikoDefaultTranslations]}
    >
      {ui}
    </LocaleProvider>,
  );

/** Table itself renders a `table-container` div; the card frame is one level further up. */
const cardFrame = () => screen.getByTestId("dt").parentElement?.parentElement;

const attr = (testId: string, name: string) => screen.getByTestId(testId).getAttribute(name);
const text = (testId: string) => screen.getByTestId(testId).textContent;
const isDisabled = (testId: string) => (screen.getByTestId(testId) as HTMLButtonElement).disabled;

function clickSortButton(field: string): void {
  fireEvent.click(screen.getByTestId(`column-${field}`).querySelector("button") as HTMLElement);
}

describe("DataTable", () => {
  test("facet chips: click selects the chip's values, pressed follows filterValues, hideEmpty drops zero-count chips", () => {
    const onFilterChange = mock();
    renderTable({
      filterFacets: [
        {
          field: "status",
          label: "Status",
          options: [],
          showCounts: true,
          hideEmpty: true,
          chips: [
            { id: "all", label: "All", values: [], count: 5 },
            { id: "open", label: "Open", values: ["open"], count: 3 },
            { id: "done", label: "Done", values: ["done"], count: 0 },
          ],
        },
      ],
      filterValues: { status: ["open"] },
      onFilterChange,
    });

    expect(screen.queryByTestId("facet-status-done")).toBeNull();
    expect(attr("facet-status-open", "aria-pressed")).toBe("true");
    expect(attr("facet-status-all", "aria-pressed")).toBe("false");
    expect(text("facet-status-open")).toContain("3");

    fireEvent.click(screen.getByTestId("facet-status-all"));
    expect(onFilterChange).toHaveBeenCalledWith("status", []);
  });

  test("select facet: choosing the active entry again keeps the filter", async () => {
    const onFilterChange = mock();
    renderTable({
      filterFacets: [
        {
          field: "status",
          label: "Status",
          options: [],
          display: "select",
          chips: [
            { id: "all", label: "All", values: [] },
            { id: "open", label: "Open", values: ["open"] },
          ],
        },
      ],
      filterValues: { status: ["open"] },
      onFilterChange,
    });
    const user = userEvent.setup();
    await user.click(screen.getByTestId("facet-status"));
    await user.click(await screen.findByTestId("facet-status-open"));
    expect(onFilterChange).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("facet-status"));
    await user.click(await screen.findByTestId("facet-status-all"));
    expect(onFilterChange).toHaveBeenCalledWith("status", []);
  });

  test("empty rows render empty-state slot with derived testId", () => {
    renderTable({ rows: [] });
    screen.getByTestId("dt-empty");
  });

  test("empty rows without emptyState translate the default label", () => {
    renderGerman(table({ rows: [] }));
    expect(text("dt-empty")).toBe("Noch keine Einträge.");
  });

  test("rows + cells get individual testIds for E2E hooks", () => {
    renderTable({
      columns: [...nameCols, { ...column("active", "Active"), type: "boolean" }],
      rows: [{ id: "r1", values: { name: "Alice", active: true } }],
    });
    screen.getByTestId("row-r1");
    expect(text("cell-r1-name")).toBe("Alice");
    expect(text("cell-r1-active")).toBe("Yes");
  });

  test("onRowClick fires with the clicked row", () => {
    const onRowClick = mock();
    renderTable({ onRowClick });
    fireEvent.click(screen.getByTestId("row-r1"));
    expect(onRowClick).toHaveBeenCalledWith(oneRow[0]);
  });

  // A relatedList in a tabs-mode Akte already sits in a tab panel; a card frame would nest.
  describe("chromeless", () => {
    const frameClasses = ["border", "rounded-lg", "bg-card"];

    test("default: table renders with its own card frame", () => {
      renderTable();
      for (const name of frameClasses) expect(cardFrame()?.className).toContain(name);
    });

    test("chromeless: table drops the card frame, table markup is unchanged", () => {
      renderTable({ chromeless: true });
      for (const name of frameClasses) expect(cardFrame()?.className).not.toContain(name);
      screen.getByTestId("row-r1");
    });
  });

  // scrollBody bounds the table to the available height and scrolls the rows inside it.
  describe("scrollBody", () => {
    const longRows = rowsOfCount(50);

    function expectScrollSurface(): void {
      for (const name of ["overflow-auto", "flex-1", "min-h-0"]) {
        expect(cardFrame()?.className).toContain(name);
      }
    }

    test("default: table has no fixed height and grows with its content", () => {
      renderTable({ rows: longRows });
      expect(cardFrame()?.className).not.toContain("overflow-y-auto");
      expect(cardFrame()?.className).toContain("overflow-hidden");
    });

    test("scrollBody: a long list fills its flex container and scrolls internally", () => {
      renderTable({ rows: longRows, scrollBody: true });
      expectScrollSurface();
      expect(screen.getAllByTestId(/^row-/)).toHaveLength(50);
    });

    test("scrollBody: inner scroll surface keeps flex-1 even for a short list (only the outer wrapper sizes to content)", () => {
      renderTable({ scrollBody: true });
      expectScrollSurface();
    });

    test("scrollBody: the outer wrapper shrinks (min-h-0) without flex-1, toolbar and pager footer do not shrink", () => {
      renderTable({
        scrollBody: true,
        toolbarStart: <input data-testid="search" />,
        pager: { page: 1, limit: 50, total: 1, onPageChange: mock() },
      });
      const toolbar = screen.getByTestId("dt-toolbar");
      expect(toolbar.className).toContain("shrink-0");
      const outer = toolbar.parentElement;
      expect(outer?.className).toContain("min-h-0");
      expect(outer?.className).not.toContain("flex-1");
      expect(screen.getByTestId("dt-pager").className).toContain("shrink-0");
    });

    test("FillContainer: min-h-0 without flex-1 by default, flex-1 only with grow", () => {
      const { FillContainer } = defaultPrimitives;
      if (FillContainer === undefined) throw new Error("defaultPrimitives has no FillContainer");
      render(
        <>
          <FillContainer testId="fill-default">x</FillContainer>
          <FillContainer testId="fill-grow" grow>
            x
          </FillContainer>
        </>,
      );
      const plain = screen.getByTestId("fill-default").className;
      expect(plain).toContain("min-h-0");
      expect(plain).not.toContain("flex-1");
      const grown = screen.getByTestId("fill-grow").className;
      expect(grown).toContain("min-h-0");
      expect(grown).toContain("flex-1");
    });
  });

  // Each click returns the next of three sort states; RenderList writes it to the URL.
  describe("Sort-Header", () => {
    const sortableCols = [
      { field: "name", label: "Name", type: "string", sortable: true },
      { field: "createdAt", label: "Created", type: "timestamp", sortable: true },
      { field: "id", label: "ID", type: "string", sortable: false },
    ] as const;
    const rows = [{ id: "r1", values: { name: "A", createdAt: "2026-01-01", id: "r1" } }];
    const renderSortable = (props: Partial<TableProps> = {}) =>
      renderTable({ columns: sortableCols, rows, onSortChange: mock(), ...props });
    const headerButton = (field: string) =>
      screen.getByTestId(`column-${field}`).querySelector("button");

    test("without onSortChange: header remains plain (no button, no cursor)", () => {
      renderSortable({ onSortChange: undefined });
      expect(headerButton("name")).toBeNull();
    });

    test("with onSortChange: sortable column renders Button + ArrowUpDown icon", () => {
      renderSortable();
      expect(headerButton("name")).not.toBeNull();
      expect(attr("column-name", "aria-sort")).toBe("none");
    });

    test("non-sortable column renders no button (even with onSortChange)", () => {
      renderSortable();
      expect(headerButton("id")).toBeNull();
    });

    test("aria-sort=ascending when sort.field matches + dir=asc", () => {
      renderSortable({ sort: { field: "name", dir: "asc" } });
      expect(attr("column-name", "aria-sort")).toBe("ascending");
      expect(attr("column-createdAt", "aria-sort")).toBe("none");
    });

    test("aria-sort=descending when dir=desc", () => {
      renderSortable({ sort: { field: "name", dir: "desc" } });
      expect(attr("column-name", "aria-sort")).toBe("descending");
    });

    test.each<[string, TableProps["sort"], string, TableProps["sort"]]>([
      ["without active sort: asc", undefined, "name", { field: "name", dir: "asc" }],
      [
        "with active asc: desc",
        { field: "name", dir: "asc" },
        "name",
        { field: "name", dir: "desc" },
      ],
      ["with active desc: null (back to unsorted)", { field: "name", dir: "desc" }, "name", null],
      [
        "on another column: starts at asc",
        { field: "name", dir: "desc" },
        "createdAt",
        { field: "createdAt", dir: "asc" },
      ],
    ])("click %s", (_name, sort, field, next) => {
      const onSortChange = mock();
      renderSortable({ sort, onSortChange });
      clickSortButton(field);
      expect(onSortChange).toHaveBeenCalledWith(next);
    });
  });

  // Only the UI here; offsets and server wiring live in KumikoScreen.
  describe("Pager", () => {
    const pager = (page: number, total = 3000, onPageChange: (page: number) => void = mock()) => ({
      page,
      limit: 50,
      total,
      onPageChange,
    });

    test("without pager prop: no pager in the DOM", () => {
      renderTable();
      expect(screen.queryByTestId("dt-pager")).toBeNull();
    });

    test("pager with total=0: no footer, as there is nothing to page through", () => {
      renderTable({ rows: [], pager: pager(1, 0) });
      expect(screen.queryByTestId("dt-pager")).toBeNull();
    });

    test("an empty page with total above 0 keeps the pager so the user can page back", () => {
      renderTable({ rows: [], pager: pager(3, 120) });
      screen.getByTestId("dt-pager");
      expect(isDisabled("dt-pager-prev")).toBe(false);
    });

    test("page=1: Prev button disabled, Next enabled", () => {
      renderTable({ pager: pager(1) });
      expect(isDisabled("dt-pager-prev")).toBe(true);
      expect(isDisabled("dt-pager-next")).toBe(false);
    });

    test("page=last: Next button disabled", () => {
      renderTable({ pager: pager(60) });
      expect(isDisabled("dt-pager-next")).toBe(true);
    });

    test.each<[string, number, number]>([
      ["next", 1, 2],
      ["prev", 3, 2],
    ])("clicking %s on page=%i: onPageChange(%i)", (button, page, expected) => {
      const onPageChange = mock();
      renderTable({ pager: pager(page, 3000, onPageChange) });
      fireEvent.click(screen.getByTestId(`dt-pager-${button}`));
      expect(onPageChange).toHaveBeenCalledWith(expected);
    });

    test("Default locale (en): status, page X of Y, and aria labels from i18n fallback", () => {
      renderTable({ pager: pager(2) });
      expect(text("dt-pager-status")).toBe("51–100 of 3,000");
      expect(text("dt-pager-page-label")).toBe("Page 2 of 60");
      expect(attr("dt-pager-prev", "aria-label")).toBe("Previous page");
      expect(attr("dt-pager-next", "aria-label")).toBe("Next page");
    });

    test("de locale: status, page X of Y, and aria labels come from i18n instead of hardcoded English", () => {
      renderGerman(table({ pager: pager(1) }));
      expect(text("dt-pager-status")).toBe("1–50 von 3.000");
      expect(text("dt-pager-page-label")).toBe("Seite 1 von 60");
      expect(attr("dt-pager-prev", "aria-label")).toBe("Vorherige Seite");
      expect(attr("dt-pager-next", "aria-label")).toBe("Nächste Seite");
    });
  });

  // Toolbar and footer are pinned outside the scroll surface, at any row count.
  describe("scrollBody layout", () => {
    const rows = rowsOfCount(3);
    const pager = { page: 1, limit: 50, total: 3, onPageChange: mock() };
    const stickyFooter = (testId: string) =>
      screen.getByTestId(testId).hasAttribute("data-kumiko-sticky-footer");
    const inScroll = (testId: string) =>
      screen.getByTestId("dt-scroll").contains(screen.getByTestId(testId));

    test("a pinned pager carries the sticky-footer marker, an unpinned one does not", () => {
      const { unmount } = renderTable({ rows, scrollBody: true, pager });
      expect(stickyFooter("dt-pager")).toBe(true);
      unmount();
      renderTable({ rows, pager });
      expect(stickyFooter("dt-pager")).toBe(false);
    });

    test("a plain pager is no footer bar even when pinned, so it carries no marker", () => {
      render(
        <Pager testId="pg" page={1} limit={50} total={3} onPageChange={mock()} pinned plain />,
      );
      expect(stickyFooter("pg")).toBe(false);
    });

    test("Pager is a sibling of the scroll container, not its child", () => {
      renderTable({ rows, scrollBody: true, pager });
      const scroll = screen.getByTestId("dt-scroll");
      expect(inScroll("dt-pager")).toBe(false);
      expect(scroll.parentElement).toBe(screen.getByTestId("dt-pager").parentElement);
      expect(inScroll("dt")).toBe(true);
    });

    // Else absolutely placed sr-only cell labels widen the page.
    test("the scroll container is positioned", () => {
      renderTable({ rows, scrollBody: true });
      expect(screen.getByTestId("dt-scroll").classList.contains("relative")).toBe(true);
    });

    test("without scrollBody, the pager remains unchanged below the table, without a scroll container", () => {
      renderTable({ rows, pager });
      expect(screen.queryByTestId("dt-scroll")).toBeNull();
      screen.getByTestId("dt-pager");
    });

    test("without a pager, the footer shows the count (singular and plural)", () => {
      const { rerender } = renderTable({ rows, scrollBody: true });
      expect(text("dt-footer-count")).toBe("3 entries");
      rerender(table({ rows: rows.slice(0, 1), scrollBody: true }));
      expect(text("dt-footer-count")).toBe("1 entry");
    });

    test("with 0 rows the empty block is in the scroll container and no count line repeats it", () => {
      renderTable({ rows: [], scrollBody: true });
      expect(inScroll("dt-empty")).toBe(true);
      expect(screen.queryByTestId("dt-footer")).toBeNull();
      expect(screen.queryByTestId("dt-footer-count")).toBeNull();
    });

    test("infinite: sentinel is in the scroll container, footer counts the loaded rows", () => {
      renderTable({ rows, scrollBody: true, onReachEnd: mock(), hasMore: true });
      expect(inScroll("dt-sentinel")).toBe(true);
      expect(text("dt-footer-count")).toBe("3 entries");
    });

    test("without scrollBody, there is no count footer", () => {
      renderTable({ rows });
      expect(screen.queryByTestId("dt-footer")).toBeNull();
    });
  });

  // Only the marker here; the observer-fire path lives in KumikoScreen.EntityListBody.
  describe("InfiniteSentinel", () => {
    const sentinelProps = (rows: number, hasMore: boolean, loadingMore = false) => ({
      rows: rowsOfCount(rows),
      onReachEnd: mock(),
      hasMore,
      loadingMore,
    });

    test("without onReachEnd: no sentinel in the DOM", () => {
      renderTable();
      expect(screen.queryByTestId("dt-sentinel")).toBeNull();
    });

    test("with onReachEnd + hasMore=true + loadingMore=false: empty sentinel", () => {
      renderTable(sentinelProps(1, true));
      expect(screen.getByTestId("dt-sentinel").querySelector("svg")).toBeNull();
      expect(screen.queryByTestId("dt-sentinel-end")).toBeNull();
    });

    test("loadingMore=true: spinner visible", () => {
      renderTable(sentinelProps(1, true, true));
      expect(screen.getByTestId("dt-sentinel").querySelector("svg")).not.toBeNull();
    });

    // END_LABEL_MIN_ROWS is the default page size: shorter lists show their end on their own.
    test.each<[number]>([[1], [END_LABEL_MIN_ROWS - 1]])(
      "hasMore=false + %i rows: no end marker",
      (rows) => {
        renderTable(sentinelProps(rows, false));
        expect(screen.queryByTestId("dt-sentinel-end")).toBeNull();
        expect(text("dt-sentinel")).toBe("");
      },
    );

    test.each<[number]>([[END_LABEL_MIN_ROWS], [60]])(
      "hasMore=false + %i rows: 'End of list' marker",
      (rows) => {
        renderTable(sentinelProps(rows, false));
        expect(text("dt-sentinel-end")).toContain("End of list");
      },
    );

    test("hasMore=false + de locale: marker comes from i18n instead of being hardcoded", () => {
      renderGerman(table(sentinelProps(60, false)));
      expect(text("dt-sentinel-end")).toBe("— Ende der Liste —");
    });
  });

  describe("highlighted column", () => {
    const rows = [{ id: "r1", values: { name: "Alice", y2026: 42 } }];
    const highlighted = (sortable: boolean) => [
      ...nameCols,
      { field: "y2026", label: "2026", type: "number", sortable, highlighted: true } as const,
    ];
    const marked = (testId: string) => attr(testId, "data-highlighted");

    test("marks header + cell of the highlighted column, leaves others alone", () => {
      renderTable({ columns: highlighted(false), rows });
      expect(marked("column-y2026")).toBe("true");
      expect(marked("column-name")).toBeNull();
      expect(marked("cell-r1-y2026")).toBe("true");
      expect(marked("cell-r1-name")).toBeNull();
    });

    test("marks the header of a highlighted sortable column too", () => {
      renderTable({ columns: highlighted(true), rows, onSortChange: mock() });
      expect(marked("column-y2026")).toBe("true");
      expect(marked("column-name")).toBeNull();
    });
  });

  describe("testId overrides", () => {
    test("getRowTestId/getCellTestId override the row-<id>/cell-<id>-<field> defaults", () => {
      renderTable({
        getRowTestId: (row) => `own-row-${row.id}`,
        getCellTestId: (row, field) => `own-cell-${row.id}-${field}`,
      });
      screen.getByTestId("own-row-r1");
      screen.getByTestId("own-cell-r1-name");
      expect(screen.queryByTestId("row-r1")).toBeNull();
    });

    test("without overrides, defaults stay row-<id>/cell-<id>-<field>", () => {
      renderTable();
      screen.getByTestId("row-r1");
      screen.getByTestId("cell-r1-name");
    });
  });

  describe("onCellChange (editable cell)", () => {
    const editable = (field: string, label: string) => ({
      ...column(field, label),
      renderer: { react: { __component: "EditableSwatch" } },
    });
    const renderSwatch = (props: Partial<TableProps>) =>
      render(
        <ColumnRenderersProvider value={{ EditableSwatch }}>
          {table({ columns: [editable("name", "Name")], ...props })}
        </ColumnRenderersProvider>,
      );

    test("column-renderer receives onChange bound to (rowId, field, value) when onCellChange is set", () => {
      const onCellChange = mock();
      renderSwatch({ onCellChange });
      fireEvent.change(screen.getByTestId("edit-name"), { target: { value: "Bob" } });
      expect(onCellChange).toHaveBeenCalledWith("r1", "name", "Bob");
    });

    test("without onCellChange, the component renderer gets no onChange (read-only)", () => {
      renderSwatch({});
      expect((screen.getByTestId("edit-name") as HTMLInputElement).value).toBe("Alice");
    });

    test("plain cell still fires onRowClick when onCellChange is set (stopPropagation only on editable)", () => {
      const onRowClick = mock();
      renderSwatch({
        columns: [...nameCols, editable("edit", "Edit")],
        rows: [{ id: "r1", values: { name: "Alice", edit: "x" } }],
        onRowClick,
        onCellChange: mock(),
      });
      fireEvent.click(screen.getByTestId("cell-r1-name"));
      expect(onRowClick).toHaveBeenCalled();
    });

    test("format-spec renderer ignores onCellChange — no crash, plain formatted text", () => {
      const onCellChange = mock();
      renderTable({
        columns: [
          {
            ...column("amount", "Amount"),
            type: "number",
            renderer: { format: "currency", currency: "EUR", locale: "de-DE" },
          },
        ],
        rows: [{ id: "r1", values: { amount: 4200 } }],
        onCellChange,
      });
      expect(text("cell-r1-amount")).toBe("42,00\u00a0€");
      expect(onCellChange).not.toHaveBeenCalled();
    });
  });
});

describe("DataTable toolbar slots", () => {
  test("toolbarStart + toolbarEnd render in one row; title is not rendered (it is in the breadcrumb)", () => {
    renderTable({
      columns: [],
      rows: [],
      toolbarTitle: "Items",
      toolbarStart: <input data-testid="search" />,
      toolbarEnd: (
        <button type="button" data-testid="create">
          + Neu
        </button>
      ),
    });
    const toolbar = screen.getByTestId("dt-toolbar");
    expect(toolbar.textContent).not.toContain("Items");
    expect(toolbar.querySelector('[data-testid="search"]')).not.toBeNull();
    expect(toolbar.querySelector('[data-testid="create"]')).not.toBeNull();
  });

  test("without toolbar slots, no toolbar container is rendered", () => {
    renderTable({ columns: [], rows: [] });
    expect(screen.queryByTestId("dt-toolbar")).toBeNull();
  });
});

// A list screen has no PageSection around it, so DataTable's wrapper is its screen chrome.
describe("DataTable screenPadding", () => {
  // table → [data-slot="table-container"] → card frame → padding wrapper.
  const paddingWrapper = () => cardFrame()?.parentElement;

  test("screenPadding: the table's screen chrome matches PageSection and FormScreenShell", () => {
    render(
      <>
        <PageSection testId="page-pad">x</PageSection>
        <FormScreenShell testId="shell-pad">x</FormScreenShell>
        {table({ screenPadding: true })}
      </>,
    );
    expect(paddingClasses(paddingWrapper())).toEqual(paddingOf("page-pad"));
    expect(paddingClasses(paddingWrapper())).toEqual(paddingOf("shell-pad"));
  });

  test("default: an embedded table keeps its symmetric inset (relatedList unchanged)", () => {
    renderTable();
    expect(paddingClasses(paddingWrapper())).toEqual(["p-6"]);
  });

  // In a tabs-mode Card the body already pads; a second inset misaligns sibling banners.
  test("screenPadding=false: no wrapper inset at all (host Card already pads)", () => {
    renderTable({ screenPadding: false });
    expect(paddingClasses(paddingWrapper())).toEqual([]);
  });

  test("scrollBody wins over screenPadding: the wrapper fills its container without the screen inset", () => {
    const { container } = renderTable({ scrollBody: true, screenPadding: true });
    const wrapper = container.firstElementChild;
    expect(wrapper?.className).toContain("h-full");
    expect(paddingClasses(wrapper)).toEqual([]);
  });
});
