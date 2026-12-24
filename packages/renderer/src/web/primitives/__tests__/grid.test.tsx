import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { defaultPrimitives } from "../index.tsx";

const { Grid, GridCell } = defaultPrimitives;

function mountGrid(props: Omit<ComponentProps<typeof Grid>, "children">, children: ReactNode) {
  render(
    <Grid {...props} testId="grid">
      {children}
    </Grid>,
  );
  return screen.getByTestId("grid");
}

const cells = (...labels: string[]) => labels.map((label) => <div key={label}>{label}</div>);
const FIVE = cells("a", "b", "c", "d", "e");
const WITH_OMITTED = [cells("a"), false, null, cells("c"), false, cells("e")];

describe("maxRows", () => {
  test.each<[string, number | undefined, ReactNode]>([
    ["fewer options than maxRows can hold", 3, cells("a", "b")],
    ["omitted children, which do not count as rows", 2, WITH_OMITTED],
    ["no maxRows, however many options", undefined, FIVE],
  ])("%s: no scroll container", (_name, maxRows, children) => {
    const grid = mountGrid({ columns: 2, maxRows }, children);
    expect(grid.style.overflowY).toBe("");
    expect(grid.style.maxHeight).toBe("");
  });

  // The height derives from theme vars, never from a pixel constant, so a theme that redefines
  // them scales rows and clipping together.
  test("more options than maxRows can hold: scrolls, height from theme vars", () => {
    const grid = mountGrid({ columns: 2, maxRows: 2 }, FIVE);
    expect(grid.style.overflowY).toBe("auto");
    expect(grid.style.maxHeight).toContain("var(--kumiko-grid-row-h");
    expect(grid.style.maxHeight).toContain("2 *");
    expect(grid.style.maxHeight).toContain("var(--kumiko-grid-gap");
    expect(grid.className).toContain("var(--kumiko-grid-gap");
    // A minimum, not a fixed height: a wrapped label grows its row instead of being clipped.
    const gridAutoRows = grid.style.getPropertyValue("grid-auto-rows");
    expect(gridAutoRows).toContain("var(--kumiko-grid-row-h");
    expect(gridAutoRows).toContain("minmax(");
    expect(gridAutoRows).toContain("auto");
  });
});

describe("ariaLabelledBy", () => {
  test("turns the grid into a labelled group", () => {
    const grid = mountGrid({ columns: 2, ariaLabelledBy: "field-label" }, cells("a"));
    expect(grid.getAttribute("role")).toBe("group");
    expect(grid.getAttribute("aria-labelledby")).toBe("field-label");
  });

  test("without it the grid carries no group semantics", () => {
    expect(mountGrid({ columns: 2 }, cells("a")).getAttribute("role")).toBeNull();
  });
});

describe("legend", () => {
  const legend = [<span key="term">Kündigung eingereicht</span>, <span key="text">Sentence</span>];

  test("ruled: terms wrap inside the fixed column instead of overflowing into the sentence", () => {
    const grid = mountGrid({ columns: 2, legend: true, ruled: true }, legend);
    expect(grid.className).not.toContain("whitespace-nowrap");
    expect(grid.children[0]?.className).toContain("min-w-0");
    expect(grid.children[0]?.className).toContain("break-words");
  });

  test("unruled: terms stay on one line", () => {
    const grid = mountGrid({ columns: 2, legend: true }, legend);
    expect(grid.className).toContain("[&>:nth-child(odd)]:whitespace-nowrap");
  });
});

describe("flow", () => {
  const selectAndText = [
    <GridCell key="select" width="select">
      a
    </GridCell>,
    <GridCell key="text" width="text">
      b
    </GridCell>,
  ];

  test.each([1, 2])("wraps its fields in a flex row with %d declared columns", (columns) => {
    const grid = mountGrid({ columns, flow: true }, selectAndText);
    expect(grid.className).toContain("flex-wrap");
    expect(grid.className).not.toContain("grid-cols");
    expect(grid.style.getPropertyValue("--grid-cols")).toBe("");
  });

  test("a select cell has the width of a text cell, independent of its content", () => {
    const [select, text] = mountGrid({ columns: 1, flow: true }, selectAndText).children;
    expect(select?.className).toContain("sm:w-60");
    expect(select?.className).not.toContain("sm:w-auto");
    expect(text?.className).toContain("sm:w-60");
  });
});
