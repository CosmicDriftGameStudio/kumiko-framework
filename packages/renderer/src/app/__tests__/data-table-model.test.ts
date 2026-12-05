import { describe, expect, test } from "bun:test";
import type { DataTableRowAction } from "../../data-table-row-action-types.ts";
import type { ListRowViewModel } from "../../headless/index.ts";
import { isEmptyTable, resolveRowActions, resolveRowExpansion } from "../data-table-model.ts";

const row = { id: "r1", values: {} } as unknown as ListRowViewModel;

function action(id: string, extra: Partial<DataTableRowAction> = {}): DataTableRowAction {
  return { id, label: id, onTrigger: () => {}, ...extra };
}

describe("resolveRowActions", () => {
  const open = action("open", { rowClick: true });
  const archive = action("archive");
  const hidden = action("hidden", { inMenu: false });

  test("with a clickable row the rowClick action leaves the kebab", () => {
    const { menuActions, tableActions } = resolveRowActions({
      rowActions: [open, archive],
      onRowClick: () => {},
    });
    expect(menuActions?.map((a) => a.id)).toEqual(["archive"]);
    expect(tableActions?.map((a) => a.id)).toEqual(["archive"]);
  });

  test("menu mode keeps the rowClick action in the kebab", () => {
    const { menuActions } = resolveRowActions({
      rowActions: [open, archive],
      onRowClick: () => {},
      rowActionMode: "menu",
    });
    expect(menuActions?.map((a) => a.id)).toEqual(["open", "archive"]);
  });

  test("inline mode keeps every action in the table", () => {
    const { tableActions } = resolveRowActions({
      rowActions: [open, archive],
      onRowClick: () => {},
      rowActionMode: "inline",
    });
    expect(tableActions?.map((a) => a.id)).toEqual(["open", "archive"]);
  });

  test("inMenu false drops the action, except with editable cells", () => {
    const plain = resolveRowActions({ rowActions: [hidden, archive] });
    expect(plain.menuActions?.map((a) => a.id)).toEqual(["archive"]);
    const editable = resolveRowActions({
      rowActions: [hidden, archive],
      onCellChange: () => {},
    });
    expect(editable.menuActions?.map((a) => a.id)).toEqual(["hidden", "archive"]);
  });

  test("rowOpener is undefined without onRowClick or when the rowClick action is hidden for the row", () => {
    expect(resolveRowActions({ rowActions: [open] }).rowOpener(row)).toBeUndefined();
    const gated = action("open", { rowClick: true, isVisible: () => false });
    const { rowOpener } = resolveRowActions({ rowActions: [gated], onRowClick: () => {} });
    expect(rowOpener(row)).toBeUndefined();
  });

  test("rowOpener calls onRowClick with the row", () => {
    const seen: ListRowViewModel[] = [];
    const { rowOpener, rowClickLabel } = resolveRowActions({
      rowActions: [open],
      onRowClick: (r) => seen.push(r),
    });
    rowOpener(row)?.();
    expect(seen).toEqual([row]);
    expect(rowClickLabel).toBe("open");
  });
});

describe("resolveRowExpansion", () => {
  test("needs both callbacks", () => {
    const render = () => null;
    expect(resolveRowExpansion({ renderExpandedRow: render })).toBeUndefined();
    expect(
      resolveRowExpansion({ renderExpandedRow: render, onToggleRowExpanded: () => {} }),
    ).toBeDefined();
  });
});

describe("isEmptyTable", () => {
  test("rows or server groups make it non-empty", () => {
    expect(isEmptyTable({ rows: [] })).toBe(true);
    expect(isEmptyTable({ rows: [row] })).toBe(false);
  });
});
