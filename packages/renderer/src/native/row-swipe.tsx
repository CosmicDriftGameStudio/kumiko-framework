import { type ReactNode, useContext } from "react";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { InsetListContext } from "./detail-section-context.ts";
import type { NativeTheme } from "./palette.ts";
import { triggerWithConfirm, useReportRowFailure } from "./row-actions.ts";
import { type SystemSwipeAction, useSystemControls } from "./system-controls.ts";
import { useNativeTheme } from "./theme.tsx";

const SWIPE_SYMBOL_SIZE = 14;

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

function swipeLookOf(
  action: DataTableRowAction,
  isPrimary: boolean,
  theme: NativeTheme,
): Pick<SystemSwipeAction, "fill" | "text"> {
  if (action.style === "danger") {
    return { fill: theme.destructive, text: theme.destructiveForeground };
  }
  if (isPrimary) return { fill: theme.primary, text: theme.primaryForeground };
  return { fill: theme.mutedForeground, text: theme.background };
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
  const { SwipeRow, Symbol: SymbolControl } = useSystemControls();
  const t = useTranslation();
  const theme = useNativeTheme();
  const restFill = useContext(InsetListContext) ? theme.card : theme.background;
  const reportFailure = useReportRowFailure();
  // A swipe offers only what can run now: a capsule cannot look disabled.
  const picked = pickSwipeActions(actions.filter((action) => action.isDisabled?.(row) !== true));
  if (SwipeRow === undefined || picked.length === 0) return children;
  // The first picked sits at the edge, so it is the right-most capsule.
  const primary = picked.find((action) => action.style !== "danger");
  return (
    <SwipeRow
      fill={{ rest: restFill, swiped: theme.borderStrong }}
      actions={picked.map((action) => {
        const look = swipeLookOf(action, action === primary, theme);
        return {
          id: action.id,
          label: action.label,
          ...look,
          ...(SymbolControl !== undefined &&
            action.icon !== undefined && {
              icon: <SymbolControl name={action.icon} size={SWIPE_SYMBOL_SIZE} color={look.text} />,
            }),
          run: () => triggerWithConfirm(action, row, t, reportFailure),
        };
      })}
    >
      {children}
    </SwipeRow>
  );
}
