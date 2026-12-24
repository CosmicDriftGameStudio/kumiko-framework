import { describe, expect, mock, test } from "bun:test";
import { useState } from "react";
import type { FieldIssue } from "../../../headless/index.ts";
import type { EmbeddedListColumn, EmbeddedListInputProps } from "../../../index.ts";
import { fireEvent, render, screen, within } from "../../__tests__/test-utils.tsx";
import { EmbeddedListInput } from "../embedded-list-input.tsx";
import {
  column,
  control,
  desktop,
  listProps,
  mountList,
  ONE_ROW,
  pressKey,
} from "./_embedded-list-stage.tsx";

const TWO_ROWS = [...ONE_ROW, { description: "B", quantity: 2, amount: 200 }];

test("one header cell per column and one row per data row, a derived cell is disabled", () => {
  mountList({ rows: TWO_ROWS });
  desktop().getByText("Description");
  desktop().getByText("Qty");
  desktop().getByText("Amount");
  const firstRow = within(desktop().getByTestId("lines-row-0"));
  firstRow.getByDisplayValue("A");
  firstRow.getByDisplayValue("1");
  within(desktop().getByTestId("lines-row-1")).getByDisplayValue("B");
  expect(control("0-amount")).toHaveProperty("disabled", true);
});

test("an empty list shows its label and a button that adds the first row", () => {
  const onAddRow = mock(() => {});
  mountList({ rows: [], onAddRow });
  screen.getByText("No lines yet");
  const cta = screen.getByTestId("lines-empty-add");
  within(cta).getByText("Add first line");
  fireEvent.click(cta);
  expect(onAddRow).toHaveBeenCalledTimes(1);
});

describe("changing rows", () => {
  test("duplicate, move and remove report the clicked row's index", () => {
    const rowCallbacks = { onDuplicateRow: mock(), onRemoveRow: mock(), onMoveRow: mock() };
    const rows = [...TWO_ROWS, { description: "C", quantity: 3, amount: 300 }];
    mountList({ rows, ...rowCallbacks });
    const clickAction = (action: string) =>
      fireEvent.click(desktop().getByTestId(`lines-row-1-${action}`));

    clickAction("duplicate");
    expect(rowCallbacks.onDuplicateRow).toHaveBeenLastCalledWith(1);
    clickAction("move-up");
    expect(rowCallbacks.onMoveRow).toHaveBeenLastCalledWith(1, 0);
    clickAction("move-down");
    expect(rowCallbacks.onMoveRow).toHaveBeenLastCalledWith(1, 2);
    clickAction("remove");
    expect(rowCallbacks.onRemoveRow).toHaveBeenLastCalledWith(1);
  });

  test("editing a cell reports row index, field and value", () => {
    const onCellChange = mock();
    mountList({ onCellChange });
    fireEvent.change(control("0-description"), { target: { value: "Updated" } });
    expect(onCellChange).toHaveBeenCalledWith(0, "description", "Updated");
  });

  test.each<[string, Partial<EmbeddedListInputProps>, string, boolean]>([
    ["add is disabled at maxItems", { maxItems: 2 }, "lines-add", true],
    ["add stays enabled below maxItems", { maxItems: 5 }, "lines-add", false],
    ["remove is disabled at minItems", { minItems: 2 }, "lines-row-0-remove", true],
    ["remove stays enabled above minItems", { minItems: 1 }, "lines-row-0-remove", false],
  ])("%s", (_name, limit, testId, disabled) => {
    mountList({ rows: TWO_ROWS, ...limit });
    expect(desktop().getByTestId(testId)).toHaveProperty("disabled", disabled);
  });
});

describe("issues", () => {
  const issue = (path: string, i18nKey: string): FieldIssue => ({ path, code: "custom", i18nKey });
  const cellIssue = (message: string) => ({
    cellIssues: { "0.description": [issue("lines.0.description", message)] },
  });

  test.each<[string, Partial<EmbeddedListInputProps>, string, string]>([
    ["cell", cellIssue("Required"), "lines-cell-0-description-errors", "Required"],
    ["row", { rowIssues: { 0: [issue("lines.0", "Bad row")] } }, "lines-row-0-issues", "Bad row"],
    ["list", { listIssues: [issue("lines", "Too few")] }, "lines-list-issues", "Too few"],
  ])("a %s issue renders at its own level", (_level, issues, testId, message) => {
    mountList(issues);
    within(desktop().getByTestId(testId)).getByText(message);
  });

  test("a long cell message wraps instead of widening the column into horizontal scroll", () => {
    mountList(cellIssue("This is a deliberately long validation message that has to wrap"));
    const { className } = desktop().getByTestId("lines-cell-0-description-errors");
    expect(className).toContain("max-w-[16rem]");
    expect(className).toContain("whitespace-normal");
    expect(className).toContain("break-words");
  });
});

// The last column ("amount") is derived, so its control is disabled and unreachable via Tab/Enter
// in a real browser: the append-row handler belongs on "quantity", the last EDITABLE column.
describe.each(["Tab", "Enter"] as const)("%s in the last editable cell", (key) => {
  // preventDefault also matters for a wrapping form, which must not see Enter as submit.
  test("adds a row and prevents the default", () => {
    const onAddRow = mock(() => {});
    mountList({ onAddRow });
    // fireEvent returns false when the event's default was prevented.
    const notPrevented = pressKey(control("0-quantity"), key);
    expect(onAddRow).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  test("adds nothing once maxItems is reached", () => {
    const onAddRow = mock(() => {});
    mountList({ onAddRow, maxItems: 1 });
    pressKey(control("0-quantity"), key);
    expect(onAddRow).not.toHaveBeenCalled();
  });
});

describe("keys that must not add a row", () => {
  test("Tab on the derived trailing cell, which is not the last editable one", () => {
    const onAddRow = mock(() => {});
    mountList({ onAddRow });
    pressKey(control("0-amount"), "Tab");
    expect(onAddRow).not.toHaveBeenCalled();
  });

  test("Enter on a select trigger in the last cell", () => {
    const columns = [column("status", "Status", "select", { options: ["open"] })];
    const onAddRow = mock(() => {});
    mountList({ columns, rows: [{ status: "open" }], onAddRow });
    pressKey(control("0-status", "button"), "Enter");
    expect(onAddRow).not.toHaveBeenCalled();
  });
});

describe("paste", () => {
  function paste(text: string) {
    const onPasteCells = mock();
    mountList({ onPasteCells });
    const clipboardData = { getData: (format: string) => (format === "text" ? text : "") };
    fireEvent.paste(control("0-description"), { clipboardData });
    return onPasteCells;
  }

  test("tab-separated rows arrive as one parsed grid", () => {
    const grid = [
      ["Widget", "5"],
      ["Gadget", "9"],
    ];
    expect(paste("Widget\t5\nGadget\t9").mock.calls).toEqual([[0, 0, grid]]);
  });

  test("a single value is left to the input", () => {
    expect(paste("Solo")).not.toHaveBeenCalled();
  });
});

type GrowingListProps = {
  readonly columns: readonly EmbeddedListColumn[];
  readonly firstRow: Record<string, unknown>;
};

/** Really appends rows: the auto-focus targets a cell that exists only after the add. */
function GrowingList({ columns, firstRow }: GrowingListProps) {
  const [rows, setRows] = useState([firstRow]);
  const onAddRow = () => setRows((current) => [...current, {}]);
  return <EmbeddedListInput {...listProps({ columns, rows, onAddRow })} />;
}

describe("focus after Tab added a row", () => {
  const desc = column("desc", "Desc", "text");

  test.each<[string, EmbeddedListColumn, unknown]>([
    ["date", column("due", "Due", "date"), ""],
    ["timestamp", column("loggedAt", "Logged at", "timestamp"), ""],
    ["money", column("amount", "Amount", "money"), 0],
  ])("a %s first column focuses the inner input, not its wrapper", (_type, first, value) => {
    const firstRow = { [first.field]: value, desc: "x" };
    render(<GrowingList columns={[first, desc]} firstRow={firstRow} />);
    pressKey(control("0-desc"), "Tab");
    expect(desktop().getByTestId(`lines-cell-1-${first.field}`).tagName).not.toBe("INPUT");
    expect(document.activeElement).toBe(control(`1-${first.field}`));
  });

  const referenceOptions = [{ value: "p1", label: "Widget" }];

  test.each<[string, EmbeddedListColumn, string]>([
    ["select", column("unit", "Unit", "select", { options: ["hour", "day"] }), "hour"],
    ["reference", column("product", "Product", "reference", { referenceOptions }), "p1"],
  ])("a %s first column focuses its trigger, not the hidden input", (_type, first, value) => {
    const firstRow = { [first.field]: value, desc: "x" };
    render(<GrowingList columns={[first, desc]} firstRow={firstRow} />);
    pressKey(control("0-desc"), "Tab");
    expect(document.activeElement).not.toBe(control(`1-${first.field}`, 'input[type="hidden"]'));
    expect(document.activeElement).toBe(control(`1-${first.field}`, "button"));
  });

  test("a readOnly leading column is skipped for the first editable cell", () => {
    const columns = [
      column("label", "Label", "text", { readOnly: true }),
      column("note", "Note", "text"),
    ];
    render(<GrowingList columns={columns} firstRow={{ label: "A", note: "x" }} />);
    pressKey(control("0-note"), "Tab");
    expect(document.activeElement).toBe(control("1-note"));
  });
});
