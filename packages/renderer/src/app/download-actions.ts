import type { ListBulkAction, ToolbarAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { MAX_BULK_SELECTION } from "@cosmicdrift/kumiko-framework/ui-types";
import { resolveActionIcon } from "@cosmicdrift/kumiko-types/action-icon";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { ToolbarActionButton } from "../components/render-list.tsx";
import type { DataTableBulkFormAction } from "../data-table-bulk-types.ts";
import type { Dispatcher, ListRowViewModel, Translate } from "../headless/index.ts";
import { exportCsvPayloadOf } from "./export-csv-toolbar-action.ts";
import { dispatcherErrorText, WriteFailedError } from "./write-failed-error.ts";

/** A browser download needs a DOM; native hosts have none, so their download actions are dropped. */
export function canTriggerDownload(): boolean {
  return typeof document !== "undefined";
}

// The url comes from a query result: only http(s) and same-origin paths may be navigated to.
function isDownloadUrl(url: string): boolean {
  if (url.startsWith("/")) return !url.startsWith("//");
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

function downloadFileOf(data: unknown): { readonly fileName: string; readonly url: string } {
  const fileName = propertyOf(data, "fileName");
  const url = propertyOf(data, "url");
  if (typeof fileName !== "string" || typeof url !== "string" || !isDownloadUrl(url)) {
    throw new Error(
      "download query must return { fileName: string; url: string } with an http(s) url",
    );
  }
  return { fileName, url };
}

function triggerBrowserDownload(fileName: string, url: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

async function runDownloadQuery(
  dispatcher: Dispatcher,
  query: string,
  payload: Record<string, unknown>,
  translate: Translate,
): Promise<void> {
  const result = await dispatcher.query(query, payload);
  if (!result.isSuccess) {
    throw new WriteFailedError(result.error, dispatcherErrorText(result.error, translate));
  }
  const { fileName, url } = downloadFileOf(result.data);
  triggerBrowserDownload(fileName, url);
}

export function buildDownloadToolbarAction(
  action: Extract<ToolbarAction, { readonly kind: "download" }>,
  translate: Translate,
  dispatcher: Dispatcher,
  listPayload: Readonly<Record<string, unknown>>,
): ToolbarActionButton {
  const actionIcon = resolveActionIcon(action.id, action.icon);
  return {
    id: action.id,
    label: translate(action.label),
    ...(action.style !== undefined && { style: action.style }),
    confirmRequired: false,
    icon: actionIcon ?? "download",
    ...(action.disabled === true && { disabled: true as const }),
    onTrigger: () =>
      runDownloadQuery(dispatcher, action.query, exportCsvPayloadOf(listPayload), translate),
  };
}

/** Rejects (the selection bar shows the message) when the query fails or answers without a usable url. */
export function buildBulkDownloadAction(
  bulk: Extract<ListBulkAction, { readonly kind: "download" }>,
  translate: Translate,
  dispatcher: Dispatcher,
): DataTableBulkFormAction {
  return {
    id: bulk.id,
    label: translate(bulk.label),
    icon: bulk.icon ?? "download",
    openForm: (rows: readonly ListRowViewModel[]) =>
      runDownloadQuery(
        dispatcher,
        bulk.query,
        { ids: rows.slice(0, MAX_BULK_SELECTION).map((row) => row.id) },
        translate,
      ),
  };
}
