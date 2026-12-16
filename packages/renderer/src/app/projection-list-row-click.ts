import type {
  ProjectionListScreenDefinition,
  RowActionNavigate,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ListRowViewModel } from "../headless/index.ts";
import type { useDrawerAction } from "./action-form-body.tsx";
import { rowLinkResolverOf } from "./dashboard-row-link.ts";
import type { ScreenLinkResolver } from "./reference-link.ts";
import { findRowClickAction, isRowActionDisabled, runDrawerRowAction } from "./row-actions.ts";

type RowClickInput = {
  readonly screen: ProjectionListScreenDefinition;
  readonly onRowClick: ((row: ListRowViewModel, entityName: string) => void) | undefined;
  readonly entityName: string;
  readonly openDrawer: ReturnType<typeof useDrawerAction>["openDrawer"];
  readonly runNavigate: (action: RowActionNavigate, row: ListRowViewModel) => unknown;
  readonly resolveScreenLink: ScreenLinkResolver;
};

export function resolveWrappedRowClick(
  input: RowClickInput,
): ((row: ListRowViewModel) => void) | undefined {
  const { screen, onRowClick, entityName, openDrawer, runNavigate, resolveScreenLink } = input;
  if (screen.rowLink !== undefined) {
    const linkOf = rowLinkResolverOf(screen.rowLink, resolveScreenLink);
    return (row: ListRowViewModel) => linkOf(row.values)?.onPress();
  }
  const rowClickAction = findRowClickAction(screen.rowActions);
  if (rowClickAction) {
    return (row: ListRowViewModel) => {
      if (isRowActionDisabled(rowClickAction, row)) return;
      if (rowClickAction.kind === "drawer") runDrawerRowAction(rowClickAction, openDrawer, row);
      else runNavigate(rowClickAction, row);
    };
  }
  // skip: no row-click wiring when neither the screen nor the host supplies a handler
  if (onRowClick === undefined) return undefined;
  return (row: ListRowViewModel) => onRowClick(row, entityName);
}
