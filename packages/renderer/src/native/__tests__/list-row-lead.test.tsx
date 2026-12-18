import { afterEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { ListColumnViewModel, ListRowViewModel } from "../../headless/index.ts";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");

afterEach(cleanup);

const columns: readonly ListColumnViewModel[] = [
  { field: "tenant", label: "Tenant", type: "text", sortable: false, highlighted: true },
  {
    field: "todo",
    label: "To do",
    type: "text",
    sortable: false,
    hint: { emptyLabel: "", reasonLabel: "" },
  },
  { field: "unit", label: "Unit", type: "text", sortable: false },
];

const rows: readonly ListRowViewModel[] = [
  {
    id: "l1",
    values: { tenant: "Anna Schneider", todo: "Ends in 24 days, no handover date", unit: "WE-03" },
  },
  { id: "l2", values: { tenant: "Erika Muster", todo: "   ", unit: "WE-02" } },
  { id: "l3", values: { tenant: "Lisa Hoffmann", unit: "WE-01" } },
];

function PassThroughMenu({ children }: { readonly children: ReactNode }): ReactNode {
  return <div>{children}</div>;
}

function bodyText(): string {
  return document.body.textContent ?? "";
}

function textOf(testId: string): string {
  return screen.getByTestId(testId).textContent ?? "";
}

describe("a native row with a lead column", () => {
  test("shows the sentence in full between the title and the meta line", () => {
    render(<NativeDataTable columns={columns} rows={rows.slice(0, 1)} />);
    const lead = screen.getByTestId("row-lead");
    expect(lead.textContent).toBe("Ends in 24 days, no handover date");
    const rowText = bodyText();
    expect(rowText.indexOf("Anna Schneider")).toBeLessThan(rowText.indexOf("Ends in 24 days"));
    expect(rowText.indexOf("Ends in 24 days")).toBeLessThan(rowText.indexOf("WE-03"));
  });

  test("a blank lead draws nothing and the row stays as it was", () => {
    render(<NativeDataTable columns={columns} rows={rows.slice(1)} />);
    expect(screen.queryByTestId("row-lead")).toBeNull();
    expect(bodyText()).toContain("Erika Muster");
    expect(bodyText()).toContain("WE-02");
    expect(bodyText()).toContain("WE-01");
  });

  test("uses the short sentence of the phone card when the hint has one", () => {
    const withShort: readonly ListColumnViewModel[] = columns.map((col) =>
      col.field === "todo"
        ? { ...col, hint: { emptyLabel: "", reasonLabel: "", narrowField: "todoShort" } }
        : col,
    );
    render(
      <NativeDataTable
        columns={withShort}
        rows={[{ id: "l1", values: { ...rows[0]?.values, todoShort: "Ends soon" } }]}
      />,
    );
    expect(textOf("row-lead")).toBe("Ends soon");
  });

  test("a lead column edited in place is not also written as the sentence under the title", () => {
    render(
      <SystemControlsContext value={{ Menu: PassThroughMenu }}>
        <NativeDataTable
          columns={columns}
          rows={rows.slice(0, 1)}
          cellEditor={(_row, field) =>
            field === "todo"
              ? {
                  options: [{ value: "a", label: "Choice A" }],
                  value: "a",
                  required: true,
                  placeholder: "Pick",
                  ariaLabel: "Change to do",
                  onChange: () => {},
                }
              : undefined
          }
        />
      </SystemControlsContext>,
    );
    screen.getByLabelText("Change to do");
    expect(screen.queryByTestId("row-lead")).toBeNull();
    expect(bodyText()).not.toContain("Ends in 24 days");
  });
});
