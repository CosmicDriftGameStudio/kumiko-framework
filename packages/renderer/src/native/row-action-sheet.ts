import { createContext } from "react";
import * as ReactNative from "react-native";
import type { ListRowViewModel } from "../headless/index.ts";
import type { DataTableRowAction } from "../primitives.tsx";

/** The shape the system action sheet takes. */
export type ActionSheetOptions = {
  readonly title: string;
  readonly options: string[];
  readonly cancelButtonIndex: number;
  readonly destructiveButtonIndex?: number[];
  readonly disabledButtonIndices?: number[];
};

/** `from` is the view iOS 26 unfolds the sheet from. */
export type ActionSheetPresenter = (
  options: ActionSheetOptions,
  onSelect: (index: number) => void,
  from?: ReactNative.HostInstance | null,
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

// Read at press time: a test environment has no ActionSheetIOS, and only iOS ever presses into it.
const systemActionSheet: ActionSheetPresenter = (options, onSelect, from) => {
  const anchor = from === undefined || from === null ? undefined : ReactNative.findNodeHandle(from);
  ReactNative.ActionSheetIOS.showActionSheetWithOptions(
    { ...options, ...(anchor !== null && anchor !== undefined && { anchor }) },
    onSelect,
  );
};

/** The system action sheet; a test swaps in its own. */
export const ActionSheetPresenterContext = createContext<ActionSheetPresenter>(systemActionSheet);

/** The options of a plain list of choices with "Cancel" last; locked choices are greyed out. */
export function choiceSheetOptions(
  title: string,
  choices: readonly { readonly label: string; readonly disabled?: boolean }[],
  cancelLabel: string,
): ActionSheetOptions {
  return {
    title,
    options: [...choices.map((choice) => choice.label), cancelLabel],
    cancelButtonIndex: choices.length,
    disabledButtonIndices: choices.flatMap((choice, index) =>
      choice.disabled === true ? [index] : [],
    ),
  };
}
