import { createContext, useMemo, useState } from "react";

/** Rows a swipe took out of sight while their delete waits for the snackbar; the list that owns them can then show its empty state. */
export type RowHiding = {
  readonly isHidden: (rowId: string) => boolean;
  readonly setHidden: (rowId: string, hidden: boolean) => void;
};

export const RowHidingContext = createContext<RowHiding | undefined>(undefined);

/** The rows still in sight, and the hiding the rows' swipe reports to. */
export function useRowHiding<Row extends { readonly id: string }>(
  rows: readonly Row[],
): { readonly hiding: RowHiding; readonly visibleRows: readonly Row[] } {
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set());
  return useMemo(
    () => ({
      visibleRows: hiddenIds.size === 0 ? rows : rows.filter((row) => !hiddenIds.has(row.id)),
      hiding: {
        isHidden: (rowId) => hiddenIds.has(rowId),
        setHidden: (rowId, hidden) =>
          setHiddenIds((previous) => {
            if (previous.has(rowId) === hidden) return previous;
            const next = new Set(previous);
            if (hidden) next.add(rowId);
            else next.delete(rowId);
            return next;
          }),
      },
    }),
    [rows, hiddenIds],
  );
}
