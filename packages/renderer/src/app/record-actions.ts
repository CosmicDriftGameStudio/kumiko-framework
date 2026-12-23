import type {
  RowAction,
  RowActionClientAction,
  RowActionDownload,
  RowActionDrawer,
  RowActionNavigate,
  RowActionWriteHandler,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { resolveActionIcon } from "@cosmicdrift/kumiko-types/action-icon";
import type { IconKey } from "@cosmicdrift/kumiko-types/nav-icon";
import type { RenderEditAction } from "../components/render-edit-types.ts";
import {
  FOOTER_WRITE_FORM_DIRTY_KEY,
  type WriteFormRegistry,
} from "../components/write-form-registry.ts";
import { rendererError } from "../dev-console.ts";
import type { Dispatcher, Translate } from "../headless/index.ts";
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
  resolveRowText,
  screenTargetWithId,
  typeToConfirmText,
} from "./row-actions.ts";
import type { UrlDownloader } from "./text-file-saver-context.tsx";
import { dispatcherErrorText, WriteFailedError } from "./write-failed-error.ts";

export type DiscardChanges = {
  readonly confirm: string;
  readonly confirmLabel: string;
};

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
  return { ...base(), onPress: () => navigateTo(screenTargetWithId(screen, navEntityId)) };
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

function noOtherFormIsDirty(
  dirtyWriteForms: ReadonlySet<string> | undefined,
  formKey: string,
): boolean {
  return [...(dirtyWriteForms ?? [])].every((dirtyKey) => dirtyKey === formKey);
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
  const sendsAllDirtyInput =
    takesFooterValues && noOtherFormIsDirty(dirtyWriteForms, FOOTER_WRITE_FORM_DIRTY_KEY);
  const discardChanges = sendsAllDirtyInput ? undefined : options.discardChanges;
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
  const payload = actionPayload(
    action.payload,
    record,
    options.defaultWritePayloadId ?? record["id"],
  );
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

// An action that submits a writeForm sends that form's typed input, so it asks only when another
// writeForm on the page holds input the reload would drop.
function writeDiscardChanges(
  action: RowActionWriteHandler,
  options: RecordActionOptions,
): DiscardChanges | undefined {
  const ownDirtyKey =
    options.footerActionIds?.has(action.id) === true ? FOOTER_WRITE_FORM_DIRTY_KEY : action.id;
  const sendsAllDirtyInput =
    options.submitWithIds?.has(action.id) === true &&
    noOtherFormIsDirty(options.dirtyWriteForms, ownDirtyKey);
  return sendsAllDirtyInput ? undefined : options.discardChanges;
}

function buildWriteHandlerRecordAction(
  action: RowActionWriteHandler,
  options: RecordActionOptions,
  dispatcher: Dispatcher,
  actionIcon: IconKey | undefined,
): RenderEditAction {
  const { record, translate, onWriteSuccess, onRecordLeft } = options;
  const discardChanges = writeDiscardChanges(action, options);
  const shownRecordId = options.defaultWritePayloadId ?? record["id"];
  return {
    ...confirmablePressAction(action, options, actionIcon, discardChanges),
    onPress: async () => {
      const ownPayload = actionPayload(action.payload, record, shownRecordId);
      const form = validatedWriteForm(action, options);
      const payload = form === undefined ? ownPayload : { ...ownPayload, ...form.getValues() };
      const result = await dispatcher.write(action.handler, payload);
      if (!result.isSuccess) {
        throw new WriteFailedError(result.error, dispatcherErrorText(result.error, translate));
      }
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
    },
  };
}

export type RecordLeftHandler = (
  action: RowActionWriteHandler,
  resultData: unknown,
  deletedShownRecord: boolean,
) => void;

function buildClientRecordAction(
  action: RowActionClientAction,
  options: RecordActionOptions,
  actionIcon: IconKey | undefined,
): RenderEditAction {
  const { record, translate, onWriteSuccess, defaultWritePayloadId, clientActions } = options;
  return {
    ...confirmablePressAction(action, options, actionIcon, options.discardChanges),
    onPress: async () => {
      const succeeded = await runClientAction({
        action,
        payload: actionPayload(action.payload, record, defaultWritePayloadId ?? record["id"]),
        runtime: clientActions,
        translate,
      });
      if (succeeded) await onWriteSuccess();
    },
  };
}

function buildRecordAction(
  action: RowAction | RowActionDownload,
  options: RecordActionOptions,
  actionIcon: IconKey | undefined,
): RenderEditAction | undefined {
  if (action.kind === "navigate") return buildNavigateRecordAction(action, options, actionIcon);
  if (action.kind === "drawer") return buildDrawerRecordAction(action, options, actionIcon);
  if (action.kind === "download") return buildDownloadRecordAction(action, options, actionIcon);
  if (action.kind === "clientAction") return buildClientRecordAction(action, options, actionIcon);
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

function recordActionIcon(
  action: RowAction | RowActionDownload,
  declaredIconsOnly: boolean | undefined,
): IconKey | undefined {
  const textOnly =
    declaredIconsOnly === true && action.icon === undefined && action.display !== "icon";
  return textOnly ? undefined : resolveActionIcon(action.id, action.icon);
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
    const actionIcon = recordActionIcon(action, declaredIconsOnly);
    const built = buildRecordAction(action, options, actionIcon);
    if (built === undefined) return [];
    return [{ ...built, ...recordActionDisabled(action, record, translate) }];
  });
  return out.length > 0 ? out : undefined;
}
