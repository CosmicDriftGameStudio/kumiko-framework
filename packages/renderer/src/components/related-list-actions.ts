import { evalFieldCondition, type RowActionDrawer } from "@cosmicdrift/kumiko-framework/ui-types";
import { useMemo, useState } from "react";
import { useAppFeatures } from "../app/app-features-context.tsx";
import { useClientActionRuntime } from "../app/client-actions.tsx";
import type { ErrorNotice } from "../app/error-reference.tsx";
import { useListBulk } from "../app/list-bulk-actions.ts";
import { useNav } from "../app/nav.tsx";
import { buildRecordActions } from "../app/record-actions.ts";
import { navigateWithReturnTo, useReturnHost } from "../app/return-to.tsx";
import {
  buildDefaultEditRowAction,
  buildProjectionRowActions,
  findRowClickAction,
  isRowActionDisabled,
  runDrawerRowAction,
  runProjectionRowNavigate,
} from "../app/row-actions.ts";
import { findEditScreenFor } from "../app/screen-access.ts";
import { useUrlDownloader } from "../app/text-file-saver-context.tsx";
import { buildProjectionToolbarActions } from "../app/toolbar-actions.ts";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import { useUserRoles } from "../context/user-roles-context.tsx";
import { rendererWarn } from "../dev-console.ts";
import type {
  EditRelatedListSectionViewModel,
  ListRowViewModel,
  Translate,
} from "../headless/index.ts";
import { useRelatedListCellEditor } from "./related-list-cell-editor.ts";
import type { useRelatedListTable } from "./related-list-table.ts";

export type OpenRelatedListDrawer = (
  action: RowActionDrawer,
  initialValues: Readonly<Record<string, unknown>> | undefined,
  recordId?: string,
  headingValues?: Readonly<Record<string, unknown>>,
) => void;

// A row-body click target comes from EITHER the legacy `rowClick` field OR
// a `rowActions` entry marked rowClick:true — the boot-validator rejects
// both being set, so this order is just a fallback, not a precedence rule.
function buildRelatedListRowClick(
  section: EditRelatedListSectionViewModel,
  nav: ReturnType<typeof useNav>,
  host: ReturnType<typeof useReturnHost>,
  onOpenDrawer: OpenRelatedListDrawer | undefined,
  rowActionsEnabled: boolean,
): ((row: ListRowViewModel) => void) | undefined {
  const rowClick = section.rowClick;
  if (rowClick !== undefined) {
    return (row) => {
      const id = String(row.values[rowClick.idColumn ?? "id"] ?? "");
      if (id === "") return;
      navigateWithReturnTo(nav, { entity: rowClick.entity, id }, host);
    };
  }
  const rowClickAction = findRowClickAction(section.rowActions);
  if (rowClickAction === undefined) return undefined;
  // rowActionsWhen locks the drawer (write) action, so the click must not bypass it. A navigate
  // click only reads and stays; without a handler the table also stops drawing rows as links.
  if (!rowActionsEnabled && rowClickAction.kind !== "navigate") return undefined;
  return (row) => {
    if (isRowActionDisabled(rowClickAction, row)) return;
    if (rowClickAction.kind === "navigate") {
      runProjectionRowNavigate(nav, rowClickAction, row, host);
    } else if (onOpenDrawer !== undefined) {
      runDrawerRowAction(rowClickAction, onOpenDrawer, row);
    }
  };
}

function useDefaultEditRowAction(rowClick: EditRelatedListSectionViewModel["rowClick"]) {
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  const editScreen = useMemo(() => {
    if (rowClick?.entity === undefined) return undefined;
    return findEditScreenFor(rowClick.entity, appFeatures, userRoles);
  }, [appFeatures, rowClick, userRoles]);
  return useMemo(
    () => buildDefaultEditRowAction(editScreen, rowClick?.idColumn ?? "id"),
    [editScreen, rowClick],
  );
}

// emptyState.action is a RowAction — the same record-bound action shape
// (and evalRowExtractor payload/params evaluation) screen-level and
// section-level actions already use via buildRecordActions, NOT the
// toolbar-action builder (whose `payload` is a literal Record, not a
// RowFieldExtractor — casting a RowAction into it would silently skip the
// declared `pick`/`map` evaluation). "Row" here is the parent record: a
// relatedList's emptyState has no row of its own.
function useEmptyStateActionButton(
  section: EditRelatedListSectionViewModel,
  onOpenDrawer: OpenRelatedListDrawer | undefined,
  {
    record,
    translate,
    nav,
    host,
    dispatcher,
    onWriteSuccess,
    clientActions,
  }: Omit<Parameters<typeof buildRecordActions>[0], "actions" | "openDrawer">,
) {
  return useMemo(() => {
    const action = section.emptyState?.action;
    if (action === undefined) return undefined;
    // Dropped with a dev warning, like a drawer-kind rowAction without onOpenDrawer.
    if (action.kind === "drawer" && onOpenDrawer === undefined) {
      rendererWarn(
        `[kumiko] relatedList emptyState.action "${action.id}" is kind: "drawer" but no onOpenDrawer was supplied — dropped.`,
      );
      return undefined;
    }
    return buildRecordActions({
      actions: [action],
      record,
      translate,
      nav,
      host,
      dispatcher,
      openDrawer: onOpenDrawer ?? (() => {}),
      onWriteSuccess,
      clientActions,
    })?.[0];
  }, [
    section.emptyState,
    record,
    translate,
    nav,
    host,
    dispatcher,
    clientActions,
    onOpenDrawer,
    onWriteSuccess,
  ]);
}

// Same execution path as projectionList's rowActions (kumiko-screen.tsx) — a relatedList row has
// the identical "no guaranteed id field" shape a query-projection row has, so navigate/writeHandler
// dispatch is shared rather than a second implementation.
export function useRelatedListActions({
  section,
  parentId,
  record,
  translate,
  table,
  payload,
  refetch,
  onOpenDrawer,
}: {
  readonly section: EditRelatedListSectionViewModel;
  readonly parentId: string;
  readonly record: Readonly<Record<string, unknown>>;
  readonly translate: Translate;
  readonly table: ReturnType<typeof useRelatedListTable>;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly refetch: () => Promise<void>;
  readonly onOpenDrawer: OpenRelatedListDrawer | undefined;
}) {
  const nav = useNav();
  const host = useReturnHost();
  const dispatcher = useOptionalDispatcher();
  const clientActions = useClientActionRuntime();
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  const downloadUrl = useUrlDownloader();
  const defaultEditRowAction = useDefaultEditRowAction(section.rowClick);
  const rowActionsEnabled =
    section.rowActionsWhen === undefined ||
    evalFieldCondition(section.rowActionsWhen, { ...record });
  const onRowClick = buildRelatedListRowClick(section, nav, host, onOpenDrawer, rowActionsEnabled);
  const [cellEditError, setCellEditError] = useState<ErrorNotice | null>(null);
  const cellEditor = useRelatedListCellEditor({
    columns: section.columns,
    sourceEntity: table.sourceEntity,
    feature: table.listFeatureName,
    entityName: table.listEntityName,
    translate,
    refetch,
    onError: setCellEditError,
  });
  const builtRowActions = useMemo(
    () =>
      buildProjectionRowActions({
        rowActions: section.rowActions,
        downloadUrl,
        translate,
        dispatcher,
        nav,
        refetch,
        openDrawer: onOpenDrawer,
        defaultEditRowAction,
        host,
        clientActions,
      }),
    [
      section.rowActions,
      downloadUrl,
      translate,
      dispatcher,
      clientActions,
      nav,
      refetch,
      onOpenDrawer,
      defaultEditRowAction,
      host,
    ],
  );
  const bulk = useListBulk({
    bulkActions: rowActionsEnabled ? section.bulkActions : undefined,
    rowActions: section.rowActions,
    translate,
    dispatcher,
    reload: refetch,
  });

  // Toolbar actions (e.g. "+ Create" above the tab table) — same schema
  // and dispatch semantics as entityList/projectionList.
  const toolbarActions = useMemo(
    () =>
      buildProjectionToolbarActions({
        toolbarActions: section.toolbarActions,
        translate,
        dispatcher,
        nav,
        refetch,
        navigatePrefill:
          section.parentFilter !== undefined
            ? { [section.parentFilter.field]: parentId }
            : { [section.parentParam ?? "id"]: parentId },
        record,
        host,
        access: { appFeatures, userRoles },
        exportCsv: { listPayload: payload, saveTextFile: undefined, downloadUrl },
        ...(onOpenDrawer !== undefined && {
          openDrawer: onOpenDrawer,
        }),
      }),
    [
      appFeatures,
      userRoles,
      payload,
      downloadUrl,
      section.toolbarActions,
      section.parentParam,
      section.parentFilter,
      parentId,
      record,
      translate,
      dispatcher,
      nav,
      host,
      refetch,
      onOpenDrawer,
    ],
  );
  const emptyStateActionButton = useEmptyStateActionButton(section, onOpenDrawer, {
    record,
    translate,
    nav,
    host,
    dispatcher,
    onWriteSuccess: refetch,
    clientActions,
  });
  return {
    onRowClick,
    rowActions: rowActionsEnabled ? builtRowActions : undefined,
    bulk,
    cellEditor: rowActionsEnabled ? cellEditor : undefined,
    cellEditError,
    toolbarActions,
    emptyStateActionButton,
  };
}
