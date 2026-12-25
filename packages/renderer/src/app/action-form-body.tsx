import type {
  ActionFormScreenDefinition,
  RowActionDrawer,
  ToolbarAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AiAssistPayloadProvider } from "../components/ai-assist-payload.tsx";
import { RenderEdit } from "../components/render-edit.tsx";
import { mailtoDraftKey, readStored } from "../components/use-mailto-draft.ts";
import { useDraftStorage } from "../context/draft-storage-context.tsx";
import { type CurrentUser, useOptionalCurrentUser } from "../current-user.tsx";
import { rendererWarn } from "../dev-console.ts";
import type { FormSnapshot, FormValues, Translate } from "../headless/index.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import {
  DrawerCloseRequestProvider,
  DrawerEscapeProvider,
  InsideDrawerProvider,
  useDrawerCloseRequest,
  useDrawerOmitsFormCancel,
  useInsideDrawer,
} from "../inside-drawer.ts";
import { PageHeaderSlotAvailableProvider } from "../page-header-slot.ts";
import { usePrimitives } from "../primitives.tsx";
import { HideRequiredMarkerContext } from "../required-marker-context.ts";
import { screenFillsHeight } from "../screen-fills-height.ts";
import { statusToneForOptionTone } from "../status-tone.ts";
import { ActionFormLink, useActionFormConfirmAndLabels } from "./action-form-extras.tsx";
import {
  ActionFormPreviewPanel,
  type PreviewSubmitGate,
  previewSlotProps,
  type SubmitStyle,
} from "./action-form-preview.tsx";
import { formatSummaryParams, resolveActionFormSummary } from "./action-form-summary.ts";
import {
  ActionFormLoadStatus,
  ActionFormSuccessBanner,
  DEFAULT_LOAD_ID_PARAM,
  fieldDescriptionResolver,
} from "./action-form-support.tsx";
import { resolveRowText } from "./action-parts.ts";
import type { FeatureSchema } from "./feature-schema.ts";
import { hiddenRequiredFieldsFilled, isRequiredField } from "./layout-fields.ts";
import { useHandoffForScreen, useNav } from "./nav.tsx";
import { hasFlatDetailHeader } from "./projection-detail-flat-header.ts";
import type { ProjectionDetailScreenWithTarget } from "./projection-detail-states.tsx";
import { lastSegment } from "./qn.ts";
import { qualifyScreenId } from "./qualify-screen-id.ts";
import { QueryLoadingBanner } from "./query-state-banners.tsx";
import { redirectScreenTarget } from "./redirect-navigation.ts";
import { navigateToReturnOr, useReturnTarget } from "./return-to.tsx";
import { screenAccessAllows } from "./screen-access.ts";
import {
  RecordNotFoundState,
  ScreenAccessDeniedBanner,
  ScreenMissingState,
} from "./screen-shared.tsx";
import { ScreenStateFrame } from "./screen-state-frame.tsx";
import { UnsavedInputDialog, useUnsavedInputGuard } from "./unsaved-input-guard.tsx";
import { useActionFormSubmit } from "./use-action-form-submit.ts";
import { useActionFormValues } from "./use-action-form-values.ts";

// ---- drawer-kind actions: ToolbarAction + RowAction ----
//
// Shared across EntityListBody, ProjectionListBody, ProjectionDetailBody and
// EntityEditUpdateForm: state for "which drawer-kind action is currently
// open" plus a host component that mounts the referenced actionForm inside
// the Drawer primitive. Reuses ActionFormBody (no second, parallel form
// renderer) with onSuccess so submit-success closes the
// drawer + refetches the host screen; a declared `redirect` navigates after
// the drawer closed, like on the full page. The only difference
// between the toolbar and row variants is prefill: a row action extracts
// `initialValues` from the clicked row (see buildProjectionRowActions /
// EntityListBody's rowActions builder); the toolbar variant has none.
export type DrawerLikeAction = Extract<ToolbarAction, { kind: "drawer" }> | RowActionDrawer;

export type DrawerTargetScreen = ActionFormScreenDefinition | ProjectionDetailScreenWithTarget;

export type DrawerDetailRenderer = (props: {
  readonly schema: FeatureSchema;
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly translate: Translate | undefined;
  readonly entityId: string;
  readonly onDirtyChange: (dirty: boolean) => void;
}) => ReactNode;

type OpenDrawer = (
  action: DrawerLikeAction,
  initialValues?: Readonly<Record<string, unknown>>,
  recordId?: string,
  headingValues?: Readonly<Record<string, unknown>>,
) => void;

type DrawerState = {
  readonly action: DrawerLikeAction;
  readonly initialValues: Readonly<Record<string, unknown>> | undefined;
  readonly recordId: string | undefined;
  readonly headingValues: Readonly<Record<string, unknown>> | undefined;
};

function isStoredDrawer(value: unknown): value is DrawerState {
  const action = propertyOf(value, "action");
  return (
    propertyOf(action, "kind") === "drawer" &&
    typeof propertyOf(action, "id") === "string" &&
    typeof propertyOf(action, "screen") === "string"
  );
}

function findDrawerScreen(
  schema: FeatureSchema,
  action: DrawerLikeAction,
): DrawerTargetScreen | undefined {
  // Same same-feature, short-id resolution as runNavigate — the drawer's
  // `screen` reference is scoped to schema.screens, not cross-feature.
  return schema.screens.find(
    (s): s is DrawerTargetScreen =>
      (s.type === "actionForm" || s.type === "projectionDetail") &&
      lastSegment(s.id) === action.screen,
  );
}

/** Everything that decides which record the form is about, so a draft never shows up on another one. */
function actionFormDraftKey(
  user: CurrentUser | undefined,
  featureName: string,
  screen: ActionFormScreenDefinition,
  {
    entityId,
    prefill,
    searchParams,
  }: {
    readonly entityId: string | undefined;
    readonly prefill: unknown;
    readonly searchParams: Readonly<Record<string, string>>;
  },
): string | undefined {
  if (screen.mailto === undefined) return undefined;
  const recordParams = [
    ...(screen.urlPrefillFields ?? []),
    ...(screen.load === undefined ? [] : [screen.load.idParam ?? DEFAULT_LOAD_ID_PARAM]),
  ].map((name) => [name, searchParams[name]]);
  return mailtoDraftKey(user, featureName, screen.id, entityId, prefill, recordParams);
}

/** Behind a drawer the route names no record, so a record-bound host adds its own to the draft. */
function draftRecordIdOf(hostRecordId: string | undefined, state: DrawerState): string | undefined {
  return hostRecordId === undefined
    ? state.recordId
    : JSON.stringify([hostRecordId, state.recordId ?? state.initialValues]);
}

function drawerFormDraftKey(
  schema: FeatureSchema,
  user: CurrentUser | undefined,
  {
    entityId,
    searchParams,
    hostRecordId,
  }: {
    readonly entityId: string | undefined;
    readonly searchParams: Readonly<Record<string, string>>;
    readonly hostRecordId: string | undefined;
  },
  state: DrawerState,
): string | undefined {
  const target = findDrawerScreen(schema, state.action);
  if (target?.type !== "actionForm") return undefined;
  return actionFormDraftKey(user, schema.featureName, target, {
    entityId,
    prefill: draftRecordIdOf(hostRecordId, state) ?? state.initialValues,
    searchParams,
  });
}

/** `hostId` tells apart several drawer hosts on one page, so only the one that opened reopens. */
export function useDrawerAction(
  schema: FeatureSchema,
  hostId: string,
  hostRecordId?: string,
): {
  readonly drawerAction: DrawerLikeAction | null;
  readonly drawerScreen: DrawerTargetScreen | undefined;
  readonly drawerInitialValues: DrawerState["initialValues"];
  readonly drawerRecordId: string | undefined;
  readonly drawerDraftRecordId: string | undefined;
  readonly drawerHeadingValues: DrawerState["headingValues"];
  readonly openDrawer: OpenDrawer;
  readonly closeDrawer: () => void;
} {
  const nav = useNav();
  const user = useOptionalCurrentUser();
  const storage = useDraftStorage();
  const { screenId, entityId } = nav.route ?? {};
  // A drawer with an unsent mail reopens with its page; once the mail draft is discarded it stays shut.
  const openKey = mailtoDraftKey(user, "open", screenId, entityId, hostId, hostRecordId);
  const [drawerState, setDrawerState] = useState<DrawerState | null>(() => {
    const stored = readStored(storage, openKey);
    if (!isStoredDrawer(stored)) return null;
    const formKey = drawerFormDraftKey(
      schema,
      user,
      { entityId, searchParams: nav.searchParams, hostRecordId },
      stored,
    );
    return formKey !== undefined && storage.getDraftId(formKey) !== null ? stored : null;
  });
  const drawerAction = drawerState?.action ?? null;
  const drawerScreen = useMemo(
    () => (drawerAction === null ? undefined : findDrawerScreen(schema, drawerAction)),
    [drawerAction, schema],
  );
  const openDrawer = useCallback<OpenDrawer>(
    (action, initialValues, recordId, headingValues) => {
      const next = { action, initialValues, recordId, headingValues };
      const target = findDrawerScreen(schema, action);
      if (openKey !== undefined && target?.type === "actionForm" && target.mailto !== undefined) {
        storage.setDraftId(openKey, JSON.stringify(next));
      }
      setDrawerState(next);
    },
    [schema, openKey, storage],
  );
  // Closing is the deliberate discard, and also how a saved form leaves.
  const closeDrawer = useCallback(() => {
    const formKey =
      drawerState === null
        ? undefined
        : drawerFormDraftKey(
            schema,
            user,
            { entityId, searchParams: nav.searchParams, hostRecordId },
            drawerState,
          );
    if (formKey !== undefined) {
      storage.clearDraftId(formKey);
      if (openKey !== undefined) storage.clearDraftId(openKey);
    }
    setDrawerState(null);
  }, [drawerState, user, schema, entityId, nav.searchParams, hostRecordId, openKey, storage]);
  return {
    drawerAction,
    drawerScreen,
    drawerInitialValues: drawerState?.initialValues,
    drawerRecordId: drawerState?.recordId,
    drawerDraftRecordId:
      drawerState === null ? undefined : draftRecordIdOf(hostRecordId, drawerState),
    drawerHeadingValues: drawerState?.headingValues,
    openDrawer,
    closeDrawer,
  };
}

/** Title and subtitle of a drawer-kind action; `{name}` placeholders come from the clicked row, never from the form. */
export function resolveDrawerHeading(input: {
  readonly action: DrawerLikeAction;
  readonly translate: Translate;
  readonly locale: string;
  readonly headingValues: Readonly<Record<string, unknown>> | undefined;
  readonly initialValues: Readonly<Record<string, unknown>> | undefined;
}): { readonly title: string; readonly subtitle: string | undefined } {
  const { action, translate, locale, headingValues, initialValues } = input;
  const params = {
    ...formatSummaryParams(headingValues, locale),
    ...formatSummaryParams(initialValues, locale),
  };
  return {
    title:
      action.title !== undefined
        ? translate(action.title, params)
        : drawerLabelText(action.label, translate, headingValues, params),
    subtitle: action.subtitle === undefined ? undefined : translate(action.subtitle, params),
  };
}

// An i18n key is translated with `params`; a `{ key, params }` label fills itself from the row.
function drawerLabelText(
  label: DrawerLikeAction["label"],
  translate: Translate,
  headingValues: Readonly<Record<string, unknown>> | undefined,
  params?: Parameters<Translate>[1],
): string {
  return typeof label === "string"
    ? translate(label, params)
    : resolveRowText(label, translate, headingValues ?? {});
}

type DrawerContentProps = {
  readonly schema: FeatureSchema;
  readonly drawerScreen: DrawerTargetScreen | undefined;
  readonly drawerInitialValues?: Readonly<Record<string, unknown>> | undefined;
  readonly drawerRecordId?: string | undefined;
  /** Tells unsent mails apart where a record-bound host opened the form; else `drawerRecordId`. */
  readonly drawerDraftRecordId?: string | undefined;
  /** Feeds only the `{name}` placeholders of title, subtitle and a `{ key, params }` submit label, never the form values. */
  readonly drawerHeadingValues?: Readonly<Record<string, unknown>> | undefined;
  /** Required for a projectionDetail target; the host owns the import that avoids a module cycle. */
  readonly renderDetail?: DrawerDetailRenderer;
  readonly userRoles: readonly string[] | undefined;
  readonly translate?: Translate;
};

export function DrawerHost({
  drawerAction,
  onClose,
  onSuccess,
  ...content
}: DrawerContentProps & {
  readonly drawerAction: DrawerLikeAction | null;
  readonly onClose: () => void;
  readonly onSuccess: () => void;
}): ReactNode {
  const { drawerScreen, drawerInitialValues, drawerHeadingValues, userRoles, translate } = content;
  const { Drawer } = usePrimitives();
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const locale = useLocale().locale();
  const isDetailTarget = drawerScreen?.type === "projectionDetail";
  // Actions in the detail may have changed the row, so closing it reloads the list like a submit.
  const closeHost = useCallback(() => {
    if (isDetailTarget) onSuccess();
    else onClose();
  }, [isDetailTarget, onClose, onSuccess]);
  const guard = useUnsavedInputGuard(closeHost);
  const escapeHandlerRef = useRef<(() => boolean) | undefined>(undefined);
  if (drawerAction === null) return null;

  // Access mirrors kind:"navigate" exactly: the toolbar button itself stays
  // visible either way (same as navigate — access is enforced at the
  // target, not by hiding the trigger), but the drawer shows the same
  // "Access denied" state KumikoScreen's top-level gate would show for a
  // direct hit on that screen, never the form.
  const allowed = screenAccessAllows(drawerScreen?.access, userRoles);
  const heading = resolveDrawerHeading({
    action: drawerAction,
    translate: effectiveTranslate,
    locale,
    headingValues: drawerHeadingValues,
    initialValues: drawerInitialValues,
  });
  // A detail with a flat header brings its own title, so the drawer shows no title bar above it.
  const headerless =
    allowed && drawerScreen?.type === "projectionDetail" && hasFlatDetailHeader(drawerScreen);

  return (
    <>
      <Drawer
        open={true}
        onOpenChange={(open) => {
          if (!open) guard.requestClose();
        }}
        onDiscard={guard.confirmDiscard}
        onEscapeKey={() => escapeHandlerRef.current?.() ?? false}
        title={heading.title}
        {...(heading.subtitle !== undefined && { subtitle: heading.subtitle })}
        {...(drawerAction.width !== undefined && { width: drawerAction.width })}
        {...(headerless && { headerless: true as const })}
        {...("back" in drawerAction && drawerAction.back === true && { back: true as const })}
        testId={`toolbar-drawer-${drawerAction.id}`}
      >
        <PageHeaderSlotAvailableProvider value={false}>
          <InsideDrawerProvider value={true}>
            <DrawerEscapeProvider value={escapeHandlerRef}>
              <DrawerCloseRequestProvider value={guard.requestClose}>
                <DrawerActionContent
                  {...content}
                  drawerAction={drawerAction}
                  onDirtyChange={guard.setHasUnsavedInput}
                  onFormSuccess={() => {
                    guard.setHasUnsavedInput(false);
                    onSuccess();
                  }}
                />
              </DrawerCloseRequestProvider>
            </DrawerEscapeProvider>
          </InsideDrawerProvider>
        </PageHeaderSlotAvailableProvider>
      </Drawer>
      <UnsavedInputDialog guard={guard} />
    </>
  );
}

/** What a drawer-kind action shows: the target form or detail, or the missing/denied state. Shared by the drawer and by a form shown in place. */
export function DrawerActionContent({
  schema,
  drawerAction,
  drawerScreen,
  drawerInitialValues,
  drawerRecordId,
  drawerDraftRecordId,
  drawerHeadingValues,
  renderDetail,
  userRoles,
  translate,
  onDirtyChange,
  onFormSuccess,
  showCancel,
}: DrawerContentProps & {
  readonly drawerAction: DrawerLikeAction;
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly onFormSuccess: () => void;
  /** Cancel even where the hosting drawer leaves it out (a form shown in place). */
  readonly showCancel?: boolean;
}): ReactNode {
  const hookTranslate = useTranslation();
  if (drawerScreen === undefined) {
    return (
      <ScreenMissingState screenQn={drawerAction.screen} testId="kumiko-toolbar-drawer-not-found" />
    );
  }
  if (!screenAccessAllows(drawerScreen.access, userRoles)) {
    return (
      <ScreenAccessDeniedBanner
        screenQn={drawerAction.screen}
        testId="kumiko-toolbar-drawer-access-denied"
      />
    );
  }
  if (drawerScreen.type === "projectionDetail") {
    if (renderDetail === undefined) {
      return (
        <ScreenMissingState
          screenQn={drawerScreen.id}
          testId="kumiko-toolbar-drawer-detail-unavailable"
        />
      );
    }
    if (drawerRecordId === undefined) {
      return <DrawerDetailWithoutRecord actionId={drawerAction.id} translate={translate} />;
    }
    return renderDetail({
      schema,
      screen: drawerScreen,
      translate,
      entityId: drawerRecordId,
      onDirtyChange,
    });
  }
  const draftRecordId = drawerDraftRecordId ?? drawerRecordId;
  return (
    <ActionFormBody
      schema={schema}
      screen={drawerScreen}
      {...(translate !== undefined && { translate })}
      {...(drawerInitialValues !== undefined && { initialOverrides: drawerInitialValues })}
      {...(draftRecordId !== undefined && { draftRecordId })}
      onSuccess={onFormSuccess}
      onDirtyChange={onDirtyChange}
      {...(showCancel === true && { showCancel })}
      submitLabelFallback={drawerLabelText(
        drawerAction.label,
        translate ?? hookTranslate,
        drawerHeadingValues,
      )}
    />
  );
}

// The detail screen exists, but the row that opened it carried no record id.
function DrawerDetailWithoutRecord({
  actionId,
  translate,
}: {
  readonly actionId: string;
  readonly translate: Translate | undefined;
}): ReactNode {
  const hookTranslate = useTranslation();
  useEffect(() => {
    rendererWarn(
      `[kumiko] drawer action "${actionId}" opened a detail screen without a record id.`,
    );
  }, [actionId]);
  return (
    <RecordNotFoundState
      translate={translate ?? hookTranslate}
      testId="kumiko-toolbar-drawer-detail-no-record-id"
    />
  );
}

// previewSubmitLabel and submitLabelFallback are finished texts; only the screen's label is a key.
function resolveSubmitLabelProps(input: {
  readonly previewSubmitLabel: string | undefined;
  readonly screenSubmitLabelKey: string | undefined;
  readonly submitLabelFallback: string | undefined;
}): { readonly submitLabel?: string; readonly submitLabelText?: string } {
  const { previewSubmitLabel, screenSubmitLabelKey, submitLabelFallback } = input;
  if (previewSubmitLabel !== undefined) return { submitLabelText: previewSubmitLabel };
  if (screenSubmitLabelKey !== undefined) return { submitLabel: screenSubmitLabelKey };
  return submitLabelFallback === undefined ? {} : { submitLabelText: submitLabelFallback };
}

// The preview's style (submitStyleField) wins over the screen's static submitStyle.
function submitVariantProps(
  previewStyle: SubmitStyle | undefined,
  screenStyle: SubmitStyle | undefined,
): { readonly submitVariant?: SubmitStyle } {
  const submitVariant = previewStyle ?? screenStyle;
  return submitVariant === undefined ? {} : { submitVariant };
}

// Same suppression rules as the label star of a required field: hidden by `hideRequiredMarker` and
// the all-fields-required mode, and not doubled on a field that is already `required`.
function MarkedRequiredStar({
  fieldName,
  alreadyRequired,
}: {
  readonly fieldName: string;
  readonly alreadyRequired: boolean;
}): ReactNode {
  const { Text } = usePrimitives();
  const markerHidden = useContext(HideRequiredMarkerContext);
  if (markerHidden || alreadyRequired) return null;
  return (
    <Text variant="required-mark" testId={`field-mark-required-${fieldName}`}>
      *
    </Text>
  );
}

/** Cancel button and unsent mail of one actionForm; both depend on whether a drawer hosts it. */
function useActionFormLeave(
  screen: ActionFormScreenDefinition,
  {
    featureName,
    entityId,
    draftRecordId,
    initialOverrides,
    handoffValues,
    showCancel,
    returnTarget,
  }: {
    readonly featureName: string;
    readonly entityId: string | undefined;
    readonly draftRecordId: string | undefined;
    readonly initialOverrides: Readonly<Record<string, unknown>> | undefined;
    readonly handoffValues: Readonly<Record<string, unknown>> | undefined;
    readonly showCancel: boolean | undefined;
    readonly returnTarget: ReturnType<typeof useReturnTarget>;
  },
) {
  const nav = useNav();
  const user = useOptionalCurrentUser();
  const draftStorage = useDraftStorage();
  const insideDrawer = useInsideDrawer();
  const requestDrawerClose = useDrawerCloseRequest();
  const drawerOmitsCancel = useDrawerOmitsFormCancel();
  // Cancel only makes sense when a navigation target exists, otherwise the
  // button would have nowhere to navigate. cancelTarget wins over redirect;
  // `false` switches the button off explicitly (single-action screens where
  // cancel would just be submit-without-sending).
  // returnTo wins over the declared target when both are present.
  // In a drawer, Cancel goes through the host's close request, so it confirms unsaved input like ×.
  const handleCancel = useMemo<(() => void) | undefined>(() => {
    if (insideDrawer) {
      if (screen.cancelTarget === false) return undefined;
      return drawerOmitsCancel && showCancel !== true ? undefined : requestDrawerClose;
    }
    const target =
      screen.cancelTarget ??
      (screen.redirect !== undefined ? redirectScreenTarget(screen.redirect) : undefined);
    if (target === undefined || target === false) return undefined;
    return () =>
      navigateToReturnOr(nav, returnTarget, () => nav.navigate({ screenId: lastSegment(target) }));
  }, [
    nav,
    screen.redirect,
    screen.cancelTarget,
    drawerOmitsCancel,
    showCancel,
    insideDrawer,
    requestDrawerClose,
    returnTarget,
  ]);
  // Same key as closeDrawer in useDrawerAction, which drops this draft.
  const draftKey = actionFormDraftKey(user, featureName, screen, {
    entityId: entityId ?? nav.route?.entityId,
    prefill: draftRecordId ?? initialOverrides ?? handoffValues,
    searchParams: nav.searchParams,
  });
  const onCancel =
    handleCancel === undefined
      ? undefined
      : (): void => {
          // In a drawer the host asks first and drops the draft when it closes.
          if (!insideDrawer && draftKey !== undefined) draftStorage.clearDraftId(draftKey);
          handleCancel();
        };
  const mailDraftProps = {
    ...(screen.mailto !== undefined && { mailto: screen.mailto }),
    ...(draftKey !== undefined && { mailtoDraftKey: draftKey }),
  };
  return { insideDrawer, mailDraftProps, onCancel };
}

/** Required-field stars and badges beside the labels, undefined when the screen declares neither. */
function fieldLabelAppendix(
  screen: ActionFormScreenDefinition,
  translate: Translate,
  StatusBadge: ReturnType<typeof usePrimitives>["StatusBadge"],
): ((fieldName: string) => ReactNode) | undefined {
  const markedRequiredFields = new Set(
    Object.entries(screen.fields).flatMap(([name, def]) =>
      def.markRequired === true ? [name] : [],
    ),
  );
  if (screen.fieldBadges === undefined && markedRequiredFields.size === 0) return undefined;
  return (fieldName) => {
    const badge = screen.fieldBadges?.[fieldName];
    const marked = markedRequiredFields.has(fieldName);
    if (badge === undefined && !marked) return undefined;
    return (
      <>
        {marked && (
          <MarkedRequiredStar
            fieldName={fieldName}
            alreadyRequired={isRequiredField(screen.fields[fieldName])}
          />
        )}
        {badge !== undefined && (
          <StatusBadge
            value={translate(badge.label)}
            tone={statusToneForOptionTone(badge.tone) ?? "muted"}
            testId={`field-badge-${fieldName}`}
          />
        )}
      </>
    );
  };
}

// Action form body: non-CRUD form driven by a write handler. Reuses
// RenderEdit via a synthesized EntityDefinition + EntityEditScreen
// definition (see action-form-shim.ts for the debt doc). The form mechanics
// (useForm, RenderEdit, DefaultInput, Banner, submit button) are identical
// to entityEdit, only the submit path switches from the CRUD verb to the
// author-declared handler QN + payloadMode="values" (send all form values
// instead of only the changes).
export function ActionFormBody({
  schema,
  screen,
  translate,
  entityId,
  initialOverrides,
  onSuccess,
  onDirtyChange,
  showCancel,
  submitLabelFallback,
  draftRecordId,
}: {
  readonly schema: FeatureSchema;
  readonly screen: ActionFormScreenDefinition;
  readonly translate?: Translate;
  /** Drawer-hosted usage: the record the opening row names; only tells unsent mails apart. */
  readonly draftRecordId?: string;
  /** Record id from the route path; the source of the `load` query's id. */
  readonly entityId?: string;
  /** Row-drawer usage (RowAction kind:"drawer"): prefill extracted
   *  from the clicked row, applied on top of searchParams through the same
   *  renderableFields/sensitive gates (see mergeSearchParamsIntoInitial). */
  readonly initialOverrides?: Readonly<Record<string, unknown>>;
  /** Drawer-hosted usage: called on successful submit so the host closes the
   *  drawer + refetches its list; a declared `screen.redirect` then navigates
   *  (without returnTo, a drawer is no navigation target). */
  readonly onSuccess?: () => void;
  /** Drawer-hosted usage: reports unsaved input so the host can confirm
   *  before discarding it. */
  readonly onDirtyChange?: (dirty: boolean) => void;
  readonly showCancel?: boolean;
  /** Drawer-hosted usage: submit label when the screen declares none (the opening action's label), already translated. */
  readonly submitLabelFallback?: string;
}): ReactNode {
  const locale = useLocale().locale();
  const { Banner, StatusBadge } = usePrimitives();
  // Unused when drawer-hosted — onSuccess wins below first.
  const returnTarget = useReturnTarget(screen.id);
  const pendingHandoff = useHandoffForScreen(screen.id);
  // A drawer-hosted form is not a navigation target, so it never takes a handoff.
  const handoff = onSuccess === undefined ? pendingHandoff : undefined;
  // The handoff wraps one submit; a form that stays open afterwards writes to its own handler again.
  const [consumedHandoff, setConsumedHandoff] = useState<typeof handoff>(undefined);
  const submitThrough =
    consumedHandoff !== undefined && consumedHandoff === handoff
      ? undefined
      : handoff?.submitThrough;
  const buildSubmitThroughPayload = useCallback(
    (_snapshot: FormSnapshot<FormValues>, shapedValues: unknown): unknown =>
      submitThrough === undefined
        ? undefined
        : { ...submitThrough.wrap, [submitThrough.valuesKey]: shapedValues },
    [submitThrough],
  );
  const {
    synthEntity,
    synthScreen,
    carriedInput,
    currencyLoading,
    currencyUnresolved,
    loadState,
    aiAssistPayload,
    initial,
    derivedInitial,
  } = useActionFormValues(screen, { entityId, initialOverrides, handoffValues: handoff?.values });
  const summaryLoadValues = loadState?.status === "ready" ? loadState.summaryValues : undefined;
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const summary = useMemo(
    () =>
      resolveActionFormSummary(
        screen.summary,
        { ...summaryLoadValues, ...initialOverrides },
        effectiveTranslate,
        locale,
      ),
    [screen.summary, summaryLoadValues, initialOverrides, effectiveTranslate, locale],
  );
  const [previewGate, setPreviewGate] = useState<PreviewSubmitGate | undefined>(undefined);
  const [previewSubmitLabel, setPreviewSubmitLabel] = useState<string | undefined>(undefined);
  const [previewSubmitStyle, setPreviewSubmitStyle] = useState<SubmitStyle | undefined>(undefined);
  const confirmAndLabels = useActionFormConfirmAndLabels(
    screen,
    schema.featureName,
    effectiveTranslate,
  );
  const { success, formEpoch, previewReloadCount, handleSubmitted, handleDirtyChange } =
    useActionFormSubmit({
      schema,
      screen,
      translate: effectiveTranslate,
      returnTarget,
      handoff,
      setConsumedHandoff,
      refetchLoadedValues: loadState?.status === "ready" ? loadState.refetch : undefined,
      resetConfirmation: confirmAndLabels.resetConfirmation,
      onSuccess,
      onDirtyChange,
    });
  const { insideDrawer, mailDraftProps, onCancel } = useActionFormLeave(screen, {
    featureName: schema.featureName,
    entityId,
    draftRecordId,
    initialOverrides,
    handoffValues: handoff?.values,
    showCancel,
    returnTarget,
  });
  // Rendering the form before a tenant-declared currency lands would show the
  // fallback and, on a fast click, submit it — hold instead.
  if (currencyLoading) {
    return <QueryLoadingBanner />;
  }
  if (currencyUnresolved) {
    return (
      <ScreenStateFrame>
        <Banner padded variant="error" testId="kumiko-screen-currency-unresolved">
          The tenant currency could not be loaded, so this form cannot be submitted.
        </Banner>
      </ScreenStateFrame>
    );
  }
  if (loadState !== undefined && loadState.status !== "ready") {
    return (
      <ScreenStateFrame>
        <ActionFormLoadStatus
          state={loadState}
          screenId={screen.id}
          translate={effectiveTranslate}
        />
      </ScreenStateFrame>
    );
  }
  const { preview } = screen;
  const submitLabelProps = resolveSubmitLabelProps({
    previewSubmitLabel,
    screenSubmitLabelKey: screen.submitLabel,
    submitLabelFallback,
  });
  const renderPreview = (values: FormValues): ReactNode =>
    preview === undefined ? null : (
      <ActionFormPreviewPanel
        preview={preview}
        schema={schema}
        fields={screen.fields}
        layoutSections={screen.layout.sections}
        {...(screen.writeExcludedFields !== undefined && {
          writeExcludedFields: screen.writeExcludedFields,
        })}
        values={values}
        translate={effectiveTranslate}
        locale={locale}
        onSubmitGate={setPreviewGate}
        onSubmitLabel={setPreviewSubmitLabel}
        onSubmitStyle={setPreviewSubmitStyle}
        reloadCount={previewReloadCount}
        concealed={success !== undefined}
      />
    );
  const labelAppendix = fieldLabelAppendix(screen, effectiveTranslate, StatusBadge);
  const previewSlots: ReturnType<typeof previewSlotProps> =
    preview === undefined ? {} : previewSlotProps(preview, renderPreview);
  const { extras } = confirmAndLabels;
  const { formLink } = screen;
  const belowSections =
    extras === undefined && formLink === undefined
      ? undefined
      : (values: FormValues): ReactNode => (
          <>
            {previewSlots.belowSections?.(values)}
            {extras?.(values)}
            {formLink !== undefined && (
              <ActionFormLink link={formLink} translate={effectiveTranslate} />
            )}
          </>
        );
  return (
    <AiAssistPayloadProvider value={aiAssistPayload}>
      <RenderEdit
        key={formEpoch}
        screen={synthScreen}
        entity={synthEntity}
        featureName={schema.featureName}
        initial={derivedInitial}
        {...(screen.derive !== undefined && { formDerivation: screen })}
        {...(screen.fillOnChange !== undefined && { fillOnChange: screen.fillOnChange })}
        {...mailDraftProps}
        actionFormScreenQn={qualifyScreenId(schema.featureName, screen.id)}
        seedQueryOptionDefaults
        {...(screen.valueDisplay !== undefined && { valueDisplay: screen.valueDisplay })}
        // Extension sections in the actionForm see the initial form values
        // (incl. searchParams prefill, e.g. ?incidentId=...) as initialValues;
        // unlike entityEdit there is no record they could draw context from.
        extensionInitialValues={initial}
        {...((screen.submitPrefilled === true || submitThrough !== undefined) && {
          submitWithoutChanges: hiddenRequiredFieldsFilled(synthScreen, screen.fields, initial),
        })}
        // Carried input is the user's own edit even though it now seeds the form, so it may be sent as is.
        {...(carriedInput !== undefined && { submitWithoutChanges: true })}
        {...((success !== undefined || screen.infoBand !== undefined) && {
          leadContent: (
            <>
              {screen.infoBand !== undefined && (
                <Banner
                  variant="assist"
                  icon="sparkles"
                  density="compact"
                  testId="kumiko-screen-action-form-info-band"
                >
                  {effectiveTranslate(screen.infoBand)}
                </Banner>
              )}
              {success !== undefined && <ActionFormSuccessBanner success={success} />}
            </>
          ),
        })}
        {...(labelAppendix !== undefined && { labelAppendix })}
        writeCommand={submitThrough?.handler ?? screen.handler}
        payloadMode="values"
        {...(submitThrough !== undefined && {
          buildPayload: buildSubmitThroughPayload,
          serverFieldPathPrefix: `${submitThrough.valuesKey}.`,
        })}
        onSubmit={handleSubmitted}
        {...(onCancel !== undefined && { onCancel })}
        onDirtyChange={handleDirtyChange}
        {...((insideDrawer || screenFillsHeight(screen)) && { fillScreenHeight: true })}
        {...submitLabelProps}
        {...submitVariantProps(previewSubmitStyle, screen.submitStyle)}
        {...(screen.footerActions !== undefined && { footerActions: screen.footerActions })}
        {...(screen.fieldDescriptions !== undefined && {
          fieldDescription: fieldDescriptionResolver(
            screen.fieldDescriptions,
            effectiveTranslate,
            confirmAndLabels.labelledValues,
          ),
        })}
        {...(summary !== undefined && { summary })}
        {...((previewGate !== undefined || confirmAndLabels.confirmBlocked) && {
          submitBlocked: true,
        })}
        {...(previewGate?.reason !== undefined && {
          submitBlockedReason: effectiveTranslate(previewGate.reason),
        })}
        {...previewSlots}
        {...(belowSections !== undefined && { belowSections })}
        {...(translate !== undefined && { translate })}
      />
    </AiAssistPayloadProvider>
  );
}
