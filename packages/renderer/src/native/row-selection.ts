import { createContext, useCallback, useEffect, useState } from "react";
import { BackHandler, Platform } from "react-native";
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
import { showNativeConfirm } from "./confirm.ts";
import { rowTitleText, type Translate } from "./data-table-text.ts";
import type { HeaderSelectionSpec } from "./header-bridge.ts";
import {
  confirmsInOwnForm,
  DELETE_ACTION_ID,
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
  return offeredActions(menuActions, row).find(
    (action) => isDeleteAction(action) && action.isDisabled?.(row) !== true,
  );
}

function someRowDeletes(
  menuActions: readonly DataTableRowAction[] | undefined,
  rows: readonly ListRowViewModel[],
): boolean {
  return rows.some((row) => deleteActionOf(menuActions, row) !== undefined);
}

type SelectedDelete = {
  readonly row: ListRowViewModel;
  readonly action: DataTableRowAction | undefined;
};

function deleteWordsOf(deletes: readonly SelectedDelete[]): ReadonlySet<string | undefined> {
  return new Set(deletes.map(({ row, action }) => action?.typeToConfirm?.(row)));
}

function opensOwnForm({ action }: SelectedDelete): boolean {
  return action !== undefined && confirmsInOwnForm(action);
}

// One word has to stand for the whole selection, so rows asking for different words cannot be deleted together.
function canDeleteTogether(deletes: readonly SelectedDelete[]): boolean {
  // A form asks about one row.
  if (deletes.length > 1 && deletes.some(opensOwnForm)) return false;
  return deletes.every(({ action }) => action !== undefined) && deleteWordsOf(deletes).size <= 1;
}

function confirmDelete(
  deletes: readonly SelectedDelete[],
  name: string,
  t: Translate,
  onConfirm: () => void,
): void {
  const count = deletes.length;
  const [first] = deletes;
  const [typeToConfirm] = deleteWordsOf(deletes);
  const authorConfirm =
    first?.action?.confirm === undefined ? undefined : textOf(first.action.confirm, first.row);
  // An empty name would read 'Delete “”?', so that entry takes the count form.
  const named = name.trim() !== "";
  showNativeConfirm(
    {
      title: named
        ? t("kumiko.list.selection.delete.title.named", { label: name })
        : t(pluralKey("kumiko.list.selection.delete.title", count), { count }),
      message:
        authorConfirm ??
        t(
          count === 1
            ? "kumiko.list.selection.delete.body.one"
            : "kumiko.list.selection.delete.body",
        ),
      confirmLabel: t("kumiko.actions.delete"),
      destructive: true,
      typeToConfirm,
      onConfirm,
    },
    t,
  );
}

function confirmBulk(
  action: DataTableBulkAction,
  count: number,
  t: Translate,
  run: () => void,
): void {
  if (
    action.confirmText === undefined &&
    action.style !== "danger" &&
    action.typeToConfirm === undefined
  ) {
    run();
    return;
  }
  showNativeConfirm(
    {
      title: action.confirmTitle ?? action.label,
      message: action.confirmText?.(count),
      confirmLabel: action.confirmLabel ?? action.label,
      destructive: action.style === "danger",
      typeToConfirm: action.typeToConfirm,
      onConfirm: run,
    },
    t,
  );
}

type BulkEntries = {
  readonly overflow: readonly ActionMenuItemSpec[];
  readonly toolbar: readonly SelectionToolbarAction[];
  /** The list declares "delete" for the whole selection, which replaces the rows' own delete. */
  readonly hasDelete: boolean;
  readonly onDelete: (() => void) | undefined;
};

function bulkEntriesOf(
  actions: readonly DataTableBulkAction[],
  selectedRows: readonly ListRowViewModel[],
  trigger: (action: DataTableBulkAction) => void,
): BulkEntries {
  const applies = (action: DataTableBulkAction): boolean =>
    selectedRows.every((row) => bulkActionAppliesTo(action, row));
  const bulkDelete = actions.find((action) => action.id === DELETE_ACTION_ID);
  return {
    overflow: actions
      .filter((action) => action !== bulkDelete && applies(action))
      .map((action) => ({
        id: action.id,
        label: action.label,
        ...(action.icon !== undefined && { icon: action.icon }),
        onSelect: () => trigger(action),
      })),
    toolbar: actions.map((action) => ({
      id: action.id,
      label: action.label,
      destructive: action.style === "danger",
      disabled: selectedRows.length === 0 || !applies(action),
      onPress: () => trigger(action),
    })),
    hasDelete: bulkDelete !== undefined,
    onDelete:
      bulkDelete !== undefined && selectedRows.length > 0 && applies(bulkDelete)
        ? () => trigger(bulkDelete)
        : undefined,
  };
}

function hasSelectableRow(
  { rows, bulk }: DataTableProps,
  menuActions: readonly DataTableRowAction[] | undefined,
): boolean {
  return (
    someRowDeletes(menuActions, rows) ||
    rows.some((row) => (bulk?.actions ?? []).some((action) => bulkActionAppliesTo(action, row)))
  );
}

/** The one delete of the selection: the bulk one where the list declares it, else the rows' own. */
function deleteOfferOf(
  ofBulk: BulkEntries,
  rowDelete: {
    readonly offered: boolean;
    readonly label: string;
    /** Absent while the chosen rows cannot be deleted together. */
    readonly run: (() => void) | undefined;
  },
): Pick<SelectionBarModel, "onDelete" | "toolbar"> {
  if (ofBulk.hasDelete) return { onDelete: ofBulk.onDelete, toolbar: ofBulk.toolbar };
  if (!rowDelete.offered) return { onDelete: undefined, toolbar: ofBulk.toolbar };
  const { label, run } = rowDelete;
  return {
    onDelete: run,
    toolbar: [
      ...ofBulk.toolbar,
      {
        id: DELETE_ACTION_ID,
        label,
        destructive: true,
        disabled: run === undefined,
        onPress: () => run?.(),
      },
    ],
  };
}

/** Which rows are chosen. Android selects as long as a row is chosen and ends with the back button; iOS while its mode is on. */
function useSelectedRows(rows: readonly ListRowViewModel[], android: boolean) {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const selectedRows = rows.filter((row) => ids.has(row.id));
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
  return { selectedRows, active, editing, end, start, toggle };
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
  const { selectedRows, active, editing, end, start, toggle } = useSelectedRows(
    props.rows,
    android,
  );
  if (!android && !ios) return { selection: undefined, bar: undefined, start: undefined };
  // Rows see only ids that still exist: a vanished selected row must not leave the others in selecting mode without a bar.
  const selection: RowSelection = {
    selecting: active,
    selectedIds: new Set(selectedRows.map((row) => row.id)),
    toggle,
  };
  const { menuActions } = resolveRowActions(props);
  const canStart = ios && !editing && hasSelectableRow(props, menuActions);
  if (!active) return { selection, bar: undefined, start: canStart ? start : undefined };

  const count = selectedRows.length;
  const deletes = selectedRows.map((row) => ({ row, action: deleteActionOf(menuActions, row) }));
  const canDelete = canDeleteTogether(deletes);
  const runDeletes = (): void => {
    for (const { row, action } of deletes) {
      if (action !== undefined) runRowAction(action, row, reportFailure, undefined);
    }
    end();
  };
  const deleteSelected = (): void => {
    if (deletes.some(opensOwnForm)) {
      runDeletes();
      return;
    }
    const [onlyRow] = selectedRows;
    const name =
      count === 1 && onlyRow !== undefined ? rowTitleText(props.columns, onlyRow, locale, t) : "";
    confirmDelete(deletes, name, t, runDeletes);
  };

  const bulk = props.bulk;
  const runBulk = (action: DataTableBulkAction): void => {
    end();
    void runBulkAction(action, selectedRows, bulk, reportFailure).catch(reportFailure);
  };
  // Both platforms start a bulk action here, so one that asks first asks the same way.
  const ofBulk = bulkEntriesOf(bulk?.actions ?? [], selectedRows, (action) =>
    confirmBulk(action, count, t, () => runBulk(action)),
  );
  const offer = deleteOfferOf(ofBulk, {
    offered: someRowDeletes(menuActions, props.rows),
    label: t("kumiko.actions.delete"),
    run: canDelete && count > 0 ? deleteSelected : undefined,
  });

  return {
    selection,
    bar: {
      count,
      onEnd: end,
      onDelete: offer.onDelete,
      overflow: ofBulk.overflow,
      toolbar: offer.toolbar,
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
