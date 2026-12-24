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
  return (
    <colgroup ref={ref}>
      {leadWidth > 0 && <col style={{ width: leadWidth }} />}
      {columns.map((column, index) => (
        <col key={column.field} style={{ width: widths[index] }} />
      ))}
    </colgroup>
  );
}
