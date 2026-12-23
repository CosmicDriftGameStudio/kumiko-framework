import type {
  FeatureSchema,
  RelatedListToolbarAction,
  RowFieldExtractor,
  ToolbarAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ToolbarActionButton } from "../components/render-list.tsx";
import type { Dispatcher, Translate } from "../headless/index.ts";
import { toolbarButton } from "./action-parts.ts";
import { buildDownloadToolbarAction } from "./download-actions.ts";
import { buildExportCsvToolbarAction, type ExportCsvSource } from "./export-csv-toolbar-action.ts";
import type { NavApi } from "./nav.tsx";
import { navigateWithReturnTo, type ReturnHost } from "./return-to.tsx";
import {
  evalRowExtractor,
  headingValuesFrom,
  refetchAfterWrite,
  stringifyNavParams,
  warnDrawerActionDropped,
} from "./row-actions.ts";
import { navigateTargetAllows } from "./screen-access.ts";
import { successOrThrow } from "./write-failed-error.ts";

type OpenToolbarDrawer = (
  action: ToolbarAction & { readonly kind: "drawer" },
  initialValues?: Readonly<Record<string, unknown>>,
  recordId?: string,
  headingValues?: Readonly<Record<string, unknown>>,
) => void;

type ToolbarTrigger = ToolbarActionButton["onTrigger"];

function extractedParams(
  action: { readonly params?: RowFieldExtractor },
  record: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined {
  return action.params !== undefined && record !== undefined
    ? evalRowExtractor(action.params, record)
    : undefined;
}

// Fail closed: `visible` and `params` are evaluated against the parent record, so without one
// the action stays hidden. (navigate falls back to the implicit parent prefill without params.)
function isToolbarActionHiddenForRecord(
  action: RelatedListToolbarAction,
  record: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (
    action.visible !== undefined &&
    (record === undefined || !evalFieldCondition(action.visible, record))
  ) {
    return true;
  }
  return action.kind !== "navigate" && action.params !== undefined && record === undefined;
}

export type ProjectionToolbarOptions = {
  readonly toolbarActions: readonly RelatedListToolbarAction[] | undefined;
  readonly translate: Translate;
  readonly dispatcher: Dispatcher | undefined;
  readonly nav: NavApi;
  readonly refetch: () => Promise<unknown>;
  /** Omitted callers drop drawer-kind toolbar actions and get a dev warning,
   *  mirroring the rowActions behavior. */
  readonly openDrawer?: OpenToolbarDrawer;
  /** Search params set on the target after a navigate-kind action, e.g. a
   *  relatedList's parent id for create-form prefill. */
  readonly navigatePrefill?: Readonly<Record<string, unknown>>;
  /** The relatedList's parent record — only a relatedList caller has one.
   *  Enables `visible`/`params` (RelatedListToolbarAction), evaluated
   *  against it exactly like header actions/RowAction.visible. Plain
   *  entityList/projectionList toolbars have no record and omit this. */
  readonly record?: Readonly<Record<string, unknown>>;
  readonly host: ReturnHost | undefined;
  /** The list an exportCsv or download action reads. Omitted (dashboard) drops those actions; without `saveTextFile` (relatedList, native) exportCsv is dropped, without `downloadUrl` (native) download is. */
  readonly exportCsv?: ExportCsvSource;
  /** With the user's roles, a navigate action is dropped when the user may not open its target
   *  screen. Omitted (embedded or test hosts without a screen registry) keeps every action. */
  readonly access?: {
    readonly appFeatures: readonly FeatureSchema[];
    readonly userRoles: readonly string[] | undefined;
  };
};

function navigateTrigger(
  action: RelatedListToolbarAction & { readonly kind: "navigate" },
  { access, nav, host, navigatePrefill, record }: ProjectionToolbarOptions,
): ToolbarTrigger | undefined {
  if (
    access !== undefined &&
    !navigateTargetAllows({ screen: action.screen }, access.appFeatures, access.userRoles)
  ) {
    return undefined;
  }
  return () => {
    // Declared `params` replace the caller's implicit prefill (a relatedList's parent id) rather
    // than merging with it, the same rule as in rowActions.
    const prefill = extractedParams(action, record) ?? navigatePrefill;
    const params = {
      ...(prefill !== undefined && stringifyNavParams(prefill)),
      ...(action.tab !== undefined && { tab: action.tab }),
    };
    navigateWithReturnTo(
      nav,
      { screenId: action.screen },
      host,
      Object.keys(params).length > 0 ? params : undefined,
    );
  };
}

function drawerTrigger(
  action: RelatedListToolbarAction & { readonly kind: "drawer" },
  { openDrawer, record }: ProjectionToolbarOptions,
): ToolbarTrigger | undefined {
  if (openDrawer === undefined) {
    warnDrawerActionDropped("toolbarAction", action.id);
    return undefined;
  }
  return () =>
    openDrawer(
      action,
      extractedParams(action, record),
      undefined,
      action.headingFields !== undefined && record !== undefined
        ? headingValuesFrom(action.headingFields, record)
        : undefined,
    );
}

function writeTrigger(
  action: RelatedListToolbarAction & { readonly kind: "writeHandler" },
  { dispatcher, translate, refetch, record }: ProjectionToolbarOptions,
): ToolbarTrigger | undefined {
  if (dispatcher === undefined) return undefined;
  return async () => {
    const payload = { ...action.payload, ...extractedParams(action, record) };
    successOrThrow(await dispatcher.write(action.handler, payload), translate);
    await refetchAfterWrite(refetch);
  };
}

function toolbarButtonFor(
  action: RelatedListToolbarAction,
  options: ProjectionToolbarOptions,
): ToolbarActionButton | undefined {
  const { dispatcher, exportCsv, translate } = options;
  if (action.kind === "exportCsv") {
    if (dispatcher === undefined || exportCsv?.saveTextFile === undefined) return undefined;
    const { listPayload, saveTextFile } = exportCsv;
    return buildExportCsvToolbarAction(action, translate, dispatcher, listPayload, saveTextFile);
  }
  if (action.kind === "download") {
    if (dispatcher === undefined || exportCsv?.downloadUrl === undefined) return undefined;
    const { listPayload, downloadUrl } = exportCsv;
    return buildDownloadToolbarAction(action, translate, dispatcher, listPayload, downloadUrl);
  }
  const trigger =
    action.kind === "navigate"
      ? navigateTrigger(action, options)
      : action.kind === "drawer"
        ? drawerTrigger(action, options)
        : action.kind === "writeHandler"
          ? writeTrigger(action, options)
          : undefined;
  return trigger === undefined ? undefined : toolbarButton(action, translate, trigger);
}

// Shared by entityList, projectionList, and relatedList toolbars so the
// three call sites can't drift apart.
export function buildProjectionToolbarActions(
  options: ProjectionToolbarOptions,
): readonly ToolbarActionButton[] | undefined {
  const { toolbarActions, record } = options;
  if (toolbarActions === undefined) return undefined;
  const out = toolbarActions
    .filter((action) => !isToolbarActionHiddenForRecord(action, record))
    .flatMap((action) => toolbarButtonFor(action, options) ?? []);
  return out.length > 0 ? out : undefined;
}
