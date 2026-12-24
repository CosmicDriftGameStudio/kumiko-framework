// Class contracts for layout fixes that only a DOM test can pin: the visual bug (clipped card,
// padding inside a bordered child) has no other observable behaviour in happy-dom.

import { describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import { defaultPrimitives } from "../primitives/index.tsx";
import { byId, col, mountTable, PHONE, rowsOf, type TableProps } from "./_table-stage.tsx";
import { render, restoreViewportWidthAfterEach, screen } from "./test-utils.tsx";

const { Form, GridCell, Grid } = defaultPrimitives;

restoreViewportWidthAfterEach();

const menuAction = { id: "edit", label: "Edit", onTrigger: () => {} };

test.each<[string, TableProps["rowActions"], string, string]>([
  ["no row actions: pr-4, the content does not touch the edge", undefined, "pr-4", "pr-2"],
  ["a menu action: pr-2, its button supplies the rest", [menuAction], "pr-2", "pr-4"],
])("DataTable cards with %s", (_name, rowActions, padding, otherPadding) => {
  mountTable({ rowActions }, PHONE);
  expect(byId("row-r1").className).toContain(padding);
  expect(byId("row-r1").className).not.toContain(otherPadding);
});

test("DataTable: numbers are right-aligned and tabular, dates only tabular, text neither", () => {
  mountTable({
    columns: [col("amount", { type: "number" }), col("due", { type: "date" }), col("name")],
    rows: rowsOf({ amount: 1200, due: "2026-01-15", name: "Anna" }),
  });
  const alignment = (field: string) =>
    ["text-right", "tabular-nums"].filter((name) =>
      byId(`cell-r1-${field}`).closest("td")?.className.includes(name),
    );
  expect(alignment("amount")).toEqual(["text-right", "tabular-nums"]);
  expect(alignment("due")).toEqual(["tabular-nums"]);
  expect(alignment("name")).toEqual([]);
});

/** The element that directly holds the `child` marker inside this layout. */
function parentOfChild(view: ReactElement): HTMLElement {
  render(view);
  const parent = screen.getByTestId("child").parentElement;
  if (parent === null) throw new Error("the marker has no parent");
  return parent;
}
const child = <span data-testid="child" />;

describe("Form body", () => {
  test("a non-section child gets margins instead of padding", () => {
    const { className } = parentOfChild(<Form onSubmit={() => {}}>{child}</Form>);
    expect(className).toContain("[&>:not(section)]:mx-6");
    expect(className).toContain("[&>:not(section)]:my-3");
    expect(className).not.toContain("[&>:not(section)]:px-6");
  });

  test("the sidebar takes the form width while stacked and only pins to the top beside it", () => {
    const beside = parentOfChild(
      <Form onSubmit={() => {}} screenForm fillHeight sidebar={child}>
        <div />
      </Form>,
    ).closest("aside");
    expect(beside?.classList.contains("xl:self-start")).toBe(true);
    expect(beside?.classList.contains("xl:sticky")).toBe(true);
    expect(beside?.classList.contains("self-start")).toBe(false);
  });
});

describe("GridCell", () => {
  // Timestamps are full width on phones; toggles align to the top line, the switch to the input line.
  test.each([
    ["timestamp", ["w-full", "sm:w-[328px]"]],
    ["toggle", ["self-start", "min-w-40", "[&_[data-slot=switch]]:my-[0.55rem]"]],
  ] as const)("width %s", (width, classes) => {
    const cell = parentOfChild(
      <Grid columns={2} flow>
        <GridCell width={width}>{child}</GridCell>
      </Grid>,
    );
    expect([...cell.classList]).toEqual(expect.arrayContaining([...classes]));
  });

  test("a span counts columns only from sm; below it no implicit column appears", () => {
    const cell = parentOfChild(
      <Grid columns={2}>
        <GridCell span={2}>{child}</GridCell>
      </Grid>,
    );
    expect(cell.className).toContain("sm:[grid-column:span_var(--grid-span)]");
    expect(cell.className).toContain("max-sm:[grid-column:1/-1]");
    expect(cell.className).toContain("min-w-0");
    expect(cell.style.getPropertyValue("--grid-span")).toBe("2");
    expect(cell.style.gridColumn).toBe("");
  });
});
