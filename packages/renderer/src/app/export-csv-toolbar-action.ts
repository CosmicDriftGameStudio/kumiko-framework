import type { ToolbarAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { ToolbarActionButton } from "../components/render-list.tsx";
import type { Dispatcher, Translate } from "../headless/index.ts";
import { toolbarButton } from "./action-parts.ts";
import type { TextFileSaver, UrlDownloader } from "./text-file-saver-context.tsx";
import { successOrThrow } from "./write-failed-error.ts";

/** What an exportCsv toolbar action needs from its list; a toolbar without a list (relatedList, dashboard) passes none and drops the action. */
export type ExportCsvSource = {
  /** The payload the list currently sends to its own query. */
  readonly listPayload: Readonly<Record<string, unknown>>;
  /** Undefined where the platform cannot save a file (native). */
  readonly saveTextFile: TextFileSaver | undefined;
  /** Undefined where the platform cannot download a url (native). */
  readonly downloadUrl: UrlDownloader | undefined;
};

const PAGING_AND_SORT_KEYS = [
  "limit",
  "offset",
  "cursor",
  "before",
  "totalCount",
  "sort",
  "sortDirection",
] as const;

/** The list's filter input without paging and sorting: an export covers the whole filtered selection. */
export function exportCsvPayloadOf(
  listPayload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...listPayload };
  for (const key of PAGING_AND_SORT_KEYS) delete payload[key];
  return payload;
}

function csvFileOf(data: unknown): { readonly fileName: string; readonly csv: string } {
  const fileName = propertyOf(data, "fileName");
  const csv = propertyOf(data, "csv");
  if (typeof fileName !== "string" || typeof csv !== "string") {
    throw new Error("export query must return { fileName: string; csv: string }");
  }
  return { fileName, csv };
}

export function buildExportCsvToolbarAction(
  action: Extract<ToolbarAction, { readonly kind: "exportCsv" }>,
  translate: Translate,
  dispatcher: Dispatcher,
  listPayload: Readonly<Record<string, unknown>>,
  saveTextFile: TextFileSaver,
): ToolbarActionButton {
  return toolbarButton(action, translate, async () => {
    const query = dispatcher.query(action.query, exportCsvPayloadOf(listPayload));
    const { fileName, csv } = csvFileOf(successOrThrow(await query, translate).data);
    saveTextFile(fileName, csv);
  });
}
