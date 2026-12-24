import type {
  ListBulkAction,
  ListRowAction,
  RowActionWriteHandler,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { resolveActionIcon } from "@cosmicdrift/kumiko-types/action-icon";
import { useMemo } from "react";
import type {
  DataTableBulk,
  DataTableBulkAction,
  DataTableBulkFormAction,
  DataTableBulkWriteAction,
} from "../data-table-bulk-types.ts";
import type { Dispatcher, ListRowViewModel, Translate } from "../headless/index.ts";
import { resolveRowText } from "./action-parts.ts";
import { buildBulkDownloadAction } from "./download-actions.ts";
import { useNavigateWithInitialValues } from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { isWriteHandlerRowAction, refetchAfterWrite, writeRowAction } from "./row-actions.ts";
import { type UrlDownloader, useUrlDownloader } from "./text-file-saver-context.tsx";
import { dispatcherErrorText } from "./write-failed-error.ts";

type BulkRowAction = Extract<ListBulkAction, { readonly rowAction: string }>;
type BulkFormAction = Extract<ListBulkAction, { readonly screen: string }>;

type BulkDownloadAction = Extract<ListBulkAction, { readonly kind: "download" }>;

function isBulkDownloadDeclaration(bulk: ListBulkAction): bulk is BulkDownloadAction {
  return "kind" in bulk;
}

function isBulkFormDeclaration(bulk: ListBulkAction): bulk is BulkFormAction {
  return "screen" in bulk;
}

/** Opens the form of a bulk form action with the ids of the selected rows. */
export type OpenBulkForm = (action: BulkFormAction, ids: readonly string[]) => void;

function asksForConfirm(bulk: BulkRowAction, rowAction: RowActionWriteHandler): boolean {
  return (
    bulk.confirm !== undefined ||
    bulk.typeToConfirm !== undefined ||
    rowAction.confirm !== undefined ||
    rowAction.style === "danger"
  );
}

function buildBulkFormAction(
  bulk: BulkFormAction,
  translate: Translate,
  openBulkForm: OpenBulkForm,
): DataTableBulkFormAction {
  return {
    id: bulk.id,
    label: translate(bulk.label),
    ...(bulk.icon !== undefined && { icon: bulk.icon }),
    appliesTo: (row: ListRowViewModel) =>
      bulk.visible === undefined || evalFieldCondition(bulk.visible, row.values),
    openForm: (rows: readonly ListRowViewModel[]) =>
      openBulkForm(
        bulk,
        rows.map((row) => row.id),
      ),
  };
}

function buildBulkAction(
  bulk: BulkRowAction,
  rowAction: RowActionWriteHandler,
  translate: Translate,
  dispatcher: Dispatcher,
): DataTableBulkWriteAction {
  const label = resolveRowText(rowAction.label, translate, {});
  const visible = rowAction.visible;
  const confirmKey = bulk.confirm ?? "kumiko.list.bulk.confirm";
  return {
    id: bulk.id,
    label,
    ...(rowAction.style !== undefined && { style: rowAction.style }),
    icon: resolveActionIcon(rowAction.id, rowAction.icon),
    ...(asksForConfirm(bulk, rowAction) && {
      confirmText: (count: number) => translate(confirmKey, { count, action: label }),
    }),
    ...(rowAction.confirmLabel !== undefined && {
      confirmLabel: translate(rowAction.confirmLabel),
    }),
    // A row reference has no row to fill its placeholders here; the selection bar then falls back to the label.
    ...(typeof rowAction.confirmTitle === "string" && {
      confirmTitle: translate(rowAction.confirmTitle),
    }),
    ...(bulk.typeToConfirm !== undefined && { typeToConfirm: bulk.typeToConfirm.value }),
    appliesTo: (row: ListRowViewModel) =>
      visible === undefined || evalFieldCondition(visible, row.values),
    writeRow: async (row: ListRowViewModel) => {
      const result = await writeRowAction(rowAction, row, dispatcher);
      return result.isSuccess
        ? { kind: "succeeded" }
        : { kind: "failed", message: dispatcherErrorText(result.error, translate) };
    },
  };
}

/** Resolves each bulk action against its writeHandler row action; one that resolves to nothing is dropped. Form actions need `openBulkForm`. */
export function buildListBulkActions(options: {
  readonly bulkActions: readonly ListBulkAction[];
  readonly rowActions: readonly ListRowAction[] | undefined;
  readonly translate: Translate;
  readonly dispatcher: Dispatcher;
  readonly openBulkForm?: OpenBulkForm;
  readonly downloadUrl?: UrlDownloader;
}): readonly DataTableBulkAction[] {
  const { bulkActions, rowActions, translate, dispatcher, openBulkForm, downloadUrl } = options;
  return bulkActions.flatMap((bulk): readonly DataTableBulkAction[] => {
    if (isBulkDownloadDeclaration(bulk)) {
      return downloadUrl === undefined
        ? []
        : [buildBulkDownloadAction(bulk, translate, dispatcher, downloadUrl)];
    }
    if (isBulkFormDeclaration(bulk)) {
      return openBulkForm === undefined ? [] : [buildBulkFormAction(bulk, translate, openBulkForm)];
    }
    const rowAction = rowActions?.find((action) => action.id === bulk.rowAction);
    if (rowAction === undefined || !isWriteHandlerRowAction(rowAction)) return [];
    return [buildBulkAction(bulk, rowAction, translate, dispatcher)];
  });
}

/** DataTable `bulk` prop of a list screen; undefined without bulk actions or dispatcher. */
export function useListBulk(options: {
  readonly bulkActions: readonly ListBulkAction[] | undefined;
  readonly rowActions: readonly ListRowAction[] | undefined;
  readonly translate: Translate;
  readonly dispatcher: Dispatcher | undefined;
  readonly reload: () => Promise<unknown>;
}): DataTableBulk | undefined {
  const { bulkActions, rowActions, translate, dispatcher, reload } = options;
  const navigateWithInitialValues = useNavigateWithInitialValues();
  const downloadUrl = useUrlDownloader();
  return useMemo(() => {
    if (bulkActions === undefined || dispatcher === undefined) return undefined;
    const openBulkForm: OpenBulkForm = (action, ids) =>
      navigateWithInitialValues(
        { screenId: lastSegment(action.screen) },
        { [action.idsField]: ids },
      );
    const actions = buildListBulkActions({
      bulkActions,
      rowActions,
      translate,
      dispatcher,
      openBulkForm,
      ...(downloadUrl !== undefined && { downloadUrl }),
    });
    if (actions.length === 0) return undefined;
    return { actions, reload: () => refetchAfterWrite(reload) };
  }, [
    bulkActions,
    rowActions,
    translate,
    dispatcher,
    reload,
    navigateWithInitialValues,
    downloadUrl,
  ]);
}
