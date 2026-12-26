import { dispatcherErrorText, WriteFailedError } from "../app/write-failed-error.ts";
import { needsActionConfirm } from "../components/render-edit-action-button.tsx";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { showNativeConfirm } from "./confirm.ts";
import type { Translate } from "./data-table-text.ts";
import { useNativeToast } from "./toast.tsx";

export function textOf(
  text: string | ((row: ListRowViewModel) => string),
  row: ListRowViewModel,
): string {
  return typeof text === "function" ? text(row) : text;
}

/** The actions a row offers here: the ones visible for the row. */
export function offeredActions(
  actions: readonly DataTableRowAction[] | undefined,
  row: ListRowViewModel,
): readonly DataTableRowAction[] {
  return (actions ?? []).filter(
    (action) => action.isVisible === undefined || action.isVisible(row),
  );
}

type ReportFailure = (error: unknown) => void;

export const DELETE_ACTION_ID = "delete";

// Only the delete action itself: other destructive actions (revoke, cancel) keep their own confirm.
export function isDeleteAction(action: DataTableRowAction): boolean {
  return action.id === DELETE_ACTION_ID;
}

/** An author-set confirm or typed word must be asked; the swipe's undo snackbar cannot stand in for it. */
export function hasAuthorConfirm(action: DataTableRowAction): boolean {
  return (
    action.confirm !== undefined ||
    action.confirmRequired === true ||
    action.typeToConfirm !== undefined
  );
}

/** The action only opens a form, and nothing happens to the row until that form is sent. */
export function confirmsInOwnForm(action: DataTableRowAction): boolean {
  return action.confirmRequired === false;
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
  if (action.typeToConfirm === undefined && !needsActionConfirm(action)) {
    runRowAction(action, row, reportFailure, onDone);
    return;
  }
  const title = action.confirmTitle !== undefined ? textOf(action.confirmTitle, row) : action.label;
  const message = action.confirm !== undefined ? textOf(action.confirm, row) : undefined;
  showNativeConfirm(
    {
      title,
      message,
      confirmLabel: action.confirmLabel ?? action.label,
      destructive: action.style === "danger",
      typeToConfirm: action.typeToConfirm?.(row),
      onConfirm: () => runRowAction(action, row, reportFailure, onDone),
    },
    t,
  );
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
