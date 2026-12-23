import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { LIST_BADGE_TONE } from "../primitives/data-table-cell.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen } from "./test-utils.tsx";

const { DataTable } = defaultPrimitives;
type TableProps = ComponentProps<typeof DataTable>;
type Column = TableProps["columns"][number];

function column(field: string, label: string, extra: Partial<Column> = {}): Column {
  return { field, label, type: "string", sortable: false, ...extra };
}

const NAME = column("name", "Name");
const TODO = column("todo", "To do", { emphasis: true });

const classOf = (rowId: string, field: string) =>
  screen.getByTestId(`cell-${rowId}-${field}`).className;
const textOf = (rowId: string, field: string) =>
  screen.getByTestId(`cell-${rowId}-${field}`).textContent;

const QUIET_ROW = { id: "r1", values: { name: "A", todo: "Reply", quiet: true } };
const isQuiet: TableProps["rowMuted"] = (row) => row.values["quiet"] === true;

const CLICKABLE = {
  onRowClick: mock(),
  rowActions: [{ id: "open", label: "Open", rowClick: true, onTrigger: mock() }],
};

describe("LIST_BADGE_TONE", () => {
  test("understands the SelectOptionTone words next to the list tone words", () => {
    expect(LIST_BADGE_TONE).toMatchObject({
      ok: "ok",
      positive: "ok",
      bad: "bad",
      critical: "bad",
      negative: "bad",
      warn: "warn",
      neutral: "muted",
      accent: "muted",
    });
  });
});

describe("DataTable board cells", () => {
  test("ellipsis keeps the cell on one line and emphasis sets medium foreground text", () => {
    render(
      <DataTable
        columns={[NAME, column("msg", "Message", { ellipsis: true }), TODO]}
        rows={[{ id: "r1", values: { name: "A", msg: "long text", todo: "Reply" } }]}
      />,
    );
    expect(classOf("r1", "msg")).toContain("truncate");
    expect(screen.getByTestId("cell-r1-msg").getAttribute("title")).toBe("long text");
    expect(classOf("r1", "todo")).toContain("font-semibold");
    expect(classOf("r1", "name")).not.toContain("font-medium");
    expect(classOf("r1", "todo")).toContain("text-foreground");
  });

  test("a muted row draws its cells in the muted text colour", () => {
    render(
      <DataTable
        columns={[NAME, column("car", "Car")]}
        rows={[
          { id: "r1", values: { name: "A", car: "none", quiet: true } },
          { id: "r2", values: { name: "B", car: "Skoda", quiet: false } },
        ]}
        rowMuted={isQuiet}
      />,
    );
    expect(classOf("r1", "car")).toContain("text-muted-foreground");
    expect(classOf("r2", "car")).not.toContain("text-muted-foreground");
  });

  test("dateOnlyAfterDays drops the time of an old timestamp and keeps a recent one", () => {
    const recent = new Date().toISOString();
    const at = column("at", "At", {
      renderer: { format: "timestamp" },
      dateOnlyAfterDays: 7,
    });
    render(
      <DataTable
        columns={[at]}
        rows={[
          { id: "old", values: { at: "2020-03-12T11:00:00Z" } },
          { id: "new", values: { at: recent } },
        ]}
      />,
    );
    expect(textOf("old", "at")).toContain("2020");
    expect(textOf("old", "at")).not.toMatch(/\d:\d\d/);
    expect(textOf("new", "at")).toMatch(/\d:\d\d/);
  });

  test("dateOnlyAfterDays leaves an unparsable or out-of-range value as it is, no throw", () => {
    render(
      <DataTable
        columns={[column("at", "At", { dateOnlyAfterDays: 7 })]}
        rows={[
          { id: "bad", values: { at: "not a date" } },
          { id: "huge", values: { at: 9e15 } },
        ]}
      />,
    );
    expect(textOf("bad", "at")).toBe("not a date");
    expect(textOf("huge", "at")).toBe("9000000000000000");
  });

  test("an emphasis column keeps its bold foreground text in a muted row", () => {
    render(<DataTable columns={[NAME, TODO]} rows={[QUIET_ROW]} rowMuted={isQuiet} />);
    const todo = classOf("r1", "todo");
    expect(todo).toContain("font-semibold");
    expect(todo).toContain("text-foreground");
    expect(todo).not.toContain("text-muted-foreground");
    expect(classOf("r1", "name")).toContain("text-muted-foreground");
  });

  test("a muted row mutes the clickable title too; only an emphasis cell stays dark", () => {
    render(
      <DataTable columns={[NAME, TODO]} rows={[QUIET_ROW]} rowMuted={isQuiet} {...CLICKABLE} />,
    );
    const title = screen.getByText("A").closest("button") as HTMLElement;
    expect(title.className).not.toContain("text-foreground");
    expect(classOf("r1", "name")).toContain("text-muted-foreground");
    expect(classOf("r1", "todo")).toContain("text-foreground");
  });

  test("an empty first cell of a clickable row shows its emptyPlaceholder", () => {
    render(
      <DataTable
        columns={[column("name", "Name", { emptyPlaceholder: "No name yet" })]}
        rows={[{ id: "r1", values: { name: "" } }]}
        {...CLICKABLE}
      />,
    );
    expect(screen.getByTestId("cell-r1-name").querySelector("button")).not.toBeNull();
    expect(textOf("r1", "name")).toContain("No name yet");
  });
});
