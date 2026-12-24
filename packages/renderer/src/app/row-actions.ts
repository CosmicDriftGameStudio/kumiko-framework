import type {
  EntityEditScreenDefinition,
  ListRowAction,
  RowAction,
  RowActionActive,
  RowActionDownload,
  RowActionDrawer,
  RowActionNavigate,
  RowActionWriteHandler,
  RowFieldExtractor,
  RowI18nRef,
  TypeToConfirm,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { rendererError, rendererWarn } from "../dev-console.ts";
import type { Dispatcher, ListRowViewModel, Translate } from "../headless/index.ts";
import { listFilterSearchParams } from "../hooks/use-list-url-state.ts";
import type { DataTableRowAction } from "../primitives.tsx";
import {
  actionConfirm,
  actionFace,
  actionIconOf,
  isConfirmableAction,
  resolveRowText,
} from "./action-parts.ts";
import { type ClientActionRuntime, runClientAction } from "./client-actions.tsx";
import { runDownloadQuery } from "./download-actions.ts";
import type { NavApi, ScreenTarget } from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { navigateWithReturnTo, type ReturnHost } from "./return-to.tsx";
import type { UrlDownloader } from "./text-file-saver-context.tsx";
import { successOrThrow } from "./write-failed-error.ts";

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

function rowVisibility(visible: RowAction["visible"]): Pick<DataTableRowAction, "isVisible"> {
  if (visible === undefined) return {};
  return { isVisible: (row: ListRowViewModel) => evalFieldCondition(visible, row.values) };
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

export type RowActionBuild = {
  readonly translate: Translate;
  readonly refetch: () => Promise<unknown>;
  /** Without it writeHandler and download actions are dropped. */
  readonly dispatcher: Dispatcher | undefined;
  /** How a navigate action leaves the list; the default record id differs per list kind. */
  readonly navigate: (action: RowActionNavigate, row: ListRowViewModel) => void;
  /** Opens the drawer-kind action's target actionForm, prefilled from the clicked row. Omitted
   *  callers (a RelatedListSection without onOpenDrawer) drop drawer actions and get a dev warning. */
  readonly openDrawer?: OpenDrawer;
  readonly clientActions?: ClientActionRuntime;
  /** Saves a download row action's file; without it (native) download actions are dropped. */
  readonly downloadUrl?: UrlDownloader;
};

function writeTrigger(
  action: RowActionWriteHandler,
  dispatcher: Dispatcher,
  { translate, refetch, clientActions }: RowActionBuild,
): DataTableRowAction["onTrigger"] {
  return async (row) => {
    successOrThrow(await writeRowAction(action, row, dispatcher), translate);
    if (action.successMessage !== undefined) {
      // The row is read after the write, so a placeholder still gets the values the row had when it was clicked.
      clientActions?.notify?.({
        tone: "success",
        text: resolveRowText(action.successMessage, translate, row.values),
      });
    }
    await refetchAfterWrite(refetch);
  };
}

// A download sends the same payload as a bulk download, with the row's id as the only selected id.
function downloadPayload(action: RowActionDownload, row: ListRowViewModel) {
  return action.payload === undefined
    ? { ids: [row.id] }
    : evalRowExtractor(action.payload, row.values);
}

function rowTrigger(
  action: ListRowAction,
  build: RowActionBuild,
): DataTableRowAction["onTrigger"] | undefined {
  const { translate, refetch, dispatcher, navigate, openDrawer, clientActions, downloadUrl } =
    build;
  switch (action.kind) {
    case "navigate":
      return (row) => navigate(action, row);
    case "drawer":
      if (openDrawer !== undefined) return (row) => runDrawerRowAction(action, openDrawer, row);
      warnDrawerActionDropped("rowAction", action.id);
      return undefined;
    case "clientAction":
      return async (row) => {
        const payload = actionPayload(action.payload, row.values, row.values["id"]);
        const succeeded = await runClientAction({
          action,
          payload,
          runtime: clientActions,
          translate,
        });
        if (succeeded) await refetchAfterWrite(refetch);
      };
    case "download":
      if (dispatcher === undefined || downloadUrl === undefined) return undefined;
      return (row) =>
        runDownloadQuery(
          dispatcher,
          action.query,
          downloadPayload(action, row),
          translate,
          downloadUrl,
        );
    default:
      return dispatcher === undefined ? undefined : writeTrigger(action, dispatcher, build);
  }
}

export function buildRowAction(
  action: ListRowAction,
  build: RowActionBuild,
): DataTableRowAction | undefined {
  const onTrigger = rowTrigger(action, build);
  if (onTrigger === undefined) return undefined;
  const { translate } = build;
  const opensRecord = action.kind === "navigate" || action.kind === "drawer";
  return {
    ...actionFace(action, resolveRowText(action.label, translate, {}), actionIconOf(action)),
    ...(isConfirmableAction(action) && {
      ...actionConfirm(action, translate, (text) => rowText(text, translate)),
      ...rowTypeToConfirm(action.typeToConfirm),
    }),
    ...(opensRecord && action.rowClick === true && { rowClick: true as const }),
    ...(opensRecord && action.inMenu !== undefined && { inMenu: action.inMenu }),
    onTrigger,
    ...(action.kind === "drawer" && { opensDrawer: true }),
    ...rowVisibility(action.visible),
    ...rowDisabledPredicate(action, translate),
    ...("active" in action && rowActivePredicate(action.active)),
  };
}

export type RowActionsOptions = RowActionBuild & {
  readonly rowActions: readonly ListRowAction[] | undefined;
  /** Prepended unless a declared action already has id "edit" — declared wins. */
  readonly defaultEditRowAction?: RowActionNavigate;
};

export function buildRowActions(
  options: RowActionsOptions,
): readonly DataTableRowAction[] | undefined {
  const built = mergeDefaultEditAction(options.rowActions, options.defaultEditRowAction).flatMap(
    (action) => buildRowAction(action, options) ?? [],
  );
  return built.length > 0 ? built : undefined;
}

/** The row actions of a query-driven list (projectionList, relatedList). */
export function buildProjectionRowActions({
  nav,
  host,
  ...options
}: Omit<RowActionsOptions, "navigate"> & {
  readonly nav: NavApi;
  readonly host: ReturnHost | undefined;
}): readonly DataTableRowAction[] | undefined {
  return buildRowActions({
    ...options,
    navigate: (action, row) => runProjectionRowNavigate(nav, action, row, host),
  });
}
