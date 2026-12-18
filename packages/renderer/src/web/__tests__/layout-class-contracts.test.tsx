// Class contracts for layout fixes that only a DOM test can pin: the visual
// bug (clipped card, padding inside a bordered child, cramped sheet) has no
// other observable behaviour in happy-dom.

import { describe, expect, test } from "bun:test";
import { defaultPrimitives } from "../primitives/index.tsx";
import { Sidebar, SidebarContent, SidebarProvider, SidebarTrigger } from "../ui/sidebar.tsx";
import { atViewportWidth, fireEvent, render, screen, within } from "./test-utils.tsx";

const { DataTable, Form, GridCell, Grid } = defaultPrimitives;

describe("DataTable cards: right padding follows the row menu", () => {
  const columns = [{ field: "name", label: "Name", type: "string", sortable: false }] as const;
  const rows = [{ id: "r1", values: { name: "Anna" } }];

  test("no row actions: pr-4, so the content does not touch the edge", () => {
    atViewportWidth(500, () => {
      render(<DataTable columns={columns} rows={rows} testId="t" />);
      const card = screen.getByTestId("row-r1");
      expect(card.className).toContain("pr-4");
      expect(card.className).not.toContain("pr-2");
    });
  });

  test("with a menu action: pr-2, the menu button supplies the remaining space", () => {
    atViewportWidth(500, () => {
      render(
        <DataTable
          columns={columns}
          rows={rows}
          rowActions={[{ id: "edit", label: "Edit", onTrigger: () => {} }]}
          testId="t"
        />,
      );
      const card = screen.getByTestId("row-r1");
      expect(card.className).toContain("pr-2");
      expect(card.className).not.toContain("pr-4");
    });
  });
});

describe("DataTable cells: numbers right-aligned, digit columns tabular", () => {
  const columns = [
    { field: "amount", label: "Amount", type: "number", sortable: false },
    { field: "due", label: "Due", type: "date", sortable: false },
    { field: "name", label: "Name", type: "string", sortable: false },
  ] as const;
  const rows = [{ id: "r1", values: { amount: 1200, due: "2026-01-15", name: "Anna" } }];

  test("numeric cell is right-aligned and tabular", () => {
    atViewportWidth(1024, () => {
      render(<DataTable columns={columns} rows={rows} testId="t" />);
      const cell = screen.getByTestId("cell-r1-amount").closest("td");
      expect(cell?.className).toContain("text-right");
      expect(cell?.className).toContain("tabular-nums");
    });
  });

  test("date cell is tabular but keeps its left alignment; text cells are neither", () => {
    atViewportWidth(1024, () => {
      render(<DataTable columns={columns} rows={rows} testId="t" />);
      const dateCell = screen.getByTestId("cell-r1-due").closest("td");
      expect(dateCell?.className).toContain("tabular-nums");
      expect(dateCell?.className).not.toContain("text-right");
      const textCell = screen.getByTestId("cell-r1-name").closest("td");
      expect(textCell?.className).not.toContain("tabular-nums");
    });
  });
});

describe("Form body", () => {
  test("a non-section child gets margins instead of padding", () => {
    render(
      <Form onSubmit={() => {}} testId="f">
        <div data-testid="child">custom</div>
      </Form>,
    );
    const className = screen.getByTestId("child").parentElement?.className ?? "";
    expect(className).toContain("[&>:not(section)]:mx-6");
    expect(className).toContain("[&>:not(section)]:my-3");
    expect(className).not.toContain("[&>:not(section)]:px-6");
  });

  test("the sidebar stretches to the form width while stacked and only pins to the top beside it", () => {
    render(
      <Form
        onSubmit={() => {}}
        screenForm
        fillHeight
        sidebar={<span data-testid="side" />}
        testId="f"
      >
        <div />
      </Form>,
    );
    const classes = (screen.getByTestId("side").closest("aside")?.className ?? "").split(" ");
    expect(classes).toContain("xl:self-start");
    expect(classes).toContain("xl:sticky");
    expect(classes).not.toContain("self-start");
  });
});

describe("GridCell width", () => {
  test("timestamp cells are full width on mobile and a fixed width from sm", () => {
    render(
      <Grid columns={2} flow>
        <GridCell width="timestamp">
          <span data-testid="ts" />
        </GridCell>
      </Grid>,
    );
    const className = screen.getByTestId("ts").parentElement?.className ?? "";
    expect(className).toContain("w-full");
    expect(className).toContain("sm:w-[328px]");
  });
});

describe("GridCell span", () => {
  test("a span counts columns only from sm; below it the cell takes the explicit row, so no implicit column appears", () => {
    render(
      <Grid columns={2}>
        <GridCell span={2}>
          <span data-testid="wide" />
        </GridCell>
      </Grid>,
    );
    const cell = screen.getByTestId("wide").parentElement;
    expect(cell?.className).toContain("sm:[grid-column:span_var(--grid-span)]");
    expect(cell?.className).toContain("max-sm:[grid-column:1/-1]");
    expect(cell?.className).toContain("min-w-0");
    expect(cell?.style.getPropertyValue("--grid-span")).toBe("2");
    expect(cell?.style.gridColumn).toBe("");
  });
});

describe("GridCell toggle width", () => {
  test("toggle cells align to the top line and centre the switch on the input line", () => {
    render(
      <Grid columns={2} flow>
        <GridCell width="toggle">
          <span data-testid="tg" />
        </GridCell>
      </Grid>,
    );
    const className = screen.getByTestId("tg").parentElement?.className ?? "";
    expect(className).toContain("self-start");
    expect(className).toContain("min-w-40");
    expect(className).toContain("[&_[data-slot=switch]]:my-[0.55rem]");
  });
});

describe("SidebarContent", () => {
  test("keeps bottom padding and carries no static mask class", () => {
    render(<SidebarContent data-testid="nav">x</SidebarContent>);
    const className = screen.getByTestId("nav").className;
    expect(className).toContain("pb-4");
    expect(className).not.toContain("mask-image");
  });
});

describe("mobile sidebar sheet", () => {
  test("the sheet content has inner padding", () => {
    atViewportWidth(500, () => {
      render(
        <SidebarProvider>
          <SidebarTrigger data-testid="open" />
          <Sidebar>
            <span data-testid="nav-content">nav</span>
          </Sidebar>
        </SidebarProvider>,
      );
      fireEvent.click(screen.getByTestId("open"));
      const sheet = document.querySelector("[data-mobile='true']") as HTMLElement | null;
      expect(sheet).not.toBeNull();
      const inner = within(sheet as HTMLElement)
        .getByTestId("nav-content")
        .closest("div");
      expect(inner?.className).toContain("px-2");
      expect(inner?.className).toContain("py-3");
    });
  });
});
