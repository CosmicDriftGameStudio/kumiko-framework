import { createContext, useCallback, useEffect, useState } from "react";
import { BackHandler, Platform } from "react-native";
import { resolveRowActions } from "../app/data-table-model.ts";
import { bulkActionAppliesTo, isBulkFormAction } from "../data-table-bulk-types.ts";
import type { ListRowViewModel } from "../headless/index.ts";
import { pluralKey } from "../headless/plural-key.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { ActionMenuItemSpec, DataTableProps, DataTableRowAction } from "../primitives.tsx";
import { showAndroidDialog } from "./android-dialog.tsx";
import { rowTitleText, type Translate } from "./data-table-text.ts";
import type { HeaderSelectionSpec } from "./header-bridge.ts";
import {
  isDeleteAction,
  offeredActions,
  runRowAction,
  useReportRowFailure,
} from "./row-actions.ts";

/** What a row needs to join the multi-select that a long press starts on Android. */
export type RowSelection = {
  readonly selectedIds: ReadonlySet<string>;
  readonly toggle: (id: string) => void;
};

export const RowSelectionContext = createContext<RowSelection | undefined>(undefined);

export type SelectionBarModel = {
  readonly count: number;
  readonly onEnd: () => void;
  /** Absent unless every selected row has a delete action. */
  readonly onDelete: (() => void) | undefined;
  readonly overflow: readonly ActionMenuItemSpec[];
};

function deleteActionOf(
  menuActions: readonly DataTableRowAction[] | undefined,
  row: ListRowViewModel,
): DataTableRowAction | undefined {
  return offeredActions(menuActions, row).runnable.find(
    (action) => isDeleteAction(action) && action.isDisabled?.(row) !== true,
  );
}

/** Android only: the selection state of a list, its bar and the hardware back that ends it first. */
export function useListSelection(props: DataTableProps): {
  readonly selection: RowSelection | undefined;
  readonly bar: SelectionBarModel | undefined;
} {
  const t = useTranslation();
  const locale = useOptionalLocale();
  const reportFailure = useReportRowFailure();
  const android = Platform.OS === "android";
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const selectedRows = props.rows.filter((row) => ids.has(row.id));
  const active = android && selectedRows.length > 0;
  const end = useCallback(() => setIds(new Set()), []);
  const toggle = useCallback((id: string) => {
    setIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  useEffect(() => {
    if (!active) return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      end();
      return true;
    });
    return () => subscription.remove();
  }, [active, end]);
  if (!android) return { selection: undefined, bar: undefined };
  // Rows see only ids that still exist: a vanished selected row must not leave the others in selecting mode without a bar.
  const selection: RowSelection = {
    selectedIds: new Set(selectedRows.map((row) => row.id)),
    toggle,
  };
  if (!active) return { selection, bar: undefined };

  const count = selectedRows.length;
  const { menuActions } = resolveRowActions(props);
  const deletes = selectedRows.map((row) => ({ row, action: deleteActionOf(menuActions, row) }));
  const canDelete = deletes.every((entry) => entry.action !== undefined);
  const deleteSelected = (): void => {
    const [onlyRow] = selectedRows;
    const name =
      count === 1 && onlyRow !== undefined ? rowTitleText(props.columns, onlyRow, locale, t) : "";
    // An empty name would read 'Delete “”?', so that entry takes the count form.
    const named = name.trim() !== "";
    showAndroidDialog({
      title: named
        ? t("kumiko.list.selection.delete.title.named", { label: name })
        : t(pluralKey("kumiko.list.selection.delete.title", count), { count }),
      message: t(
        count === 1 ? "kumiko.list.selection.delete.body.one" : "kumiko.list.selection.delete.body",
      ),
      buttons: [
        { text: t("kumiko.dialog.cancel"), style: "cancel" },
        {
          text: t("kumiko.actions.delete"),
          style: "destructive",
          onPress: () => {
            for (const { row, action } of deletes) {
              if (action !== undefined) runRowAction(action, row, reportFailure, undefined);
            }
            end();
          },
        },
      ],
    });
  };

  const bulk = props.bulk;
  const overflow: ActionMenuItemSpec[] = (bulk?.actions ?? [])
    .filter(
      (action) =>
        action.style !== "danger" &&
        action.typeToConfirm === undefined &&
        action.confirmText === undefined &&
        selectedRows.every((row) => bulkActionAppliesTo(action, row)),
    )
    .map((action) => ({
      id: action.id,
      label: action.label,
      ...(action.icon !== undefined && { icon: action.icon }),
      onSelect: () => {
        end();
        if (isBulkFormAction(action)) {
          void Promise.resolve(action.openForm(selectedRows)).catch(reportFailure);
          return;
        }
        void (async () => {
          for (const row of selectedRows) {
            const outcome = await action.writeRow(row);
            if (outcome.kind === "failed") reportFailure(new Error(outcome.message));
          }
          await bulk?.reload();
        })().catch(reportFailure);
      },
    }));

  return {
    selection,
    bar: { count, onEnd: end, onDelete: canDelete ? deleteSelected : undefined, overflow },
  };
}

/** The bar's content as the navigation header takes it over from the in-list bar. */
export function headerSelectionOf(bar: SelectionBarModel, t: Translate): HeaderSelectionSpec {
  return {
    title: t(pluralKey("kumiko.list.selection.count", bar.count), { count: bar.count }),
    endLabel: t("kumiko.list.selection.end"),
    onEnd: bar.onEnd,
    ...(bar.onDelete !== undefined && {
      deleteAction: { label: t("kumiko.actions.delete"), onPress: bar.onDelete },
    }),
    overflowLabel: t("kumiko.list.row-actions.more"),
    overflow: bar.overflow.map((item) => ({
      key: item.id,
      label: item.label,
      onPress: item.onSelect,
    })),
  };
}
