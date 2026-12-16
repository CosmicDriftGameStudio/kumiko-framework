import type { ReactNode } from "react";
import type { DataTableExport, DataTableViewOptions } from "../../../data-table-view-types.ts";
import { ExportButton } from "./export-button.tsx";
import { ViewMenu, viewHasMenu } from "./view-menu.tsx";

export function toolbarEndHasContent(
  view: DataTableViewOptions | undefined,
  exportList: DataTableExport | undefined,
  toolbarEnd: ReactNode,
  notice?: ReactNode,
): boolean {
  return (
    notice !== undefined ||
    toolbarEnd !== undefined ||
    viewHasMenu(view) ||
    exportList !== undefined
  );
}

/** Right-hand toolbar group: view menu, export button, then the caller's own end content. */
export function ToolbarEndCluster({
  view,
  columnLabels,
  exportList,
  toolbarEnd,
  notice,
}: {
  readonly view: DataTableViewOptions | undefined;
  readonly columnLabels: ReadonlyMap<string, string>;
  readonly exportList: DataTableExport | undefined;
  readonly toolbarEnd: ReactNode;
  readonly notice?: ReactNode;
}): ReactNode {
  if (!toolbarEndHasContent(view, exportList, toolbarEnd, notice)) return null;
  const showsViewMenu = viewHasMenu(view);
  return (
    <div className="flex flex-wrap items-center gap-2 ml-auto">
      {/* Column picker and export are desktop tools; a phone list shows the cards as they are. */}
      {notice !== undefined && <div role="status">{notice}</div>}
      {showsViewMenu && (
        <div className="max-sm:hidden">
          <ViewMenu view={view} columnLabels={columnLabels} />
        </div>
      )}
      {exportList !== undefined && (
        <div className="max-sm:hidden">
          <ExportButton source={exportList} />
        </div>
      )}
      {toolbarEnd}
    </div>
  );
}
