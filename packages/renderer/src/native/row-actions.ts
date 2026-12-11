import { Alert, Platform } from "react-native";
import { dispatcherErrorText, WriteFailedError } from "../app/write-failed-error.ts";
import { needsActionConfirm } from "../components/render-edit-action-button.tsx";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { showAndroidDialog } from "./android-dialog.tsx";
import type { Translate } from "./data-table-text.ts";
import { useNativeToast } from "./toast.tsx";

export function textOf(
  text: string | ((row: ListRowViewModel) => string),
  row: ListRowViewModel,
): string {
  return typeof text === "function" ? text(row) : text;
}

// typeToConfirm needs a text field in the dialog, which Alert cannot offer: such actions never run natively.
function isRunnableNatively(action: DataTableRowAction): boolean {
  return action.typeToConfirm === undefined;
}

/** The actions a row offers here: visible for the row and runnable natively. */
export function offeredActions(
  actions: readonly DataTableRowAction[] | undefined,
  row: ListRowViewModel,
): { readonly runnable: readonly DataTableRowAction[]; readonly hasUnrunnable: boolean } {
  const visible = (actions ?? []).filter(
    (action) => action.isVisible === undefined || action.isVisible(row),
  );
  const runnable = visible.filter(isRunnableNatively);
  return { runnable, hasUnrunnable: visible.length > runnable.length };
}

type ReportFailure = (error: unknown) => void;

// Only the delete action itself: other destructive actions (revoke, cancel) keep their own confirm.
export function isDeleteAction(action: DataTableRowAction): boolean {
  return action.id === "delete";
}

/** An author-set confirm must be asked; the swipe's undo snackbar cannot stand in for it. */
export function hasAuthorConfirm(action: DataTableRowAction): boolean {
  return action.confirm !== undefined || action.confirmRequired === true;
}

// A swallowed write error looks like "nothing happened", so a failed action is reported.
export function runRowAction(
  action: DataTableRowAction,
  row: ListRowViewModel,
  reportFailure: ReportFailure,
  onDone: (() => void) | undefined,
): void {
  const done = (): void => onDone?.();
  try {
    void Promise.resolve(action.onTrigger(row)).then(done, reportFailure);
  } catch (error) {
    reportFailure(error);
  }
}

export function triggerWithConfirm(
  action: DataTableRowAction,
  row: ListRowViewModel,
  t: Translate,
  reportFailure: ReportFailure,
  onDone?: () => void,
): void {
  if (!needsActionConfirm(action)) {
    runRowAction(action, row, reportFailure, onDone);
    return;
  }
  const title = action.confirmTitle !== undefined ? textOf(action.confirmTitle, row) : action.label;
  const message = action.confirm !== undefined ? textOf(action.confirm, row) : undefined;
  const buttons = [
    { text: t("kumiko.dialog.cancel"), style: "cancel" },
    {
      text: action.confirmLabel ?? action.label,
      style: action.style === "danger" ? "destructive" : "default",
      onPress: () => runRowAction(action, row, reportFailure, onDone),
    },
  ] as const;
  if (Platform.OS === "android") showAndroidDialog({ title, message, buttons });
  else Alert.alert(title, message, [...buttons]);
}

/** A server refusal reads like the web shows it (translated reason, else the generic text), never as its raw code. */
export function failureTextOf(error: unknown, t: Translate): string {
  if (error instanceof WriteFailedError) return dispatcherErrorText(error.dispatcherError, t);
  return error instanceof Error ? error.message : String(error);
}

export function useReportRowFailure(): ReportFailure {
  const t = useTranslation();
  const toast = useNativeToast();
  return (error) =>
    toast({
      intent: "error",
      title: t("kumiko.rowAction.failed"),
      description: failureTextOf(error, t),
    });
}
