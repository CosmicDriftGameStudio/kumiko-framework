import { createContext, useContext, useEffect } from "react";
import type { ProjectionToolbarOptions } from "./toolbar-actions.ts";

export type DroppedToolbarActionKind = "export" | "download";

/** Set by a platform that wants to know when a toolbar action is dropped for lack of a file saver (native). */
export const DroppedToolbarActionContext = createContext<
  ((kind: DroppedToolbarActionKind) => void) | undefined
>(undefined);

export function useReportDroppedToolbarActions(
  toolbarActions: ProjectionToolbarOptions["toolbarActions"],
  savers: { readonly saveTextFile: unknown; readonly downloadUrl: unknown },
): void {
  const report = useContext(DroppedToolbarActionContext);
  const dropsExport =
    savers.saveTextFile === undefined && (toolbarActions ?? []).some((a) => a.kind === "exportCsv");
  const dropsDownload =
    savers.downloadUrl === undefined && (toolbarActions ?? []).some((a) => a.kind === "download");
  useEffect(() => {
    if (report === undefined) return;
    if (dropsExport) report("export");
    if (dropsDownload) report("download");
  }, [report, dropsExport, dropsDownload]);
}
