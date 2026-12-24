import type { DashboardListPanel } from "@cosmicdrift/kumiko-framework/ui-types";
import { useContext, useMemo } from "react";
import type { useDrawerAction } from "../../app/action-form-body.tsx";
import { useClientActionRuntime } from "../../app/client-actions.tsx";
import { useNav } from "../../app/nav.tsx";
import { useReturnHost } from "../../app/return-to.tsx";
import { buildProjectionRowActions } from "../../app/row-actions.ts";
import { useUrlDownloader } from "../../app/text-file-saver-context.tsx";
import { useOptionalDispatcher } from "../../context/dispatcher-context.tsx";
import type { Translate } from "../../headless/index.ts";
import type { DataTableRowAction } from "../../index.ts";
import { DashboardQueryContext } from "./dashboard-shared.tsx";

/** The buttons of a list panel's rows; the first one stays a visible button, the rest go into the menu. */
export function useListPanelRowActions(
  panel: DashboardListPanel,
  translate: Translate,
  openDrawer: ReturnType<typeof useDrawerAction>["openDrawer"],
): readonly DataTableRowAction[] | undefined {
  const nav = useNav();
  const host = useReturnHost();
  const dispatcher = useOptionalDispatcher();
  const clientActions = useClientActionRuntime();
  const downloadUrl = useUrlDownloader();
  const { refetchAll } = useContext(DashboardQueryContext);
  const { rowActions } = panel;
  return useMemo(() => {
    const built = buildProjectionRowActions({
      rowActions,
      downloadUrl,
      translate,
      dispatcher,
      nav,
      refetch: refetchAll,
      openDrawer,
      host,
      clientActions,
    });
    return built?.map((action, index) =>
      index === 0 && action.display === undefined ? { ...action, display: "button" } : action,
    );
  }, [
    rowActions,
    downloadUrl,
    translate,
    dispatcher,
    nav,
    refetchAll,
    openDrawer,
    host,
    clientActions,
  ]);
}
