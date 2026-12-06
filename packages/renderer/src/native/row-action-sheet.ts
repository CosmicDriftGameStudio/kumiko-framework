import type { ListRowViewModel } from "../headless/index.ts";
import type { DataTableRowAction } from "../primitives.tsx";

/** The shape the system action sheet takes. */
export type ActionSheetOptions = {
  readonly title: string;
  readonly options: string[];
  readonly cancelButtonIndex: number;
  readonly destructiveButtonIndex: number[];
  readonly disabledButtonIndices: number[];
};

export type ActionSheetPresenter = (
  options: ActionSheetOptions,
  onSelect: (index: number) => void,
) => void;

/** The options of the system action sheet: one per action, "Cancel" last. */
export function actionSheetOptions(
  title: string,
  actions: readonly DataTableRowAction[],
  row: ListRowViewModel,
  cancelLabel: string,
): ActionSheetOptions {
  const indicesWhere = (test: (action: DataTableRowAction) => boolean): number[] =>
    actions.flatMap((action, index) => (test(action) ? [index] : []));
  return {
    title,
    options: [...actions.map((action) => action.label), cancelLabel],
    cancelButtonIndex: actions.length,
    destructiveButtonIndex: indicesWhere((action) => action.style === "danger"),
    disabledButtonIndices: indicesWhere((action) => action.isDisabled?.(row) === true),
  };
}

/** The chosen action; the cancel entry, last, chooses none. */
export function actionAtSheetIndex(
  actions: readonly DataTableRowAction[],
  index: number,
): DataTableRowAction | undefined {
  return actions[index];
}
