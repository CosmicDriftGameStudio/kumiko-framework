import type {
  ListRowAction,
  RowActionClientAction,
  RowActionDownload,
  RowActionDrawer,
  RowActionNavigate,
  RowActionWriteHandler,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { IconKey } from "@cosmicdrift/kumiko-types/nav-icon";
import type { RenderEditAction } from "../components/render-edit-types.ts";
import {
  FOOTER_WRITE_FORM_DIRTY_KEY,
  type WriteFormRegistry,
} from "../components/write-form-registry.ts";
import { rendererError } from "../dev-console.ts";
import type { Dispatcher, Translate } from "../headless/index.ts";
import {
  actionConfirm,
  actionFace,
  actionIconOf,
  isConfirmableAction,
  resolveRowText,
} from "./action-parts.ts";
import { type ClientActionRuntime, runClientAction } from "./client-actions.tsx";
import { runDownloadQuery } from "./download-actions.ts";
import type { NavApi } from "./nav.tsx";
import { navigateWithReturnTo, type ReturnHost } from "./return-to.tsx";
import {
  actionPayload,
  evalRowExtractor,
  headingValuesOf,
  navigateActionSearchParams,
  type OpenDrawer,
  screenTargetWithId,
  typeToConfirmText,
} from "./row-actions.ts";
import type { UrlDownloader } from "./text-file-saver-context.tsx";
import { successOrThrow } from "./write-failed-error.ts";

export type DiscardChanges = {
  readonly confirm: string;
  readonly confirmLabel: string;
};

function recordActionDisabled(
  action: ListRowAction,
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

type PressHandler = RenderEditAction["onPress"];

function navigatePress(
  action: RowActionNavigate,
  { record, nav, host, sameEntityScreenId, defaultScreenTargetEntityId }: RecordActionOptions,
): PressHandler | undefined {
  const { entity, screen } = action;
  const ownEntityId =
    action.entityId !== undefined ? String(record[action.entityId] ?? "") : undefined;
  const navigateTo = (target: Parameters<typeof navigateWithReturnTo>[1]): void =>
    navigateWithReturnTo(nav, target, host, navigateActionSearchParams(action, record));
  if (entity !== undefined) {
    return () => {
      // No entityId on record → nothing to navigate to.
      if (ownEntityId) navigateTo({ entity, id: ownEntityId });
    };
  }
  if (screen === undefined) return undefined;
  const navEntityId = ownEntityId ?? sameEntityScreenId?.(screen) ?? defaultScreenTargetEntityId;
  return () => navigateTo(screenTargetWithId(screen, navEntityId));
}

function noOtherFormIsDirty(
  dirtyWriteForms: ReadonlySet<string> | undefined,
  formKey: string,
): boolean {
  return [...(dirtyWriteForms ?? [])].every((dirtyKey) => dirtyKey === formKey);
}

function drawerPress(
  action: RowActionDrawer,
  { record, writeForms, footerActionIds, openDrawer }: RecordActionOptions,
): PressHandler {
  return () => {
    const ownValues =
      action.params !== undefined ? evalRowExtractor(action.params, record) : undefined;
    const footerForm =
      footerActionIds?.has(action.id) === true ? writeForms?.get(action.id) : undefined;
    const initialValues =
      footerForm === undefined ? ownValues : { ...ownValues, ...footerForm.getValues() };
    openDrawer(action, initialValues, undefined, headingValuesOf(action, record));
  };
}

// Set while the action would drop typed input. An action that sends or carries over a form's input
// asks only when another writeForm on the page holds input the reload would drop.
function discardChangesOf(
  action: ListRowAction,
  options: RecordActionOptions,
): DiscardChanges | undefined {
  const { discardChanges, footerActionIds, submitWithIds, dirtyWriteForms } = options;
  if (action.kind === "navigate" || action.kind === "download") return undefined;
  if (action.kind === "clientAction") return discardChanges;
  const isFooterAction = footerActionIds?.has(action.id) === true;
  const sendsForm = action.kind === "drawer" ? isFooterAction : submitWithIds?.has(action.id);
  const ownDirtyKey = isFooterAction ? FOOTER_WRITE_FORM_DIRTY_KEY : action.id;
  const sendsAllDirtyInput = sendsForm === true && noOtherFormIsDirty(dirtyWriteForms, ownDirtyKey);
  return sendsAllDirtyInput ? undefined : discardChanges;
}

function recordConfirm(action: ListRowAction, options: RecordActionOptions) {
  const { record, translate } = options;
  const own: Pick<RenderEditAction, "confirm" | "confirmLabel" | "confirmTitle"> =
    isConfirmableAction(action)
      ? actionConfirm(action, translate, (text) => resolveRowText(text, translate, record))
      : {};
  const discard = discardChangesOf(action, options);
  if (discard === undefined) return own;
  return {
    ...own,
    // The action's own confirm text stays first; both show in the single confirm dialog.
    confirm: own.confirm === undefined ? discard.confirm : `${own.confirm}\n\n${discard.confirm}`,
    // The discard label wins: the action then also throws away the unsaved input.
    confirmLabel: discard.confirmLabel,
  };
}

function downloadPress(
  action: RowActionDownload,
  { record, translate, dispatcher, downloadUrl, defaultWritePayloadId }: RecordActionOptions,
): PressHandler | undefined {
  // Without a browser download (native) or a dispatcher the action is not shown.
  if (dispatcher === undefined || downloadUrl === undefined) return undefined;
  const payload = actionPayload(action.payload, record, defaultWritePayloadId ?? record["id"]);
  return () => runDownloadQuery(dispatcher, action.query, payload, translate, downloadUrl);
}

// Entity delete handler QN: `<feature>:write:<entity>:delete` (see
// entityWriteCommand in screen-shared.tsx).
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

// A writeForm this action submits (`submitWith`) validates first; throws so that nothing is written.
function validatedWriteForm(
  action: RowActionWriteHandler,
  { writeForms, submitWithIds, translate }: RecordActionOptions,
): ReturnType<WriteFormRegistry["get"]> {
  const form = writeForms?.get(action.id);
  // A form is not mounted (other tab, hidden by visibleWhen): writing only the own payload would
  // silently skip its fields.
  if (form === undefined && submitWithIds?.has(action.id) === true) {
    rendererError(`kumiko-screen: action "${action.id}" submits a writeForm that is not mounted`);
    throw new Error(translate("kumiko.writeForm.unavailable"));
  }
  // A form hidden by CSS (phone/desktop only) shows no inline errors, so the failure is named here.
  if (form !== undefined && !form.validate()) {
    throw new Error(
      translate("kumiko.writeForm.invalid", { fields: form.invalidFieldLabels().join(", ") }),
    );
  }
  return form;
}

function writePress(
  action: RowActionWriteHandler,
  options: RecordActionOptions,
): PressHandler | undefined {
  const { record, translate, dispatcher, onWriteSuccess, onRecordLeft } = options;
  if (dispatcher === undefined) return undefined;
  const shownRecordId = options.defaultWritePayloadId ?? record["id"];
  return async () => {
    const ownPayload = actionPayload(action.payload, record, shownRecordId);
    const form = validatedWriteForm(action, options);
    const payload = form === undefined ? ownPayload : { ...ownPayload, ...form.getValues() };
    const result = successOrThrow(await dispatcher.write(action.handler, payload), translate);
    if (action.successMessage !== undefined) {
      options.clientActions?.notify?.({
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
  };
}

export type RecordLeftHandler = (
  action: RowActionWriteHandler,
  resultData: unknown,
  deletedShownRecord: boolean,
) => void;

function clientPress(
  action: RowActionClientAction,
  { record, translate, onWriteSuccess, defaultWritePayloadId, clientActions }: RecordActionOptions,
): PressHandler {
  return async () => {
    const succeeded = await runClientAction({
      action,
      payload: actionPayload(action.payload, record, defaultWritePayloadId ?? record["id"]),
      runtime: clientActions,
      translate,
    });
    if (succeeded) await onWriteSuccess();
  };
}

function pressHandlerOf(
  action: ListRowAction,
  options: RecordActionOptions,
): PressHandler | undefined {
  switch (action.kind) {
    case "navigate":
      return navigatePress(action, options);
    case "drawer":
      return drawerPress(action, options);
    case "download":
      return downloadPress(action, options);
    case "clientAction":
      return clientPress(action, options);
    default:
      return writePress(action, options);
  }
}

type RecordActionOptions = {
  readonly actions: readonly ListRowAction[];
  readonly record: Readonly<Record<string, unknown>>;
  readonly translate: Translate;
  readonly nav: NavApi;
  readonly host: ReturnHost | undefined;
  readonly dispatcher: Dispatcher | undefined;
  readonly openDrawer: OpenDrawer;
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

function recordActionIcon(
  action: ListRowAction,
  declaredIconsOnly: boolean | undefined,
): IconKey | undefined {
  const textOnly =
    declaredIconsOnly === true && action.icon === undefined && action.display !== "icon";
  if (!textOnly) return actionIconOf(action);
  return action.kind === "download" ? "download" : undefined;
}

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
  const out = options.actions.flatMap((action): RenderEditAction[] => {
    if (action.visible !== undefined && !evalFieldCondition(action.visible, record)) return [];
    const onPress = pressHandlerOf(action, options);
    if (onPress === undefined) return [];
    const label = resolveRowText(action.label, translate, record);
    return [
      {
        ...actionFace(action, label, recordActionIcon(action, declaredIconsOnly)),
        ...recordConfirm(action, options),
        ...(isConfirmableAction(action) &&
          action.typeToConfirm !== undefined && {
            typeToConfirm: typeToConfirmText(action.typeToConfirm, record),
          }),
        onPress,
        ...recordActionDisabled(action, record, translate),
      },
    ];
  });
  return out.length > 0 ? out : undefined;
}
