import { describe, expect, test } from "bun:test";
import type { DataTableFacet } from "../../primitives.tsx";
import { FacetFilter } from "../primitives/facet-filter.tsx";
import { render, screen } from "./test-utils.tsx";

const trashFacet: DataTableFacet = {
  field: "__trash",
  label: "Trash",
  options: [],
  chips: [{ id: "trash", label: "Trash", values: ["trash"] }],
};

describe("chip facet pressed state", () => {
  test("an active chip is aria-pressed and carries a tint the idle chip lacks", () => {
    const { rerender } = render(
      <FacetFilter facet={trashFacet} selected={[]} onChange={() => {}} />,
    );
    const idle = screen.getByTestId("facet-__trash-trash");
    expect(idle.getAttribute("aria-pressed")).toBe("false");
    expect(idle.className).not.toContain("bg-primary/10");

    rerender(<FacetFilter facet={trashFacet} selected={["trash"]} onChange={() => {}} />);
    const active = screen.getByTestId("facet-__trash-trash");
    expect(active.getAttribute("aria-pressed")).toBe("true");
    expect(active.className).toContain("bg-primary/10");
    expect(active.className).toContain("border-primary");
  });
});
