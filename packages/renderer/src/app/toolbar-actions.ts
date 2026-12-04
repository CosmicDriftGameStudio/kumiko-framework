import type {
  FeatureSchema,
  RelatedListToolbarAction,
  ToolbarAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { resolveActionIcon } from "@cosmicdrift/kumiko-types/action-icon";
import type { ToolbarActionButton } from "../components/render-list.tsx";
import type { Dispatcher, Translate } from "../headless/index.ts";
import { buildDownloadToolbarAction } from "./download-actions.ts";
import { buildExportCsvToolbarAction, type ExportCsvSource } from "./export-csv-toolbar-action.ts";
import type { NavApi, ScreenTarget } from "./nav.tsx";
import { navigateWithReturnTo, type ReturnHost } from "./return-to.tsx";
import {
  evalRowExtractor,
  headingValuesFrom,
  refetchAfterWrite,
  stringifyNavParams,
  warnDrawerActionDropped,
} from "./row-actions.ts";
import { navigateTargetAllows } from "./screen-access.ts";
import { dispatcherErrorText, WriteFailedError } from "./write-failed-error.ts";

type OpenToolbarDrawer = (
  action: ToolbarAction & { readonly kind: "drawer" },
  initialValues?: Readonly<Record<string, unknown>>,
  recordId?: string,
  headingValues?: Readonly<Record<string, unknown>>,
) => void;

// `true` locks the button here; a query gate only carries the reason, the gate hook locks it while it holds.
function toolbarDisabledProps(action: ToolbarAction, translate: Translate) {
  return {
    ...(action.disabled === true && { disabled: true as const }),
    ...(action.disabled !== undefined &&
      action.disabledReason !== undefined && { disabledReason: translate(action.disabledReason) }),
  };
}

function buildNavigateToolbarAction(
  action: RelatedListToolbarAction & { readonly kind: "navigate" },
  translate: Translate,
  nav: NavApi,
  host: ReturnHost | undefined,
  prefill: Readonly<Record<string, unknown>> | undefined,
  record: Readonly<Record<string, unknown>> | undefined,
): ToolbarActionButton {
  const actionIcon = resolveActionIcon(action.id, action.icon);
  const target: ScreenTarget = { screenId: action.screen };
  return {
    id: action.id,
    label: translate(action.label),
    ...(action.style !== undefined && { style: action.style }),
    confirmRequired: false,
    ...(actionIcon !== undefined && { icon: actionIcon }),
    ...toolbarDisabledProps(action, translate),
    onTrigger: () => {
      // A declared `params` extractor (evaluated against the relatedList's
      // parent record) replaces the caller's implicit prefill (e.g. a
      // relatedList's `{ [parentParam]: parentId }` or, with `parentFilter`
      // set, `{ [parentFilter.field]: parentId }`) rather than merging
      // with it — same "params present → drop the default" rule as
      // rowActions.
      const resolvedParams =
        action.params !== undefined && record !== undefined
          ? evalRowExtractor(action.params, record)
          : prefill;
      const stringifiedParams =
        resolvedParams !== undefined ? stringifyNavParams(resolvedParams) : undefined;
      const params =
        action.tab === undefined ? stringifiedParams : { ...stringifiedParams, tab: action.tab };
      navigateWithReturnTo(nav, target, host, params);
    },
  };
}

function buildDrawerToolbarAction(
  action: RelatedListToolbarAction & { readonly kind: "drawer" },
  translate: Translate,
  openDrawer: OpenToolbarDrawer,
  record: Readonly<Record<string, unknown>> | undefined,
): ToolbarActionButton {
  const actionIcon = resolveActionIcon(action.id, action.icon);
  return {
    id: action.id,
    label: translate(action.label),
    ...(action.style !== undefined && { style: action.style }),
    confirmRequired: false,
    ...(actionIcon !== undefined && { icon: actionIcon }),
    ...toolbarDisabledProps(action, translate),
    onTrigger: () => {
      const initialValues =
        action.params !== undefined && record !== undefined
          ? evalRowExtractor(action.params, record)
          : undefined;
      const headingValues =
        action.headingFields !== undefined && record !== undefined
          ? headingValuesFrom(action.headingFields, record)
          : undefined;
      openDrawer(action, initialValues, undefined, headingValues);
    },
  };
}

function buildWriteHandlerToolbarAction(
  action: RelatedListToolbarAction & { readonly kind: "writeHandler" },
  translate: Translate,
  refetch: () => Promise<unknown>,
  dispatcher: Dispatcher,
  record: Readonly<Record<string, unknown>> | undefined,
): ToolbarActionButton {
  const actionIcon = resolveActionIcon(action.id, action.icon);
  return {
    id: action.id,
    label: translate(action.label),
    ...(action.style !== undefined && { style: action.style }),
    ...(actionIcon !== undefined && { icon: actionIcon }),
    ...(action.confirm !== undefined && { confirm: translate(action.confirm) }),
    ...(action.confirmLabel !== undefined && {
      confirmLabel: translate(action.confirmLabel),
    }),
    ...(action.confirmTitle !== undefined && { confirmTitle: translate(action.confirmTitle) }),
    ...(action.typeToConfirm !== undefined && { typeToConfirm: action.typeToConfirm.value }),
    ...toolbarDisabledProps(action, translate),
    onTrigger: async () => {
      const extracted =
        action.params !== undefined && record !== undefined
          ? evalRowExtractor(action.params, record)
          : undefined;
      const result = await dispatcher.write(action.handler, { ...action.payload, ...extracted });
      if (!result.isSuccess) {
        throw new WriteFailedError(result.error, dispatcherErrorText(result.error, translate));
      }
      await refetchAfterWrite(refetch);
    },
  };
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

function navigateToolbarButtonFor(
  action: RelatedListToolbarAction & { readonly kind: "navigate" },
  options: ProjectionToolbarOptions,
): ToolbarActionButton | undefined {
  const { access, translate, nav, host, navigatePrefill, record } = options;
  if (
    access !== undefined &&
    !navigateTargetAllows({ screen: action.screen }, access.appFeatures, access.userRoles)
  ) {
    return undefined;
  }
  return buildNavigateToolbarAction(action, translate, nav, host, navigatePrefill, record);
}

function drawerToolbarButtonFor(
  action: RelatedListToolbarAction & { readonly kind: "drawer" },
  options: ProjectionToolbarOptions,
): ToolbarActionButton | undefined {
  const { openDrawer, translate, record } = options;
  if (openDrawer === undefined) {
    warnDrawerActionDropped("toolbarAction", action.id);
    return undefined;
  }
  return buildDrawerToolbarAction(action, translate, openDrawer, record);
}

function exportCsvToolbarButtonFor(
  action: Extract<ToolbarAction, { readonly kind: "exportCsv" }>,
  options: ProjectionToolbarOptions,
): ToolbarActionButton | undefined {
  const { dispatcher, exportCsv, translate } = options;
  if (dispatcher === undefined || exportCsv?.saveTextFile === undefined) return undefined;
  return buildExportCsvToolbarAction(
    action,
    translate,
    dispatcher,
    exportCsv.listPayload,
    exportCsv.saveTextFile,
  );
}

function downloadToolbarButtonFor(
  action: Extract<ToolbarAction, { readonly kind: "download" }>,
  options: ProjectionToolbarOptions,
): ToolbarActionButton | undefined {
  const { dispatcher, exportCsv, translate } = options;
  if (dispatcher === undefined || exportCsv?.downloadUrl === undefined) return undefined;
  return buildDownloadToolbarAction(
    action,
    translate,
    dispatcher,
    exportCsv.listPayload,
    exportCsv.downloadUrl,
  );
}

// A writeHandler action is skipped without a dispatcher instead of crashing (same as rowActions).
function toolbarButtonFor(
  action: RelatedListToolbarAction,
  options: ProjectionToolbarOptions,
): ToolbarActionButton | undefined {
  switch (action.kind) {
    case "navigate":
      return navigateToolbarButtonFor(action, options);
    case "drawer":
      return drawerToolbarButtonFor(action, options);
    case "exportCsv":
      return exportCsvToolbarButtonFor(action, options);
    case "download":
      return downloadToolbarButtonFor(action, options);
    case "writeHandler":
      return options.dispatcher === undefined
        ? undefined
        : buildWriteHandlerToolbarAction(
            action,
            options.translate,
            options.refetch,
            options.dispatcher,
            options.record,
          );
  }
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
