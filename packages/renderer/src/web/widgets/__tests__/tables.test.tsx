// Tables and label/value lists: QueryTable, ResultTable, ComparisonTable, ResultPanel,
// SideBySideTable and DetailList.
import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { classesOf } from "../../__tests__/_primitives-helpers.tsx";
import { fireEvent, render, screen } from "../../__tests__/test-utils.tsx";
import { DetailList } from "../detail-list.tsx";
import { QueryTable } from "../query-table.tsx";
import { ComparisonTable, ResultPanel, ResultTable } from "../result-panel.tsx";
import { SideBySideTable } from "../side-by-side-table.tsx";
import { failure, renderWithDispatcher, serve, success } from "./_widget-stage.tsx";

describe("QueryTable", () => {
  const COLUMNS = [
    { field: "name", label: "Name" },
    { field: "plan", label: "Plan" },
  ] as const;
  const acme = { id: "t1", name: "Acme", plan: "pro" };
  const tenants = (props: Partial<ComponentProps<typeof QueryTable>> = {}) => (
    <QueryTable query="tenant:query:tenant:list" columns={COLUMNS} testId="tbl" {...props} />
  );

  test("renders the query result as DataTable rows", async () => {
    const { dispatcher } = serve(success([acme, { id: "t2", name: "Beta GmbH", plan: "free" }]));
    renderWithDispatcher(tenants(), dispatcher);
    await screen.findByText("Acme");
    screen.getByText("Beta GmbH");
    screen.getByText("Name");
  });

  test("row click provides the clicked row", async () => {
    const onRowClick = mock((_row: { id: string }) => {});
    renderWithDispatcher(tenants({ onRowClick }), serve(success([acme])).dispatcher);
    fireEvent.click(await screen.findByText("Acme"));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick.mock.calls[0]?.[0]?.id).toBe("t1");
  });

  test("a failed query shows the error state, its retry button fetches again", async () => {
    const { dispatcher, payloads } = serve(failure, success([acme]));
    renderWithDispatcher(tenants(), dispatcher);
    fireEvent.click(await screen.findByRole("button"));
    await screen.findByText("Acme");
    expect(payloads).toHaveLength(2);
  });

  test("an empty result renders the empty state", async () => {
    const { container } = renderWithDispatcher(
      tenants({ emptyState: <span>Keine Tenants</span> }),
      serve(success([])).dispatcher,
    );
    await screen.findByText("Keine Tenants");
    expect(container.querySelectorAll("tbody tr").length).toBe(0);
  });

  test("row selector extracts rows from nested result", async () => {
    const nested = { items: [{ id: "x", name: "Nested", plan: "pro" }], total: 1 };
    renderWithDispatcher(
      <QueryTable<{ items: readonly Record<string, unknown>[]; total: number }>
        query="tenant:query:tenant:list"
        columns={COLUMNS}
        rows={(data) => data.items}
      />,
      serve(success(nested)).dispatcher,
    );
    await screen.findByText("Nested");
  });
});

type Year = { readonly year: number; readonly total: number };

const yearTable = (props: Partial<ComponentProps<typeof ResultTable<Year>>> = {}) => (
  <ResultTable<Year>
    columns={[
      { header: "Jahr", cell: (row) => row.year },
      { header: "Summe", align: "right", cell: (row) => row.total },
    ]}
    rows={[
      { year: 2026, total: 100 },
      { year: 2027, total: 200 },
    ]}
    rowKey={(row) => String(row.year)}
    {...props}
  />
);

type Offer = { readonly name: string; readonly rate: number };

const offerTable = (props: Partial<ComponentProps<typeof ComparisonTable<Offer>>> = {}) => (
  <ComparisonTable<Offer>
    columns={[
      { name: "A", rate: 900 },
      { name: "B", rate: 850 },
    ]}
    columnHeader={(offer) => offer.name}
    columnKey={(offer) => offer.name}
    metricLabel="Kennzahl"
    metrics={[
      {
        label: "Rate",
        value: (offer) => `${offer.rate} €`,
        bestIndex: (offers) => ((offers[0]?.rate ?? 0) <= (offers[1]?.rate ?? 0) ? 0 : 1),
      },
    ]}
    {...props}
  />
);

describe("ResultTable and ComparisonTable card", () => {
  test.each([
    ["ResultTable", yearTable({ card: true }), "2026"],
    ["ComparisonTable", offerTable({ card: true }), "900 €"],
  ])("%s with card has a rounded border container and a muted header", (_name, table, cell) => {
    const { container } = render(table);
    expect(container.querySelector(".rounded-lg.border.bg-card")).toBeTruthy();
    expect(container.querySelector("thead.bg-muted")).toBeTruthy();
    screen.getByText(cell);
  });

  test.each([
    ["ResultTable", yearTable()],
    ["ComparisonTable", offerTable()],
  ])("%s without card has no wrapper", (_name, table) => {
    const { container } = render(table);
    expect(container.querySelector(".rounded-lg.border.bg-card")).toBeNull();
    expect(container.querySelector("thead.bg-muted")).toBeNull();
  });
});

describe("ResultTable", () => {
  test("renders the header, rows, and a right-aligned numeric column", () => {
    render(yearTable());
    screen.getByText("Jahr");
    screen.getByText("2026");
    expect(screen.getByText("Summe").className).toContain("text-right");
    expect(screen.getByText("100").className).toContain("tabular-nums");
  });

  test("without card, cells keep the DataTable gutter so values do not run together", () => {
    const { container } = render(yearTable());
    const cells = [...container.querySelectorAll("th, td")];
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.filter((cell) => !cell.classList.contains("px-2"))).toEqual([]);
  });

  test("footer rows span all but the last column, which carries the value", () => {
    const footer = [
      { label: "Subtotal", value: "300" },
      { label: "Total", value: "300", emphasize: true },
    ];
    const { container } = render(yearTable({ footer }));
    const footerRows = container.querySelectorAll("tbody tr");
    // 2 data rows + 2 footer rows.
    expect(footerRows).toHaveLength(4);
    const totalRow = footerRows[3];
    expect(totalRow?.querySelector("td[colspan]")?.textContent).toBe("Total");
    expect(totalRow?.querySelectorAll("td")[1]?.textContent).toBe("300");
    expect(totalRow?.className).toContain("font-semibold");
    screen.getByText("Subtotal");
  });

  test("single-column table: footer value still renders (not dropped)", () => {
    const { container } = render(
      yearTable({
        columns: [{ header: "Jahr", cell: (row) => row.year }],
        footer: [{ label: "Total", value: "300", emphasize: true }],
      }),
    );
    const footerRows = container.querySelectorAll("tbody tr");
    expect(footerRows).toHaveLength(3);
    const totalRow = footerRows[2];
    // Single <td> carries both label and value: colSpan is dropped, not
    // set to 0, since there's only one column to span.
    expect(totalRow?.querySelectorAll("td")).toHaveLength(1);
    expect(totalRow?.querySelector("td")?.hasAttribute("colspan")).toBe(false);
    screen.getByText("Total");
    screen.getByText("300");
  });

  test("compactHeader renders the header cells in 12px semibold", () => {
    render(yearTable({ compactHeader: true }));
    const classes = classesOf(screen.getByRole("columnheader", { name: "Jahr" }));
    expect(classes).toContain("text-xs");
    expect(classes).toContain("font-semibold");
  });

  test("the default header keeps its look", () => {
    render(yearTable());
    expect(classesOf(screen.getByRole("columnheader", { name: "Jahr" }))).not.toContain("text-xs");
  });
});

describe("ComparisonTable", () => {
  test("transposed matrix with a best highlight for each metric", () => {
    render(offerTable());
    screen.getByText("Kennzahl");
    screen.getByText("A");
    // B (850) is cheaper and highlighted.
    expect(screen.getByText("850 €").className).toContain("text-primary");
    expect(screen.getByText("900 €").className).not.toContain("text-primary");
  });
});

describe("ResultPanel", () => {
  test("empty shows the placeholder", () => {
    render(<ResultPanel title="Ergebnis" empty emptyText="Werte eingeben" />);
    screen.getByText("Werte eingeben");
  });

  test("filled shows metrics, children and the footer slot", () => {
    render(
      <ResultPanel
        title="Ergebnis"
        rows={[{ label: "Rate", value: "890 €" }]}
        footer={<button type="button">Los</button>}
      >
        <span>extra</span>
      </ResultPanel>,
    );
    screen.getByText("Rate");
    screen.getByText("extra");
    screen.getByRole("button", { name: "Los" });
  });
});

describe("SideBySideTable", () => {
  function renderTable(): void {
    render(
      <SideBySideTable
        caption="Angaben im Vergleich"
        rowHeaderLabel="Angabe"
        columns={[
          { id: "doc", label: "Aus dem Dokument" },
          { id: "stock", label: "Im Bestand" },
        ]}
        rows={[
          {
            id: "name",
            header: "Name",
            cells: [{ content: <span>Ilse Grundbesitz</span>, colSpan: 2 }],
          },
          {
            id: "iban",
            header: "IBAN",
            tone: "warn",
            cells: [{ content: "DE01" }, { content: "DE02" }],
          },
        ]}
        testId="compare"
      />,
    );
  }

  test("exposes a named table with column and row headers", () => {
    renderTable();
    screen.getByRole("table", { name: "Angaben im Vergleich" });
    const columnHeaders = screen.getAllByRole("columnheader").map((th) => th.textContent);
    expect(columnHeaders).toEqual(["Angabe", "Aus dem Dokument", "Im Bestand"]);
    const rowHeaders = screen.getAllByRole("rowheader");
    expect(rowHeaders.map((th) => th.textContent)).toEqual(["Name", "IBAN"]);
    expect(rowHeaders.every((th) => th.getAttribute("scope") === "row")).toBe(true);
  });

  test("renders node cells, honours colSpan and highlights a warn row", () => {
    renderTable();
    const spanning = screen.getByText("Ilse Grundbesitz").closest("td");
    expect(spanning?.getAttribute("colspan")).toBe("2");
    const warnRow = screen.getByRole("rowheader", { name: "IBAN" }).closest("tr");
    expect(warnRow?.className).toContain("bg-status-warn-surface");
    expect(screen.getByRole("rowheader", { name: "Name" }).closest("tr")?.className).not.toContain(
      "bg-status-warn-surface",
    );
  });

  test.each([
    ["muted by default", {}, true],
    ["not muted with the foreground tone", { rowHeaderTone: "foreground" as const }, false],
  ])("row headers are %s", (_case, tone, muted) => {
    render(
      <SideBySideTable
        caption="Compare"
        rowHeaderLabel="Item"
        columns={[{ id: "x", label: "X" }]}
        rows={[{ id: "r", header: "Row", cells: [{ content: "v" }] }]}
        {...tone}
      />,
    );
    expect(classesOf(screen.getByText("Row")).includes("text-muted-foreground")).toBe(muted);
  });
});

describe("DetailList", () => {
  const plan = [{ label: "Plan", value: "Team" }];

  test("renders label/value pairs as dl, the value emphasized", () => {
    render(<DetailList rows={plan} />);
    expect(screen.getByText("Plan").tagName).toBe("DT");
    expect(screen.getByText("Team").tagName).toBe("DD");
    expect(classesOf(screen.getByText("Team"))).toContain("font-medium");
  });

  test("sizes the label column from the container, not the viewport", () => {
    render(<DetailList rows={plan} testId="dl" />);
    expect(classesOf("dl")).toContain("@container");
    const row = screen.getByText("Plan").parentElement;
    const rowClasses = row?.className.split(" ") ?? [];
    expect(rowClasses).toContain("@md:grid-cols-[200px_1fr]");
    expect(rowClasses).toContain("@md:gap-4");
    expect(rowClasses).not.toContain("sm:grid-cols-[200px_1fr]");
    expect(rowClasses).not.toContain("sm:gap-4");
  });

  test("emphasize highlights the label", () => {
    render(<DetailList rows={[...plan, { label: "Effektiv", value: "3,1 %", emphasize: true }]} />);
    expect(screen.getByText("Effektiv").className).toContain("font-semibold");
    expect(screen.getByText("Plan").className).not.toContain("font-semibold");
  });

  test("normal value weight drops font-medium", () => {
    render(<DetailList rows={plan} valueWeight="normal" layout="sidebar" />);
    expect(classesOf(screen.getByText("Team"))).not.toContain("font-medium");
    expect(classesOf(screen.getByText("Team"))).not.toContain("text-right");
  });

  test("the sidebar layout keeps the value left-aligned", () => {
    render(<DetailList rows={plan} layout="sidebar" />);
    expect(classesOf(screen.getByText("Team"))).not.toContain("text-right");
  });
});
