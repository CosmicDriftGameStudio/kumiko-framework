import { createContext, useCallback, useEffect, useState } from "react";
import { Alert, BackHandler, Platform } from "react-native";
import { resolveRowActions } from "../app/data-table-model.ts";
import {
  bulkActionAppliesTo,
  type DataTableBulk,
  type DataTableBulkAction,
  isBulkFormAction,
} from "../data-table-bulk-types.ts";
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
  textOf,
  useReportRowFailure,
} from "./row-actions.ts";

/** What a row needs to join the multi-select that a long press starts on Android. */
export type RowSelection = {
  /** Rows show their selection circles or checks and open nothing on a tap. */
  readonly selecting: boolean;
  readonly selectedIds: ReadonlySet<string>;
  readonly toggle: (id: string) => void;
};

export const RowSelectionContext = createContext<RowSelection | undefined>(undefined);

/** One action of the iOS selection's bottom toolbar. */
export type SelectionToolbarAction = {
  readonly id: string;
  readonly label: string;
  readonly destructive: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
};

export type SelectionBarModel = {
  readonly count: number;
  readonly onEnd: () => void;
  /** Absent unless every selected row has a delete action. */
  readonly onDelete: (() => void) | undefined;
  readonly overflow: readonly ActionMenuItemSpec[];
  /** iOS: every action of the bottom toolbar, in the order shown. */
  readonly toolbar: readonly SelectionToolbarAction[];
};

type ConfirmButton = {
  readonly text: string;
  readonly style: "cancel" | "default" | "destructive";
  readonly onPress?: () => void;
};

function showConfirm(
  title: string,
  message: string | undefined,
  buttons: readonly ConfirmButton[],
): void {
  if (Platform.OS === "android") showAndroidDialog({ title, message, buttons });
  else Alert.alert(title, message, [...buttons]);
}

async function runBulkAction(
  action: DataTableBulkAction,
  rows: readonly ListRowViewModel[],
  bulk: DataTableBulk | undefined,
  reportFailure: (error: unknown) => void,
): Promise<void> {
  if (isBulkFormAction(action)) {
    await action.openForm(rows);
    return;
  }
  for (const row of rows) {
    const outcome = await action.writeRow(row);
    if (outcome.kind === "failed") reportFailure(new Error(outcome.message));
  }
  await bulk?.reload();
}

function deleteActionOf(
  menuActions: readonly DataTableRowAction[] | undefined,
  row: ListRowViewModel,
): DataTableRowAction | undefined {
  return offeredActions(menuActions, row).runnable.find(
    (action) => isDeleteAction(action) && action.isDisabled?.(row) !== true,
  );
}

/**
 * The selection state of a list. Android starts it with a long press on a row; iOS with "Select" in the
 * header menu, which `start` opens (absent when no row could join a selection).
 */
export function useListSelection(props: DataTableProps): {
  readonly selection: RowSelection | undefined;
  readonly bar: SelectionBarModel | undefined;
  readonly start: (() => void) | undefined;
} {
  const t = useTranslation();
  const locale = useOptionalLocale();
  const reportFailure = useReportRowFailure();
  const android = Platform.OS === "android";
  const ios = Platform.OS === "ios";
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const selectedRows = props.rows.filter((row) => ids.has(row.id));
  const active = android ? selectedRows.length > 0 : editing;
  const end = useCallback(() => {
    setIds(new Set());
    setEditing(false);
  }, []);
  const start = useCallback(() => setEditing(true), []);
  const toggle = useCallback((id: string) => {
    setIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  useEffect(() => {
    if (!active || !android) return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      end();
      return true;
    });
    return () => subscription.remove();
  }, [active, android, end]);
  if (!android && !ios) return { selection: undefined, bar: undefined, start: undefined };
  // Rows see only ids that still exist: a vanished selected row must not leave the others in selecting mode without a bar.
  const selection: RowSelection = {
    selecting: active,
    selectedIds: new Set(selectedRows.map((row) => row.id)),
    toggle,
  };
  const { menuActions } = resolveRowActions(props);
  const selectable = props.rows.some(
    (row) =>
      deleteActionOf(menuActions, row) !== undefined ||
      (props.bulk?.actions ?? []).some((action) => bulkActionAppliesTo(action, row)),
  );
  const canStart = ios && selectable && !editing;
  if (!active) return { selection, bar: undefined, start: canStart ? start : undefined };

  const count = selectedRows.length;
  const deletes = selectedRows.map((row) => ({ row, action: deleteActionOf(menuActions, row) }));
  const canDelete = deletes.every((entry) => entry.action !== undefined);
  const deleteSelected = (): void => {
    const [onlyRow] = selectedRows;
    const name =
      count === 1 && onlyRow !== undefined ? rowTitleText(props.columns, onlyRow, locale, t) : "";
    // An empty name would read 'Delete “”?', so that entry takes the count form.
    const named = name.trim() !== "";
    const [firstDelete] = deletes;
    const authorConfirm =
      firstDelete?.action?.confirm !== undefined
        ? textOf(firstDelete.action.confirm, firstDelete.row)
        : undefined;
    showConfirm(
      named
        ? t("kumiko.list.selection.delete.title.named", { label: name })
        : t(pluralKey("kumiko.list.selection.delete.title", count), { count }),
      authorConfirm ??
        t(
          count === 1
            ? "kumiko.list.selection.delete.body.one"
            : "kumiko.list.selection.delete.body",
        ),
      [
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
    );
  };

  const bulk = props.bulk;
  const appliesToSelection = (action: DataTableBulkAction): boolean =>
    selectedRows.every((row) => bulkActionAppliesTo(action, row));
  const runBulk = (action: DataTableBulkAction): void => {
    end();
    void runBulkAction(action, selectedRows, bulk, reportFailure).catch(reportFailure);
  };
  const overflow: ActionMenuItemSpec[] = (bulk?.actions ?? [])
    .filter(
      (action) =>
        action.style !== "danger" &&
        action.typeToConfirm === undefined &&
        action.confirmText === undefined &&
        appliesToSelection(action),
    )
    .map((action) => ({
      id: action.id,
      label: action.label,
      ...(action.icon !== undefined && { icon: action.icon }),
      onSelect: () => runBulk(action),
    }));

  // A typed confirmation has no native dialog, so such an action is not offered here.
  const toolbarBulk: SelectionToolbarAction[] = (bulk?.actions ?? [])
    .filter((action) => action.typeToConfirm === undefined)
    .map((action) => ({
      id: action.id,
      label: action.label,
      destructive: action.style === "danger",
      disabled: count === 0 || !appliesToSelection(action),
      onPress: () => {
        if (action.confirmText === undefined && action.style !== "danger") {
          runBulk(action);
          return;
        }
        showConfirm(action.confirmTitle ?? action.label, action.confirmText?.(count), [
          { text: t("kumiko.dialog.cancel"), style: "cancel" },
          {
            text: action.confirmLabel ?? action.label,
            style: action.style === "danger" ? "destructive" : "default",
            onPress: () => runBulk(action),
          },
        ]);
      },
    }));
  const anyDelete = props.rows.some((row) => deleteActionOf(menuActions, row) !== undefined);
  const toolbar: readonly SelectionToolbarAction[] = [
    ...toolbarBulk,
    ...(anyDelete
      ? [
          {
            id: "delete",
            label: t("kumiko.actions.delete"),
            destructive: true,
            disabled: count === 0 || !canDelete,
            onPress: deleteSelected,
          },
        ]
      : []),
  ];

  return {
    selection,
    bar: {
      count,
      onEnd: end,
      onDelete: canDelete && count > 0 ? deleteSelected : undefined,
      overflow,
      toolbar,
    },
    start: undefined,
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
