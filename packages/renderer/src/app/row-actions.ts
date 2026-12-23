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
import type { IconKey } from "@cosmicdrift/kumiko-types/nav-icon";
import type { RenderEditAction } from "../components/render-edit-types.ts";
import {
  FOOTER_WRITE_FORM_DIRTY_KEY,
  type WriteFormRegistry,
} from "../components/write-form-registry.ts";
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto: object | null = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function stringifyNavParams(params: Record<string, unknown>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(params)) {
    // Structured field values such as money `{amount, currency}` must survive
    // the URL round-trip as JSON; Date & other class instances stay String().
    out[k] =
      v === null || v === undefined
        ? null
        : Array.isArray(v) || isPlainObject(v)
          ? JSON.stringify(v)
          : String(v);
  }
  return out;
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
  if (action.entity !== undefined) {
    const id = action.entityId !== undefined ? String(row.values[action.entityId] ?? "") : "";
    // skip: no entityId column on this row — nothing to navigate to.
    if (id === "") return;
    const params = navigateActionSearchParams(action, row.values);
    navigateWithReturnTo(nav, { entity: action.entity, id }, host, params);
  } else if (action.screen !== undefined) {
    const entityId =
      action.entityId !== undefined ? String(row.values[action.entityId] ?? "") : undefined;
    const target: ScreenTarget = {
      screenId: action.screen,
      ...(entityId !== undefined && entityId !== "" && { entityId }),
    };
    const params = navigateActionSearchParams(action, row.values);
    navigateWithReturnTo(nav, target, host, params);
  }
  // skip: neither entity nor screen set — the boot-validator rejects this
  // shape (resolveRowActionNavigateTarget), so this only guards types.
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

function typeToConfirmText(spec: TypeToConfirm, values: Readonly<Record<string, unknown>>): string {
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

function recordActionDisabled(
  action: RowAction | RowActionDownload,
  record: Readonly<Record<string, unknown>>,
  translate: Translate,
): { readonly disabled?: true; readonly disabledReason?: string } {
  if (action.disabled === undefined || !evalFieldCondition(action.disabled, record)) return {};
  return {
    disabled: true,
    ...(action.disabledReason !== undefined && {
      disabledReason: resolveRowText(action.disabledReason, translate, record),
    }),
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

type OpenDrawer = (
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

function headingValuesOf(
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

/** The one server write of a writeHandler row action for one row. */
export function writeRowAction(
  action: RowActionWriteHandler,
  row: ListRowViewModel,
  dispatcher: Dispatcher,
): ReturnType<Dispatcher["write"]> {
  const payload =
    action.payload !== undefined
      ? evalRowExtractor(action.payload, row.values)
      : { id: row.values["id"] };
  return dispatcher.write(action.handler, payload);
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

function clientActionPayload(
  action: RowActionClientAction,
  values: Readonly<Record<string, unknown>>,
  defaultId: unknown,
): Readonly<Record<string, unknown>> {
  return action.payload !== undefined
    ? evalRowExtractor(action.payload, values)
    : { id: defaultId };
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
        payload: clientActionPayload(action, row.values, row.values["id"]),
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

// Builds the DataTable-ready row-action set for a query-driven row source
// (projectionList, relatedList) — navigate dispatches through
// runProjectionRowNavigate, writeHandler dispatches through the shared
// Dispatcher and refetches `refetch` on success. Single implementation so
// projectionList's rowActions and a projectionDetail relatedList section's
// rowActions can't drift apart (fw editable-detail-screens).
export function buildProjectionRowActions(options: {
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
   *  mirrors the `dispatcher === undefined` skip below for writeHandler. */
  readonly openDrawer?: OpenDrawer;
  /** Prepended unless a declared action already has id "edit" — declared wins. */
  readonly defaultEditRowAction?: RowActionNavigate;
  readonly host: ReturnHost | undefined;
  readonly clientActions?: ClientActionRuntime;
}): readonly DataTableRowAction[] | undefined {
  const {
    rowActions,
    translate,
    dispatcher,
    nav,
    refetch,
    openDrawer,
    defaultEditRowAction,
    host,
    clientActions,
    downloadUrl,
  } = options;
  const effectiveActions = mergeDefaultEditAction(rowActions, defaultEditRowAction);
  if (effectiveActions.length === 0) return undefined;
  const out: DataTableRowAction[] = [];
  for (const action of effectiveActions) {
    if (action.kind === "navigate") {
      out.push(buildNavigateRowAction(action, translate, nav, host));
      continue;
    }
    if (action.kind === "drawer") {
      if (openDrawer === undefined) {
        warnDrawerActionDropped("rowAction", action.id);
        continue;
      }
      out.push(buildDrawerRowAction(action, translate, openDrawer));
      continue;
    }
    if (action.kind === "clientAction") {
      out.push(buildClientActionRowAction(action, translate, clientActions, refetch));
      continue;
    }
    if (action.kind === "download") {
      if (dispatcher !== undefined && downloadUrl !== undefined) {
        out.push(buildDownloadRowAction(action, translate, dispatcher, downloadUrl));
      }
      continue;
    }
    // writeHandler (default-kind) — a swallowed failure result must become a
    // thrown error (fw prod-bug 2026-06-07), same as every other write path.
    if (dispatcher === undefined) continue;
    out.push(
      buildWriteHandlerRowAction(action, translate, refetch, dispatcher, clientActions?.notify),
    );
  }
  return out.length > 0 ? out : undefined;
}

export type DiscardChanges = {
  readonly confirm: string;
  readonly confirmLabel: string;
};

function recordActionBase(
  action: RowAction,
  options: RecordActionOptions,
  actionIcon: IconKey | undefined,
) {
  return {
    id: action.id,
    label: resolveRowText(action.label, options.translate, options.record),
    ...(action.style !== undefined && { style: action.style }),
    ...(action.display !== undefined && { display: action.display }),
    ...(actionIcon !== undefined && { icon: actionIcon }),
  };
}

function buildNavigateRecordAction(
  action: RowActionNavigate,
  options: RecordActionOptions,
  actionIcon: IconKey | undefined,
): RenderEditAction | undefined {
  const { record, nav, host } = options;
  const { entity, screen } = action;
  const ownEntityId =
    action.entityId !== undefined ? String(record[action.entityId] ?? "") : undefined;
  const base = () => ({
    ...recordActionBase(action, options, actionIcon),
    confirmRequired: false,
  });
  const navigateTo = (target: Parameters<typeof navigateWithReturnTo>[1]): void =>
    navigateWithReturnTo(nav, target, host, navigateActionSearchParams(action, record));
  if (entity !== undefined) {
    const id = ownEntityId ?? "";
    return {
      ...base(),
      onPress: () => {
        // No entityId on record (id === "") → nothing to navigate to.
        if (id !== "") navigateTo({ entity, id });
      },
    };
  }
  if (screen === undefined) return undefined;
  const fallback = options.sameEntityScreenId?.(screen) ?? options.defaultScreenTargetEntityId;
  const navEntityId = ownEntityId ?? fallback;
  return {
    ...base(),
    onPress: () =>
      navigateTo({
        screenId: screen,
        ...(navEntityId !== undefined && navEntityId !== "" && { entityId: navEntityId }),
      }),
  };
}

// The action's own confirm text stays first; the discard hint follows after a
// blank line so both show in the single confirm dialog.
function withDiscardHint(
  ownConfirm: string | undefined,
  discardChanges: DiscardChanges | undefined,
): string | undefined {
  if (discardChanges === undefined) return ownConfirm;
  return ownConfirm === undefined
    ? discardChanges.confirm
    : `${ownConfirm}\n\n${discardChanges.confirm}`;
}

function buildDrawerRecordAction(
  action: RowActionDrawer,
  options: RecordActionOptions,
  actionIcon: IconKey | undefined,
): RenderEditAction {
  const { record, writeForms, dirtyWriteForms } = options;
  const openDrawer: OpenDrawer = options.openDrawer;
  const takesFooterValues = options.footerActionIds?.has(action.id) === true;
  // The opened form carries the footer's typed input, so only other unsent input is at risk.
  const discardChanges =
    takesFooterValues &&
    [...(dirtyWriteForms ?? [])].every((formKey) => formKey === FOOTER_WRITE_FORM_DIRTY_KEY)
      ? undefined
      : options.discardChanges;
  return {
    ...recordActionBase(action, options, actionIcon),
    confirmRequired: false,
    ...(discardChanges !== undefined && {
      confirm: discardChanges.confirm,
      confirmLabel: discardChanges.confirmLabel,
    }),
    onPress: () => {
      const ownValues =
        action.params !== undefined ? evalRowExtractor(action.params, record) : undefined;
      const footerForm = takesFooterValues ? writeForms?.get(action.id) : undefined;
      const initialValues =
        footerForm === undefined ? ownValues : { ...ownValues, ...footerForm.getValues() };
      openDrawer(action, initialValues, undefined, headingValuesOf(action, record));
    },
  };
}

function confirmablePressAction(
  action: RowActionClientAction | RowActionWriteHandler,
  options: RecordActionOptions,
  actionIcon: IconKey | undefined,
  discardChanges: DiscardChanges | undefined,
) {
  const { record, translate } = options;
  const confirm = withDiscardHint(
    action.confirm !== undefined ? resolveRowText(action.confirm, translate, record) : undefined,
    discardChanges,
  );
  // The discard label wins: the action then also throws away the unsaved input.
  const confirmLabel =
    discardChanges?.confirmLabel ??
    (action.confirmLabel !== undefined ? translate(action.confirmLabel) : undefined);
  return {
    ...recordActionBase(action, options, actionIcon),
    ...(confirm !== undefined && { confirm }),
    ...(confirmLabel !== undefined && { confirmLabel }),
    ...(action.confirmTitle !== undefined && {
      confirmTitle: resolveRowText(action.confirmTitle, translate, record),
    }),
    ...(action.typeToConfirm !== undefined && {
      typeToConfirm: typeToConfirmText(action.typeToConfirm, record),
    }),
  };
}

function buildDownloadRecordAction(
  action: RowActionDownload,
  options: RecordActionOptions,
  actionIcon: IconKey | undefined,
): RenderEditAction | undefined {
  const { record, translate, dispatcher, downloadUrl } = options;
  // Without a browser download (native) or a dispatcher the action is not shown.
  if (dispatcher === undefined || downloadUrl === undefined) return undefined;
  const payload =
    action.payload !== undefined
      ? evalRowExtractor(action.payload, record)
      : { id: options.defaultWritePayloadId ?? record["id"] };
  return {
    id: action.id,
    label: resolveRowText(action.label, translate, record),
    ...(action.style !== undefined && { style: action.style }),
    confirmRequired: false,
    icon: actionIcon ?? "download",
    onPress: () => runDownloadQuery(dispatcher, action.query, payload, translate, downloadUrl),
  };
}

// Entity delete handler QN: `<feature>:write:<entity>:delete` (see
// entityWriteCommand in kumiko-screen.tsx).
const ENTITY_DELETE_HANDLER_PATTERN = /:write:[^:]+:delete$/;

export function deletesShownRecord(
  action: RowActionWriteHandler,
  payload: Readonly<Record<string, unknown>>,
  shownRecordId: unknown,
): boolean {
  return (
    ENTITY_DELETE_HANDLER_PATTERN.test(action.handler) &&
    payload["id"] !== undefined &&
    payload["id"] === shownRecordId
  );
}

function buildWriteHandlerRecordAction(
  action: RowActionWriteHandler,
  options: RecordActionOptions,
  dispatcher: Dispatcher,
  actionIcon: IconKey | undefined,
): RenderEditAction {
  const {
    record,
    translate,
    onWriteSuccess,
    onRecordLeft,
    writeForms,
    submitWithIds,
    dirtyWriteForms,
    footerActionIds,
  } = options;
  const notify = options.clientActions?.notify;
  // An action that submits a writeForm sends that form's typed input, so it asks only when another
  // writeForm on the page holds input the reload would drop.
  const ownDirtyKey =
    footerActionIds?.has(action.id) === true ? FOOTER_WRITE_FORM_DIRTY_KEY : action.id;
  const sendsAllDirtyInput =
    submitWithIds?.has(action.id) === true &&
    [...(dirtyWriteForms ?? [])].every((formKey) => formKey === ownDirtyKey);
  const discardChanges = sendsAllDirtyInput ? undefined : options.discardChanges;
  const shownRecordId = options.defaultWritePayloadId ?? record["id"];
  return {
    ...confirmablePressAction(action, options, actionIcon, discardChanges),
    onPress: async () => {
      const ownPayload =
        action.payload !== undefined
          ? evalRowExtractor(action.payload, record)
          : { id: shownRecordId };
      // A form submitted by this action (writeForm `submitWith`) validates first; no write on error.
      const form = writeForms?.get(action.id);
      // A form is not mounted (other tab, hidden by visibleWhen): writing only the own payload would
      // silently skip its fields.
      if (form === undefined && submitWithIds?.has(action.id) === true) {
        rendererError(
          `kumiko-screen: action "${action.id}" submits a writeForm that is not mounted`,
        );
        throw new Error(translate("kumiko.writeForm.unavailable"));
      }
      // A form hidden by CSS (phone/desktop only) shows no inline errors, so the failure is named here.
      if (form !== undefined && !form.validate()) {
        throw new Error(
          translate("kumiko.writeForm.invalid", { fields: form.invalidFieldLabels().join(", ") }),
        );
      }
      const payload = form === undefined ? ownPayload : { ...ownPayload, ...form.getValues() };
      const result = await dispatcher.write(action.handler, payload);
      if (!result.isSuccess) {
        throw new WriteFailedError(result.error, dispatcherErrorText(result.error, translate));
      }
      if (action.successMessage !== undefined) {
        notify?.({
          tone: "success",
          text: resolveRowText(action.successMessage, translate, record),
        });
      }
      form?.rebase();
      const deletedShownRecord = deletesShownRecord(action, payload, shownRecordId);
      if (onRecordLeft !== undefined && (action.redirect !== undefined || deletedShownRecord)) {
        onRecordLeft(action, result.data, deletedShownRecord);
      } else {
        await onWriteSuccess();
      }
    },
  };
}

export type RecordLeftHandler = (
  action: RowActionWriteHandler,
  resultData: unknown,
  deletedShownRecord: boolean,
) => void;

function buildRecordAction(
  action: RowAction | RowActionDownload,
  options: RecordActionOptions,
  actionIcon: IconKey | undefined,
): RenderEditAction | undefined {
  if (action.kind === "navigate") return buildNavigateRecordAction(action, options, actionIcon);
  if (action.kind === "drawer") return buildDrawerRecordAction(action, options, actionIcon);
  if (action.kind === "download") return buildDownloadRecordAction(action, options, actionIcon);
  if (action.kind === "clientAction") {
    const {
      record,
      translate,
      onWriteSuccess,
      defaultWritePayloadId,
      clientActions: runtime,
    } = options;
    return {
      ...confirmablePressAction(action, options, actionIcon, options.discardChanges),
      onPress: async () => {
        const succeeded = await runClientAction({
          action,
          payload: clientActionPayload(action, record, defaultWritePayloadId ?? record["id"]),
          runtime,
          translate,
        });
        if (succeeded) await onWriteSuccess();
      },
    };
  }
  // writeHandler — skip without a dispatcher instead of crashing.
  if (options.dispatcher === undefined) return undefined;
  return buildWriteHandlerRecordAction(action, options, options.dispatcher, actionIcon);
}

type RecordActionOptions = {
  readonly actions: readonly (RowAction | RowActionDownload)[];
  readonly record: Readonly<Record<string, unknown>>;
  readonly translate: Translate;
  readonly nav: NavApi;
  readonly host: ReturnHost | undefined;
  readonly dispatcher: Dispatcher | undefined;
  readonly openDrawer: (
    action: RowActionDrawer,
    initialValues: Readonly<Record<string, unknown>> | undefined,
  ) => void;
  /** Called after a writeHandler action succeeds (refetch/reload). */
  readonly onWriteSuccess: () => void | Promise<void>;
  /** Called INSTEAD of `onWriteSuccess` when a writeHandler action succeeds
   *  and leaves the shown record (`redirect` set, or it deletes the record).
   *  Callers whose actions run on the shown record pass it; callers whose
   *  records are list rows omit it. */
  readonly onRecordLeft?: RecordLeftHandler;
  /** Screen-target navigate default entityId when the action declares no
   *  explicit `entityId` field-source. A caller editing a fixed entity can
   *  pass its own `entityId` here directly (the record it already is). A
   *  caller whose shown record may differ from the navigate target's entity
   *  resolves this per-target via `sameEntityScreenId` instead. */
  readonly defaultScreenTargetEntityId?: string;
  /** Given a navigate action's target screen id, returns the record id to
   *  default to IF that screen edits the same entity the current record
   *  belongs to (cross-feature lookup) — undefined otherwise. Omitted by
   *  callers with no such cross-screen lookup. */
  readonly sameEntityScreenId?: (targetScreen: string) => string | undefined;
  /** Default `{ id }` for a writeHandler action declaring no `payload`. A
   *  caller editing a fixed entity passes its route id so the payload does
   *  not depend on the loaded record carrying an `id` field. */
  readonly defaultWritePayloadId?: string;
  /** Translated hint added to the confirm of every writeHandler and drawer
   *  action (they reload or remount the surrounding form). Set while that
   *  form holds unsaved input so it is not lost silently. */
  readonly discardChanges?: DiscardChanges;
  readonly clientActions?: ClientActionRuntime;
  /** Saves the file a `download` action's query returns; without it (native) those actions are dropped. */
  readonly downloadUrl?: UrlDownloader;
  readonly writeForms?: WriteFormRegistry;
  /** Ids of the actions that a writeForm section submits (`submitWith`). */
  readonly submitWithIds?: ReadonlySet<string>;
  /** Keys of the writeForm sections holding unsaved input; a `submitWith` form reports its action id. */
  readonly dirtyWriteForms?: ReadonlySet<string>;
  /** Ids of the actions that send the screen's footer writeForm; they also belong to `submitWithIds`. */
  readonly footerActionIds?: ReadonlySet<string>;
  /** Buttons are text-only unless their action declares an icon: an id-derived glyph would be noise (a danger button, a value action). */
  readonly declaredIconsOnly?: boolean;
};

// Shared builder for a RowAction[] evaluated against one "record"
// context (not a specific list row) — a head card's `screen.actions`, an
// entityEdit's own `screen.actions`, and any section-level
// `actions`/`emptyState.action` are all this same shape: a RowAction
// resolved against the record currently being viewed/edited, independent of
// any table row.
export function buildRecordActions(
  options: RecordActionOptions,
): readonly RenderEditAction[] | undefined {
  const { record, translate, declaredIconsOnly } = options;
  const out: RenderEditAction[] = [];
  for (const action of options.actions) {
    if (action.visible !== undefined && !evalFieldCondition(action.visible, record)) continue;
    const actionIcon =
      declaredIconsOnly === true && action.icon === undefined && action.display !== "icon"
        ? undefined
        : resolveActionIcon(action.id, action.icon);
    const built = buildRecordAction(action, options, actionIcon);
    if (built !== undefined) {
      out.push({ ...built, ...recordActionDisabled(action, record, translate) });
    }
  }
  return out.length > 0 ? out : undefined;
}
