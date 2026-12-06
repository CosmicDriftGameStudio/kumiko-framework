import type { ReactNode } from "react";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { triggerWithConfirm, useReportRowFailure } from "./row-actions.ts";
import { useSystemControls } from "./system-controls.ts";
import { useNativeTheme } from "./theme.tsx";

/**
 * At most two actions fit a swipe: the primary one (else the first) and the destructive one (else the
 * next). The rest stays in the hold menu and on the detail page. The first picked sits next to the edge.
 */
export function pickSwipeActions(
  every: readonly DataTableRowAction[],
): readonly DataTableRowAction[] {
  const all = every.filter((action) => action.rowClick !== true);
  const first = all.find((action) => action.style === "primary") ?? all[0];
  if (first === undefined) return [];
  const rest = all.filter((action) => action !== first);
  const second = rest.find((action) => action.style === "danger") ?? rest[0];
  return second === undefined ? [first] : [first, second];
}

/** Lets the row be swiped open when the binding brings a swipe row; otherwise the row is left as it is. */
export function RowSwipe({
  row,
  actions,
  children,
}: {
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
  readonly children: ReactNode;
}): ReactNode {
  const { SwipeRow } = useSystemControls();
  const t = useTranslation();
  const theme = useNativeTheme();
  const reportFailure = useReportRowFailure();
  const picked = pickSwipeActions(actions);
  if (SwipeRow === undefined || picked.length === 0) return children;
  const [first] = picked;
  return (
    <SwipeRow
      actions={picked.map((action) => ({
        id: action.id,
        label: action.label,
        color:
          action.style === "danger"
            ? theme.destructive
            : action === first
              ? theme.primary
              : theme.mutedForeground,
        ...(action.icon !== undefined && { symbol: action.icon }),
        run: () => triggerWithConfirm(action, row, t, reportFailure),
      }))}
    >
      {children}
    </SwipeRow>
  );
}
