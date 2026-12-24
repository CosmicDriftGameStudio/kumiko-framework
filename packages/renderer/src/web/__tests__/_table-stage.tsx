import type { ComponentProps, ReactElement } from "react";
import type { DataTableViewOptions } from "../../data-table-view-types.ts";
import { DataTable } from "./_primitives-helpers.tsx";
import { render, screen, setViewportWidth } from "./test-utils.tsx";

export const PHONE = 500;
export const WIDE = 1280;

export type TableProps = ComponentProps<typeof DataTable>;
export type Column = TableProps["columns"][number];
type Values = TableProps["rows"][number]["values"];

/** A plain text column labelled like its field: `name` is "Name". */
export const col = (field: string, extra: Partial<Column> = {}): Column => ({
  field,
  label: field.charAt(0).toUpperCase() + field.slice(1),
  type: "string",
  sortable: false,
  ...extra,
});

/** Rows r1, r2, … with these values. */
export const rowsOf = (...values: Values[]) =>
  values.map((value, index) => ({ id: `r${index + 1}`, values: value }));

const people = rowsOf({ name: "Ada", city: "Wien" }, { name: "Bob", city: "Graz" });

/** A table with testId `t` and, unless given, the columns name and city; the file restores the width. */
export function mountTable(
  props: Partial<TableProps> = {},
  width = WIDE,
  frame = (table: ReactElement): ReactElement => table,
) {
  setViewportWidth(width);
  return render(
    frame(<DataTable columns={[col("name"), col("city")]} rows={people} testId="t" {...props} />),
  );
}

export const viewOptions = (overrides: Partial<DataTableViewOptions> = {}) => ({
  density: "comfortable" as const,
  viewIsDefault: true,
  onViewReset: () => {},
  ...overrides,
});

export const byId = (testId: string) => screen.getByTestId(testId);
export const absent = (testId: string) => screen.queryByTestId(testId) === null;
export const classesOf = (testId: string) => [...byId(testId).classList];

/** The nearest ancestor whose class attribute contains this text. */
export const styledBy = (text: string, classPart: string) =>
  screen.getByText(text).closest(`[class*='${classPart}']`);

/** The shown header cells from left to right. */
export const headerFields = () =>
  screen
    .getAllByTestId(/^column-(?!resize-)/)
    .map((header) => header.dataset["testid"]?.replace("column-", ""));
