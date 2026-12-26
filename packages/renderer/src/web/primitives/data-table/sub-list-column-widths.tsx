import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { ListColumnViewModel } from "../../../headless/index.ts";
import { COLUMN_ROLE_ATTRIBUTE } from "./column-role.ts";

const leftOf = (element: Element): number => element.getBoundingClientRect().left;

/** Where the columns of the surrounding table start, as widths for a table that begins at `start`. */
function widthsFrom(headerRow: Element, start: number): readonly number[] {
  const cells = [...headerRow.children];
  const isData = (cell: Element) => !cell.hasAttribute(COLUMN_ROLE_ATTRIBUTE);
  const edges = cells
    .filter((cell, index) => isData(cell) || isData(cells[index - 1] ?? cell))
    .map(leftOf);
  return edges
    .slice(1)
    .map((edge, index) =>
      Math.max(0, Math.round(edge - (index === 0 ? start : (edges[index] ?? 0)))),
    );
}

/** Widths whose sum is smaller by `shortage`, taken from the end: every column still starts where it did. */
export function narrowedFromEnd(widths: readonly number[], shortage: number): readonly number[] {
  let rest = shortage;
  return widths
    .toReversed()
    .map((width) => {
      const taken = Math.min(width, rest);
      rest -= taken;
      return width - taken;
    })
    .toReversed();
}

/** Puts the columns of a table without a header under the columns of the table it is nested in. */
export function SubListColumnWidths({
  columns,
  leadWidth,
}: {
  readonly columns: readonly ListColumnViewModel[];
  readonly leadWidth: number;
}): ReactNode {
  const ref = useRef<HTMLTableColElement>(null);
  const [widths, setWidths] = useState<readonly number[]>([]);
  const [shortage, setShortage] = useState(0);
  useLayoutEffect(() => {
    const table = ref.current?.closest("table");
    const headerRow = table?.parentElement
      ?.closest("table")
      ?.querySelector(":scope > thead > tr:first-child");
    if (table === null || table === undefined || headerRow === null || headerRow === undefined) {
      return;
    }
    const measure = () => {
      const next = widthsFrom(headerRow, leftOf(table) + leadWidth);
      setWidths((shown) => (shown.join() === next.join() ? shown : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const cell of headerRow.children) observer.observe(cell);
    return () => observer.disconnect();
  }, [leadWidth]);
  // Row actions wider than the outer ones push every column to the left, the last columns make room for them.
  useLayoutEffect(() => {
    const table = ref.current?.closest("table");
    const leadCells = leadWidth > 0 ? 1 : 0;
    const actionsCell = table?.tBodies[0]?.rows[0]?.cells[leadCells + columns.length];
    if (table === null || table === undefined || actionsCell === undefined) return;
    const actionsStart = widths.reduce((sum, width) => sum + width, leftOf(table) + leadWidth);
    const missing = Math.max(0, Math.ceil(actionsStart - leftOf(actionsCell)));
    setShortage((known) => Math.max(known, missing));
  }, [widths, leadWidth, columns.length]);
  const fittedWidths = narrowedFromEnd(widths, shortage);
  return (
    <colgroup ref={ref}>
      {leadWidth > 0 && <col style={{ width: leadWidth }} />}
      {columns.map((column, index) => (
        <col key={column.field} style={{ width: fittedWidths[index] }} />
      ))}
    </colgroup>
  );
}
