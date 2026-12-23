// List cells with `display: "badge" | "button"` (projectionList tables) and the row tint under the
// sticky actions column.

import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import { DataTableCell, LINK_BUTTON_CLASS } from "../primitives/data-table-cell.tsx";
import { cardToneClass, rowToneClass } from "../primitives/row-tone-classes.ts";
import { DataTable } from "./_primitives-helpers.tsx";
import { render, screen } from "./test-utils.tsx";

type CellProps = ComponentProps<typeof DataTableCell>;

function renderCell(props: Pick<CellProps, "value"> & Partial<CellProps>) {
  return render(<DataTableCell row={{}} field="state" type="string" {...props} />);
}

describe("DataTableCell display", () => {
  test("badge draws the value as a pill toned by the row's tone field", () => {
    renderCell({
      value: "Failed",
      row: { state: "Failed", stateTone: "negative" },
      display: "badge",
      badgeToneField: "stateTone",
    });
    expect(screen.getByText("Failed").className).toContain("bg-status-bad-surface");
  });

  test("badge draws an empty value as the configured placeholder, not as an empty pill", () => {
    renderCell({ value: null, display: "badge", emptyPlaceholder: EMPTY_VALUE_PLACEHOLDER });
    expect(screen.getByText(EMPTY_VALUE_PLACEHOLDER).className).not.toContain("bg-status-");
  });

  test.each<["badge" | "button"]>([["badge"], ["button"]])(
    "%s with a column renderer and an empty value draws the placeholder, no pill",
    (display) => {
      renderCell({
        value: "",
        renderer: () => null,
        display,
        emptyPlaceholder: EMPTY_VALUE_PLACEHOLDER,
        link: { href: "/x", onPress: () => {} },
      });
      expect(screen.getByText(EMPTY_VALUE_PLACEHOLDER).className).not.toContain("bg-status-");
      expect(screen.queryByRole("link")).toBeNull();
    },
  );

  test("badge of a select field shows the option label, not the raw value", () => {
    renderCell({
      value: "open",
      type: "select",
      optionLabels: { open: "Open now" },
      display: "badge",
    });
    screen.getByText("Open now");
    expect(screen.queryByText("open")).toBeNull();
  });

  test("badge of a column with a lookup renderer or FormatSpec shows the rendered text", () => {
    const { unmount } = renderCell({
      value: "uuid-1",
      field: "owner",
      renderer: (value: unknown) => (value === "uuid-1" ? "Ada Lovelace" : "?"),
      display: "badge",
    });
    screen.getByText("Ada Lovelace");
    expect(screen.queryByText("uuid-1")).toBeNull();
    unmount();
    renderCell({
      value: "2026-03-04",
      field: "due",
      renderer: { format: "date", locale: "en-US", dateStyle: "long" },
      display: "badge",
    });
    screen.getByText("March 4, 2026");
  });

  test("button draws a linked value as an outline button, not as a text link", () => {
    renderCell({
      value: "Open order",
      field: "action",
      display: "button",
      link: { href: "/order-detail/o1", onPress: () => {} },
    });
    const link = screen.getByRole("link", { name: "Open order" });
    for (const token of LINK_BUTTON_CLASS.split(" ")) expect(link.className).toContain(token);
    expect(link.className).not.toContain("hover:underline");
  });

  test("button without a link stays plain text", () => {
    renderCell({ value: "Open order", field: "action", display: "button" });
    expect(screen.queryByRole("link")).toBeNull();
    screen.getByText("Open order");
  });
});

function renderTonedTable(props: { readonly rowFill?: () => boolean } = {}) {
  return render(
    <DataTable
      columns={[{ field: "name", label: "Name", type: "string", sortable: false }]}
      rows={[{ id: "r1", values: { name: "Ada" } }]}
      testId="t"
      rowTone={() => "bad"}
      rowActions={[{ id: "archive", label: "Archive", onTrigger: () => {} }]}
      {...props}
    />,
  );
}

describe("DataTable row tone", () => {
  test("a toned row draws a left stripe on its first cell and no background tint", () => {
    const { container } = renderTonedTable();
    const row = container.querySelector('tr[data-tone="bad"]');
    expect(row?.className).toContain("inset_4px_0_0_var(--row-stripe)");
    expect(row?.className).toContain("[--row-stripe:var(--color-status-bad)]");
    expect(row?.className).not.toContain("bg-status-bad");
  });

  test("the sticky actions cell stays an opaque surface under a toned row", () => {
    renderTonedTable();
    const cell = screen.getByTestId("cell-r1-actions");
    expect(cell.className).toContain("md:bg-[var(--table-surface,var(--color-background))]");
    // Only the hover state is mixed, so the resting cell stays opaque and the hover shows in it too.
    expect(cell.className).not.toMatch(/(^|\s)md:bg-\[color-mix/);
    expect(cell.className).toContain("md:group-hover/data-row:bg-[color-mix");
  });

  test("a filled row is tinted 4 % into the card colour and draws no stripe", () => {
    const { container } = renderTonedTable({ rowFill: () => true });
    const row = container.querySelector('tr[data-tone="bad"]');
    expect(row?.className).not.toContain("--row-stripe");
    expect(row?.className).toContain("var(--color-status-bad)_4%,var(--color-card)");
    expect(row?.className).toContain("[&_select]:border-status-bad");
  });

  test("a neutral tone draws no table stripe, a neutral card a grey one", () => {
    expect(rowToneClass("neutral")).toBe("");
    expect(cardToneClass("neutral")).toContain("before:bg-border-strong");
    expect(rowToneClass(undefined)).toBe("");
  });

  test("cards use a real left border in the tone color", () => {
    expect(cardToneClass("warn")).toContain("before:w-[3px]");
    expect(cardToneClass("warn")).toContain("before:bg-status-warn");
  });
});
