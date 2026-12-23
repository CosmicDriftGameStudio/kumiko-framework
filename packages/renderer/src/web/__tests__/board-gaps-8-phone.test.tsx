import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import type { DataTableFacet } from "../../primitives.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { DefaultMetric } from "../primitives/metric.tsx";
import { DefaultRecordSteps } from "../primitives/record-steps.tsx";
import {
  fireEvent,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  within,
} from "./test-utils.tsx";

const { DataTable } = defaultPrimitives;

const statusFacet: DataTableFacet = {
  field: "__namedFilter",
  label: "To do",
  options: [],
  display: "select",
  chips: [{ id: "all", label: "All", values: [] }],
  narrowPlacement: "behind-filter",
};
const otherFacet: DataTableFacet = { field: "kind", label: "Kind", options: [] };

function renderTable(
  facets: readonly DataTableFacet[],
  props: Partial<ComponentProps<typeof DataTable>> = {},
): void {
  render(
    <DataTable
      columns={[{ field: "name", label: "Name", type: "string", sortable: false }]}
      rows={[{ id: "r1", values: { name: "A" } }]}
      scrollBody
      filterFacets={facets}
      filterValues={{}}
      onFilterChange={() => {}}
      toolbarStart={<input aria-label="search" />}
      testId="t"
      {...props}
    />,
  );
}

const PILLS = { narrowFacets: "pills" } as const;
const toggle = () => screen.getByTestId("t-filter-toggle");

describe("narrowPlacement behind-filter", () => {
  restoreViewportWidthAfterEach();

  test("on a phone the facet waits behind the filter icon, other facets stay inline", () => {
    setViewportWidth(500);
    renderTable([statusFacet, otherFacet], PILLS);
    expect(screen.queryByTestId("facet-__namedFilter")).toBeNull();
    screen.getByTestId("facet-kind");
    fireEvent.click(toggle());
    screen.getByRole("button", { name: /To do/ });
  });

  test("an active facet behind the toggle marks the closed toggle, an idle one does not", () => {
    setViewportWidth(500);
    renderTable([statusFacet], { ...PILLS, filterValues: { __namedFilter: ["todo"] } });
    expect(toggle().getAttribute("data-active")).toBe("true");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().className).toContain("border-primary");
  });

  test("an idle facet behind the toggle leaves the toggle plain", () => {
    setViewportWidth(500);
    renderTable([statusFacet], PILLS);
    expect(toggle().getAttribute("data-active")).toBe("false");
    expect(toggle().className).not.toContain("border-primary");
  });

  test("a chips facet beside it stays inline in the flex-wrap wrapper, with one toggle only", () => {
    setViewportWidth(500);
    const chips = [{ id: "x", label: "X", values: [] }];
    renderTable([statusFacet, { ...otherFacet, chips }], PILLS);
    expect(screen.getAllByTestId("t-filter-toggle")).toHaveLength(1);
    expect(screen.getByTestId("facet-kind").closest(".flex-wrap")).not.toBeNull();
    expect(screen.queryByTestId("facet-__namedFilter")).toBeNull();
  });

  test("a date range beside it joins the facet behind the one toggle", () => {
    setViewportWidth(500);
    renderTable([statusFacet], {
      dateRangeFacets: [{ field: "createdAt", label: "When", from: "", to: "" }],
      onDateRangeChange: () => {},
    });
    expect(screen.queryByTestId("facet-daterange-createdAt")).toBeNull();
    fireEvent.click(toggle());
    expect(screen.getAllByTestId("t-filter-toggle")).toHaveLength(1);
    screen.getByTestId("facet-daterange-createdAt");
    screen.getByRole("button", { name: /To do/ });
  });

  test("from sm the facet stands in the toolbar and there is no filter icon", () => {
    setViewportWidth(1280);
    renderTable([statusFacet, otherFacet], PILLS);
    screen.getByTestId("facet-__namedFilter");
    expect(screen.queryByTestId("t-filter-toggle")).toBeNull();
  });
});

describe("metric narrowSub", () => {
  restoreViewportWidthAfterEach();

  test.each<[string, number, string]>([
    ["below sm the narrow sub line replaces the regular one", 500, "of 2,850"],
    ["from sm the regular sub line stays", 1280, "0 of 2,850.00"],
  ])("%s", (_name, width, expected) => {
    setViewportWidth(width);
    render(
      <DefaultMetric label="Rent" value="1" sub="0 of 2,850.00" narrowSub="of 2,850" testId="m" />,
    );
    expect(screen.getByTestId("m-sub").textContent).toBe(expected);
  });
});

describe("steps panel board look", () => {
  restoreViewportWidthAfterEach();

  const prepare = <button type="button">Prepare</button>;

  function renderSteps(items: ComponentProps<typeof DefaultRecordSteps>["items"]) {
    render(
      <DefaultRecordSteps
        title="Steps"
        emptyLabel="none"
        reasonLabel="Why"
        items={items}
        testId="s"
      />,
    );
  }
  const reasonToggleOf = (id: string) =>
    screen.getByTestId(`record-step-${id}`).querySelector("[aria-expanded]");

  test("further step actions are grey 12.5px, the info toggle exists only with a reason", () => {
    setViewportWidth(1280);
    renderSteps([
      { id: "a", title: "With reason", reason: "Because", moreActions: prepare },
      { id: "b", title: "Without reason" },
    ]);
    expect(screen.getByText("Prepare").parentElement?.className).toContain("text-[12.5px]");
    expect(reasonToggleOf("a")).not.toBeNull();
    expect(reasonToggleOf("b")).toBeNull();
  });

  test("below sm further step actions stay reachable in their own row under the detail", () => {
    setViewportWidth(500);
    renderSteps([{ id: "a", title: "Step", moreActions: prepare }]);
    const more = screen.getByTestId("record-step-a-more-actions");
    within(more).getByText("Prepare");
    expect(more.className).not.toContain("hidden");
  });
});

describe("named-filter chips on a phone", () => {
  restoreViewportWidthAfterEach();

  test("the chips with their counts wait in the filter panel, not lost", () => {
    setViewportWidth(500);
    const chips = [
      { id: "all", label: "All", values: [], count: 6 },
      { id: "open", label: "Open", values: ["open"], count: 3 },
    ];
    renderTable([
      { field: "__namedFilter", label: "Status", options: [], showCounts: true, chips },
    ]);
    fireEvent.click(toggle());
    screen.getByRole("button", { name: /Open\s*3/ });
    screen.getByRole("button", { name: /All\s*6/ });
  });
});
