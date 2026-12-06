import type { ReactNode } from "react";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { triggerWithConfirm, useReportRowFailure } from "./row-actions.ts";
import { useSystemControls } from "./system-controls.ts";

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
  const reportFailure = useReportRowFailure();
  if (SwipeRow === undefined || actions.length === 0) return children;
  return (
    <SwipeRow
      actions={actions.map((action) => ({
        id: action.id,
        label: action.label,
        destructive: action.style === "danger",
        run: () => triggerWithConfirm(action, row, t, reportFailure),
      }))}
    >
      {children}
    </SwipeRow>
  );
}
