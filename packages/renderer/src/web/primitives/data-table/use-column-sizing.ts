import { type CSSProperties, useMemo, useState } from "react";
import type {
  DataTableColumnWidths,
  DataTableViewOptions,
} from "../../../data-table-view-types.ts";
import { DEFAULT_COLUMN_WIDTH_PX } from "../../../hooks/list-column-layout.ts";
import { isResizingActive } from "./column-layout-mode.ts";
import { type MeasuredColumnWidths, SELECT_COLUMN_WIDTH_PX } from "./use-measured-column-widths.ts";

export type ColumnSizing = {
  /** False until a column has a chosen width: the table keeps the auto layout and sizes columns by content. */
  readonly fixed: boolean;
  readonly widthOf: (field: string) => number;
  /** The width on screen: without an actions column the table stretches chosen widths to fill its box. */
  readonly shownWidthOf: (field: string) => number;
  readonly minWidthOf: (field: string) => number;
  readonly tableStyle: CSSProperties | undefined;
  /** Live width while a drag is in progress; nothing reaches the view state until `commit`. */
  readonly setLiveWidth: (field: string, width: number) => void;
  readonly commit: (field: string, width: number) => void;
};

type LiveWidth = {
  readonly field: string;
  readonly width: number;
  readonly frozen: DataTableColumnWidths;
};

/** Sizing for resizable columns; undefined when resizing is off. */
export function useColumnSizing({
  columns,
  view,
  isNarrow,
  measured,
  expandColumnWidth,
  hasSelectColumn = false,
}: {
  readonly columns: readonly { readonly field: string }[];
  readonly view: DataTableViewOptions | undefined;
  readonly isNarrow: boolean;
  readonly measured: MeasuredColumnWidths | undefined;
  readonly expandColumnWidth: number;
  readonly hasSelectColumn?: boolean;
}): ColumnSizing | undefined {
  const [live, setLive] = useState<LiveWidth | null>(null);
  const active = isResizingActive(view, isNarrow);
  const widths = view?.widths;
  const minWidths = view?.minWidths;
  const onWidthChange = view?.onWidthChange;

  return useMemo(() => {
    if (!active || widths === undefined || minWidths === undefined) return undefined;
    const minWidthOf = (field: string): number => minWidths[field] ?? 0;
    const fixed = live !== null || columns.some((column) => widths[column.field] !== undefined);
    // Columns without a chosen width keep the width the auto layout gave them, so the
    // first drag moves one column instead of snapping every other one to a default.
    const widthOf = (field: string): number => {
      if (live?.field === field) return live.width;
      const held = live?.frozen[field];
      if (held !== undefined && held > 0) return held;
      const chosen = widths[field];
      if (chosen !== undefined) return chosen;
      const displayed = measured?.fields[field];
      if (displayed !== undefined && displayed > 0) return displayed;
      return fixed ? Math.max(DEFAULT_COLUMN_WIDTH_PX, minWidthOf(field)) : minWidthOf(field);
    };
    const shownWidthOf = (field: string): number =>
      (live?.field === field ? live.width : (live?.frozen ?? measured?.fields)?.[field]) ||
      widthOf(field);
    // Stretched columns are handed over too: kept at their chosen width, the table would
    // stretch all of them again, the resized one included.
    const otherWidths = (resized: string): DataTableColumnWidths =>
      Object.fromEntries(
        columns.flatMap(({ field }) => {
          const chosen = widths[field];
          const shown = shownWidthOf(field);
          const unchanged = chosen !== undefined && Math.abs(chosen - shown) < 1;
          return field === resized || unchanged ? [] : [[field, shown]];
        }),
      );
    // The actions column keeps no width of its own: it absorbs the leftover space,
    // so a dragged width holds exactly while the table is wider than its container.
    const total =
      columns.reduce((sum, column) => sum + widthOf(column.field), 0) +
      expandColumnWidth +
      (hasSelectColumn ? SELECT_COLUMN_WIDTH_PX : 0) +
      (measured?.actions ?? 0);
    return {
      fixed,
      widthOf,
      shownWidthOf,
      minWidthOf,
      tableStyle: fixed ? { tableLayout: "fixed", width: `max(100%, ${total}px)` } : undefined,
      setLiveWidth: (field, width) =>
        setLive((previous) => ({
          field,
          width,
          frozen: previous?.frozen ?? { ...measured?.fields },
        })),
      commit: (field, width) => {
        const others = otherWidths(field);
        setLive(null);
        onWidthChange?.(field, width, others);
      },
    };
  }, [
    active,
    widths,
    minWidths,
    live,
    columns,
    expandColumnWidth,
    hasSelectColumn,
    measured,
    onWidthChange,
  ]);
}
