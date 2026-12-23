import type {
  EntityEditScreenDefinition,
  ListRowAction,
  RowAction,
  RowActionActive,
  RowActionClientAction,
  RowActionDownload,
  RowActionDrawer,
  RowActionNavigate,
  RowActionWriteHandler,
  RowFieldExtractor,
  RowI18nRef,
  TypeToConfirm,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { resolveActionIcon } from "@cosmicdrift/kumiko-types/action-icon";
import { rendererError, rendererWarn } from "../dev-console.ts";
import type { Dispatcher, ListRowViewModel, Translate } from "../headless/index.ts";
import { listFilterSearchParams } from "../hooks/use-list-url-state.ts";
import type { DataTableRowAction } from "../primitives.tsx";
import {
  type ActionNotifier,
  type ClientActionRuntime,
  runClientAction,
} from "./client-actions.tsx";
import { runDownloadQuery } from "./download-actions.ts";
import type { NavApi, ScreenTarget } from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { navigateWithReturnTo, type ReturnHost } from "./return-to.tsx";
import type { UrlDownloader } from "./text-file-saver-context.tsx";
import { dispatcherErrorText, WriteFailedError } from "./write-failed-error.ts";

// entityId is explicit: the edit screen may live in another feature than
// the row source, where the same-feature fallback would miss it.
export function buildDefaultEditRowAction(
  editScreen: EntityEditScreenDefinition | undefined,
  idColumn = "id",
): RowActionNavigate | undefined {
  if (editScreen === undefined) return undefined;
  return {
    kind: "navigate",
    id: "edit",
    label: "kumiko.actions.edit",
    screen: lastSegment(editScreen.id),
    entityId: idColumn,
  };
}

export function evalRowExtractor(
  extractor: RowFieldExtractor,
  row: Record<string, unknown>,
): Record<string, unknown> {
  if ("pick" in extractor) {
    return Object.fromEntries(extractor.pick.map((f) => [f, row[f]]));
  }
  return Object.fromEntries(Object.entries(extractor.map).map(([to, from]) => [to, row[from]]));
}

export function isWriteHandlerRowAction(action: ListRowAction): action is RowActionWriteHandler {
  return action.kind === "writeHandler" || action.kind === undefined;
}

function isPlainDataObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto: object | null = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// Structured field values such as money `{amount, currency}` must survive the URL round-trip as
// JSON; Date & other class instances stay String().
function navParamText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return Array.isArray(value) || isPlainDataObject(value) ? JSON.stringify(value) : String(value);
}

export function stringifyNavParams(params: Record<string, unknown>): Record<string, string | null> {
  return Object.fromEntries(
    Object.entries(params).map(([name, value]) => [name, navParamText(value)]),
  );
}

// Only a screen target has a list to filter; the facet key is namespaced by the target's short screen id.
function navigateFilterParams(
  action: RowActionNavigate,
  values: Readonly<Record<string, unknown>>,
): Record<string, string> | undefined {
  const { filter, screen } = action;
  if (filter === undefined || screen === undefined) return undefined;
  const raw =
    filter.value ?? (filter.valueField === undefined ? undefined : values[filter.valueField]);
  if (raw === null || raw === undefined) return undefined;
  const labelRaw = filter.labelField === undefined ? filter.label : values[filter.labelField];
  return listFilterSearchParams(lastSegment(screen), {
    field: filter.field,
    value: String(raw),
    ...(labelRaw !== null && labelRaw !== undefined && { label: String(labelRaw) }),
  });
}

export function navigateActionSearchParams(
  action: RowActionNavigate,
  values: Readonly<Record<string, unknown>>,
): Record<string, string | null> | undefined {
  const params =
    action.params !== undefined
      ? stringifyNavParams(evalRowExtractor(action.params, values))
      : undefined;
  const filterParams = navigateFilterParams(action, values);
  if (action.tab === undefined && filterParams === undefined) return params;
  return {
    ...params,
    ...filterParams,
    ...(action.tab !== undefined && { tab: action.tab }),
  };
}

export async function refetchAfterWrite(refetch: () => Promise<unknown>): Promise<void> {
  await refetch().catch((err: unknown) => {
    rendererError("kumiko-screen: refetch after write action failed", err);
  });
}

function entityIdFrom(
  action: RowActionNavigate,
  values: Readonly<Record<string, unknown>>,
): string | undefined {
  return action.entityId === undefined ? undefined : String(values[action.entityId] ?? "");
}

export function screenTargetWithId(screenId: string, entityId: string | undefined): ScreenTarget {
  return { screenId, ...(entityId !== undefined && entityId !== "" && { entityId }) };
}

function rowNavigateTarget(
  action: RowActionNavigate,
  values: Readonly<Record<string, unknown>>,
): Parameters<typeof navigateWithReturnTo>[1] | undefined {
  if (action.entity !== undefined) {
    const id = entityIdFrom(action, values) ?? "";
    return id === "" ? undefined : { entity: action.entity, id };
  }
  if (action.screen === undefined) return undefined;
  return screenTargetWithId(action.screen, entityIdFrom(action, values));
}

// Navigate execution for query-driven rows (projectionList, and relatedList
// — both have no guaranteed "id" field, unlike entityList's rows which back
// a real entity). No same-entity row["id"] fallback (see EntityListBody's
// own runNavigate for that variant, which stays separate — entityList's
// fallback needs `screen.entity`, which neither projectionList nor
// relatedList has).
export function runProjectionRowNavigate(
  nav: NavApi,
  action: RowActionNavigate,
  row: ListRowViewModel,
  host: ReturnHost | undefined,
): void {
  const target = rowNavigateTarget(action, row.values);
  // skip: no entityId column on this row, or neither entity nor screen set (the boot-validator rejects that shape).
  if (target === undefined) return;
  navigateWithReturnTo(nav, target, host, navigateActionSearchParams(action, row.values));
}

function rowParamText(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(", ");
  return value === undefined || value === null ? "" : String(value);
}

export function resolveRowText(
  text: string | RowI18nRef,
  translate: Translate,
  values: Readonly<Record<string, unknown>>,
): string {
  if (typeof text === "string") return translate(text);
  const params = Object.fromEntries(
    Object.entries(text.params).map(([name, field]) => [name, rowParamText(values[field])]),
  );
  return translate(text.key, params);
}

// A plain key is translated once; a key with row params needs the row, so it becomes a function of it.
function rowText(
  text: string | RowI18nRef,
  translate: Translate,
): string | ((row: ListRowViewModel) => string) {
  return typeof text === "string"
    ? translate(text)
    : (row: ListRowViewModel) => resolveRowText(text, translate, row.values);
}

export function isRowActionDisabled(
  action: Pick<RowAction, "disabled">,
  row: ListRowViewModel,
): boolean {
  return action.disabled !== undefined && evalFieldCondition(action.disabled, row.values);
}

export function rowDisabledPredicate(
  action: Pick<ListRowAction, "disabled" | "disabledReason">,
  translate: Translate,
): {
  readonly isDisabled?: (row: ListRowViewModel) => boolean;
  readonly disabledReason?: string | ((row: ListRowViewModel) => string);
} {
  if (action.disabled === undefined) return {};
  return {
    isDisabled: (row: ListRowViewModel) => isRowActionDisabled(action, row),
    ...(action.disabledReason !== undefined && {
      disabledReason: rowText(action.disabledReason, translate),
    }),
  };
}

export function typeToConfirmText(
  spec: TypeToConfirm,
  values: Readonly<Record<string, unknown>>,
): string {
  return "field" in spec ? String(values[spec.field] ?? "") : spec.value;
}

export function rowTypeToConfirm(spec: TypeToConfirm | undefined): {
  readonly typeToConfirm?: (row: ListRowViewModel) => string;
} {
  if (spec === undefined) return {};
  return { typeToConfirm: (row: ListRowViewModel) => typeToConfirmText(spec, row.values) };
}

export function rowActivePredicate(active: RowActionActive | undefined): {
  readonly isActive?: (row: ListRowViewModel) => boolean;
  readonly activeStyle?: "danger";
} {
  if (active === undefined) return {};
  return {
    isActive: (row: ListRowViewModel) => evalFieldCondition(active.when, row.values),
    ...(active.style !== undefined && { activeStyle: active.style }),
  };
}

function navigationRowActionBase(
  action: RowActionNavigate | RowActionDrawer,
  translate: Translate,
) {
  const actionIcon = resolveActionIcon(action.id, action.icon);
  return {
    id: action.id,
    label: resolveRowText(action.label, translate, {}),
    ...(action.style !== undefined && { style: action.style }),
    ...(action.display !== undefined && { display: action.display }),
    confirmRequired: false as const,
    ...(action.rowClick === true && { rowClick: true as const }),
    ...(action.inMenu !== undefined && { inMenu: action.inMenu }),
    ...(actionIcon !== undefined && { icon: actionIcon }),
  };
}

function rowVisibility(visible: RowAction["visible"]): Pick<DataTableRowAction, "isVisible"> {
  if (visible === undefined) return {};
  return { isVisible: (row: ListRowViewModel) => evalFieldCondition(visible, row.values) };
}

function buildNavigateRowAction(
  action: RowActionNavigate,
  translate: Translate,
  nav: NavApi,
  host: ReturnHost | undefined,
): DataTableRowAction {
  return {
    ...navigationRowActionBase(action, translate),
    onTrigger: (row: ListRowViewModel) => runProjectionRowNavigate(nav, action, row, host),
    ...rowVisibility(action.visible),
    ...rowDisabledPredicate(action, translate),
  };
}

export type OpenDrawer = (
  action: RowActionDrawer,
  initialValues: Readonly<Record<string, unknown>> | undefined,
  recordId?: string,
  headingValues?: Readonly<Record<string, unknown>>,
) => void;

// Only feeds the drawer heading; a missing value becomes "" so no "undefined" or raw
// "{name}" ever shows.
export function headingValuesFrom(
  headingFields: readonly string[],
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(headingFields.map((field) => [field, values[field] ?? ""]));
}

export function headingValuesOf(
  action: RowActionDrawer,
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> | undefined {
  return action.headingFields === undefined
    ? undefined
    : headingValuesFrom(action.headingFields, values);
}

// Dedupes the "openDrawer not wired" warning per action id, since the
// builders re-run inside a useMemo on every dep change.
const warnedDrawerActionIds = new Set<string>();

/** @internal test-only */
export function resetDrawerActionWarningsForTests(): void {
  warnedDrawerActionIds.clear();
}

export function warnDrawerActionDropped(
  actionKind: "rowAction" | "toolbarAction",
  actionId: string,
): void {
  const key = `${actionKind}:${actionId}`;
  // skip: already warned for this id — suppresses the repeat, not the warning itself.
  if (warnedDrawerActionIds.has(key)) return;
  warnedDrawerActionIds.add(key);
  rendererWarn(
    `[kumiko] ${actionKind} "${actionId}" is kind:"drawer", but the host did not wire openDrawer (RelatedListSection: pass onOpenDrawer) — it will not render.`,
  );
}

export function runDrawerRowAction(
  action: RowActionDrawer,
  openDrawer: OpenDrawer,
  row: ListRowViewModel,
): void {
  openDrawer(
    action,
    action.params !== undefined ? evalRowExtractor(action.params, row.values) : undefined,
    row.id !== "" ? row.id : undefined,
    headingValuesOf(action, row.values),
  );
}

/** The action that claims the row-body click (`rowClick: true`); the boot
 *  validator allows at most one per list. */
export function findRowClickAction(
  rowActions: readonly ListRowAction[] | undefined,
): RowActionNavigate | RowActionDrawer | undefined {
  return rowActions?.find(
    (a): a is RowActionNavigate | RowActionDrawer =>
      (a.kind === "navigate" || a.kind === "drawer") && a.rowClick === true,
  );
}

export function buildDrawerRowAction(
  action: RowActionDrawer,
  translate: Translate,
  openDrawer: OpenDrawer,
): DataTableRowAction {
  return {
    ...navigationRowActionBase(action, translate),
    onTrigger: (row: ListRowViewModel) => runDrawerRowAction(action, openDrawer, row),
    ...rowVisibility(action.visible),
    ...rowDisabledPredicate(action, translate),
    ...rowActivePredicate(action.active),
  };
}

// Prepends defaultEditRowAction unless a declared action already claims id
// "edit" — declared wins.
function mergeDefaultEditAction(
  rowActions: readonly ListRowAction[] | undefined,
  defaultEditRowAction: RowActionNavigate | undefined,
): readonly ListRowAction[] {
  const declaredHasEdit = rowActions?.some((a) => a.id === "edit") === true;
  return defaultEditRowAction !== undefined && !declaredHasEdit
    ? [defaultEditRowAction, ...(rowActions ?? [])]
    : (rowActions ?? []);
}

export function actionPayload(
  extractor: RowFieldExtractor | undefined,
  values: Readonly<Record<string, unknown>>,
  defaultId: unknown,
): Readonly<Record<string, unknown>> {
  return extractor !== undefined ? evalRowExtractor(extractor, values) : { id: defaultId };
}

/** The one server write of a writeHandler row action for one row. */
export function writeRowAction(
  action: RowActionWriteHandler,
  row: ListRowViewModel,
  dispatcher: Dispatcher,
): ReturnType<Dispatcher["write"]> {
  return dispatcher.write(
    action.handler,
    actionPayload(action.payload, row.values, row.values["id"]),
  );
}

function confirmableRowAction(
  action: RowActionWriteHandler | RowActionClientAction,
  translate: Translate,
) {
  return {
    id: action.id,
    label: resolveRowText(action.label, translate, {}),
    ...(action.style !== undefined && { style: action.style }),
    ...(action.display !== undefined && { display: action.display }),
    icon: resolveActionIcon(action.id, action.icon),
    ...(action.confirm !== undefined && { confirm: rowText(action.confirm, translate) }),
    ...(action.confirmLabel !== undefined && { confirmLabel: translate(action.confirmLabel) }),
    ...(action.confirmTitle !== undefined && {
      confirmTitle: rowText(action.confirmTitle, translate),
    }),
  };
}

export function buildWriteHandlerRowAction(
  action: RowActionWriteHandler,
  translate: Translate,
  refetch: () => Promise<unknown>,
  dispatcher: Dispatcher,
  notify?: ActionNotifier,
): DataTableRowAction {
  return {
    ...confirmableRowAction(action, translate),
    onTrigger: async (row: ListRowViewModel) => {
      const result = await writeRowAction(action, row, dispatcher);
      // write() does not throw: an unthrown failure would close the confirm dialog silently.
      if (!result.isSuccess) {
        throw new WriteFailedError(result.error, dispatcherErrorText(result.error, translate));
      }
      if (action.successMessage !== undefined) {
        // The row is read after the write, so a placeholder still gets the values the row had when it was clicked.
        notify?.({
          tone: "success",
          text: resolveRowText(action.successMessage, translate, row.values),
        });
      }
      await refetchAfterWrite(refetch);
    },
    ...rowVisibility(action.visible),
    ...rowDisabledPredicate(action, translate),
    ...rowTypeToConfirm(action.typeToConfirm),
    ...rowActivePredicate(action.active),
  };
}

export function buildClientActionRowAction(
  action: RowActionClientAction,
  translate: Translate,
  runtime: ClientActionRuntime | undefined,
  refetch: () => Promise<unknown>,
): DataTableRowAction {
  return {
    ...confirmableRowAction(action, translate),
    onTrigger: async (row: ListRowViewModel) => {
      const succeeded = await runClientAction({
        action,
        payload: actionPayload(action.payload, row.values, row.values["id"]),
        runtime,
        translate,
      });
      if (succeeded) await refetchAfterWrite(refetch);
    },
    ...rowVisibility(action.visible),
    ...rowDisabledPredicate(action, translate),
    ...rowTypeToConfirm(action.typeToConfirm),
  };
}

/** A list row's download: the same query contract as a bulk download, with the row's id as the only selected id. A failure rejects, so the row-action trigger toasts it. */
export function buildDownloadRowAction(
  action: RowActionDownload,
  translate: Translate,
  dispatcher: Dispatcher,
  downloadUrl: UrlDownloader,
): DataTableRowAction {
  return {
    id: action.id,
    label: resolveRowText(action.label, translate, {}),
    ...(action.style !== undefined && { style: action.style }),
    ...(action.display !== undefined && { display: action.display }),
    icon: resolveActionIcon(action.id, action.icon) ?? "download",
    onTrigger: (row: ListRowViewModel) =>
      runDownloadQuery(
        dispatcher,
        action.query,
        action.payload !== undefined
          ? evalRowExtractor(action.payload, row.values)
          : { ids: [row.id] },
        translate,
        downloadUrl,
      ),
    ...rowVisibility(action.visible),
    ...rowDisabledPredicate(action, translate),
  };
}

type ProjectionRowActionsOptions = {
  readonly rowActions: readonly ListRowAction[] | undefined;
  /** Saves a download row action's file; without it (native) download actions are dropped. */
  readonly downloadUrl?: UrlDownloader;
  readonly translate: Translate;
  readonly dispatcher: Dispatcher | undefined;
  readonly nav: NavApi;
  readonly refetch: () => Promise<unknown>;
  /** Opens the drawer-kind action's target actionForm, prefilled from the
   *  clicked row. Omitted callers (e.g. RelatedListSection embedded directly
   *  without onOpenDrawer) drop drawer actions and get a dev warning —
   *  mirrors the `dispatcher === undefined` skip for writeHandler. */
  readonly openDrawer?: OpenDrawer;
  /** Prepended unless a declared action already has id "edit" — declared wins. */
  readonly defaultEditRowAction?: RowActionNavigate;
  readonly host: ReturnHost | undefined;
  readonly clientActions?: ClientActionRuntime;
};

function buildProjectionRowAction(
  action: ListRowAction,
  options: ProjectionRowActionsOptions,
): DataTableRowAction | undefined {
  const { translate, dispatcher, refetch, openDrawer, clientActions, downloadUrl } = options;
  if (action.kind === "navigate") {
    return buildNavigateRowAction(action, translate, options.nav, options.host);
  }
  if (action.kind === "drawer") {
    if (openDrawer !== undefined) return buildDrawerRowAction(action, translate, openDrawer);
    warnDrawerActionDropped("rowAction", action.id);
    return undefined;
  }
  if (action.kind === "clientAction") {
    return buildClientActionRowAction(action, translate, clientActions, refetch);
  }
  if (action.kind === "download") {
    if (dispatcher === undefined || downloadUrl === undefined) return undefined;
    return buildDownloadRowAction(action, translate, dispatcher, downloadUrl);
  }
  // writeHandler (default-kind) — a swallowed failure result must become a
  // thrown error (fw prod-bug 2026-06-07), same as every other write path.
  if (dispatcher === undefined) return undefined;
  return buildWriteHandlerRowAction(action, translate, refetch, dispatcher, clientActions?.notify);
}

// Builds the DataTable-ready row-action set for a query-driven row source
// (projectionList, relatedList) — navigate dispatches through
// runProjectionRowNavigate, writeHandler dispatches through the shared
// Dispatcher and refetches `refetch` on success. Single implementation so
// projectionList's rowActions and a projectionDetail relatedList section's
// rowActions can't drift apart (fw editable-detail-screens).
export function buildProjectionRowActions(
  options: ProjectionRowActionsOptions,
): readonly DataTableRowAction[] | undefined {
  const built = mergeDefaultEditAction(options.rowActions, options.defaultEditRowAction).flatMap(
    (action) => buildProjectionRowAction(action, options) ?? [],
  );
  return built.length > 0 ? built : undefined;
}
