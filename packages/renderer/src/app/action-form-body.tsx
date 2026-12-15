import type {
  ActionFormScreenDefinition,
  RowActionDrawer,
  ToolbarAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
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
import { withDerivedValues } from "../components/form-derivation-patch.ts";
import { RenderEdit } from "../components/render-edit.tsx";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import { rendererWarn } from "../dev-console.ts";
import {
  type Dispatcher,
  type FormSnapshot,
  type FormValues,
  resolveFieldText,
  type SubmitResult,
  type Translate,
} from "../headless/index.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import {
  DrawerCloseRequestProvider,
  DrawerEscapeProvider,
  InsideDrawerProvider,
  useDrawerCloseRequest,
  useInsideDrawer,
} from "../inside-drawer.ts";
import { PageHeaderSlotAvailableProvider } from "../page-header-slot.ts";
import { usePrimitives } from "../primitives.tsx";
import { HideRequiredMarkerContext } from "../required-marker-context.ts";
import { screenFillsHeight } from "../screen-fills-height.ts";
import { statusToneForOptionTone } from "../status-tone.ts";
import { parseActionFormDownloads } from "./action-form-downloads.ts";
import { useActionFormConfirmAndLabels } from "./action-form-extras.tsx";
import {
  ActionFormPreviewPanel,
  type PreviewSubmitGate,
  previewSlotProps,
  type SubmitStyle,
} from "./action-form-preview.tsx";
import {
  actionFormSubmittableFields,
  synthesizeActionFormEntity,
  synthesizeActionFormScreen,
} from "./action-form-shim.ts";
import {
  ActionFormLoadStatus,
  ActionFormSuccessBanner,
  type ActionFormSuccessState,
  DEFAULT_LOAD_ID_PARAM,
  isSecretFormField,
  resolveActionFormRecordId,
  resolveSuccessFacts,
  useActionFormLoad,
} from "./action-form-support.tsx";
import { useAppFeatures } from "./app-features-context.tsx";
import { useClientActionRuntime } from "./client-actions.tsx";
import {
  mergeSearchParamsIntoInitial,
  tenantCurrencyMoneyFieldNames,
  useMoneyCurrencyOverrides,
} from "./entity-edit-prefill.ts";
import type { FeatureSchema } from "./feature-schema.ts";
import { hiddenRequiredFieldsFilled, isRequiredField, layoutFieldNames } from "./layout-fields.ts";
import { type NavApi, useHandoffForScreen, useNav } from "./nav.tsx";
import { hasFlatDetailHeader } from "./projection-detail-flat-header.ts";
import type { ProjectionDetailScreenWithTarget } from "./projection-detail-states.tsx";
import { lastSegment } from "./qn.ts";
import { qualifyScreenId } from "./qualify-screen-id.ts";
import { QueryLoadingBanner } from "./query-state-banners.tsx";
import {
  navigateToReturn,
  navigateToReturnOr,
  useCarriedReturnInput,
  useReturnHost,
  useReturnTarget,
} from "./return-to.tsx";
import { resolveRowText } from "./row-actions.ts";
import { screenAccessAllows } from "./screen-access.ts";
import {
  formatSummaryParams,
  navigateAfterDrawerSubmit,
  navigateToRedirectTarget,
  RecordNotFoundState,
  redirectScreenTarget,
  redirectTargetAvailable,
  resolveActionFormSummary,
  resolveRedirectTarget,
  resolveSuccessItems,
  resolveSuccessLinks,
  resolveSuccessMessageParams,
  returnToWinsOverRedirect,
  ScreenAccessDeniedBanner,
  ScreenMissingState,
} from "./screen-shared.tsx";
import { UnsavedInputDialog, useUnsavedInputGuard } from "./unsaved-input-guard.tsx";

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

export function useDrawerAction(schema: FeatureSchema): {
  readonly drawerAction: DrawerLikeAction | null;
  readonly drawerScreen: DrawerTargetScreen | undefined;
  readonly drawerInitialValues: Readonly<Record<string, unknown>> | undefined;
  readonly drawerRecordId: string | undefined;
  readonly drawerHeadingValues: Readonly<Record<string, unknown>> | undefined;
  readonly openDrawer: (
    action: DrawerLikeAction,
    initialValues?: Readonly<Record<string, unknown>>,
    recordId?: string,
    headingValues?: Readonly<Record<string, unknown>>,
  ) => void;
  readonly closeDrawer: () => void;
} {
  const [drawerState, setDrawerState] = useState<{
    readonly action: DrawerLikeAction;
    readonly initialValues: Readonly<Record<string, unknown>> | undefined;
    readonly recordId: string | undefined;
    readonly headingValues: Readonly<Record<string, unknown>> | undefined;
  } | null>(null);
  const drawerAction = drawerState?.action ?? null;
  const drawerScreen = useMemo(() => {
    if (drawerAction === null) return undefined;
    // Same same-feature, short-id resolution as runNavigate — the drawer's
    // `screen` reference is scoped to schema.screens, not cross-feature.
    return schema.screens.find(
      (s): s is DrawerTargetScreen =>
        (s.type === "actionForm" || s.type === "projectionDetail") &&
        lastSegment(s.id) === drawerAction.screen,
    );
  }, [drawerAction, schema.screens]);
  const openDrawer = useCallback(
    (
      action: DrawerLikeAction,
      initialValues?: Readonly<Record<string, unknown>>,
      recordId?: string,
      headingValues?: Readonly<Record<string, unknown>>,
    ) => setDrawerState({ action, initialValues, recordId, headingValues }),
    [],
  );
  const closeDrawer = useCallback(() => setDrawerState(null), []);
  return {
    drawerAction,
    drawerScreen,
    drawerInitialValues: drawerState?.initialValues,
    drawerRecordId: drawerState?.recordId,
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
        : typeof action.label === "string"
          ? translate(action.label, params)
          : resolveRowText(action.label, translate, headingValues ?? {}),
    subtitle: action.subtitle === undefined ? undefined : translate(action.subtitle, params),
  };
}

export function DrawerHost({
  schema,
  drawerAction,
  drawerScreen,
  drawerInitialValues,
  drawerRecordId,
  drawerHeadingValues,
  renderDetail,
  userRoles,
  translate,
  onClose,
  onSuccess,
}: {
  readonly schema: FeatureSchema;
  readonly drawerAction: DrawerLikeAction | null;
  readonly drawerScreen: DrawerTargetScreen | undefined;
  readonly drawerInitialValues?: Readonly<Record<string, unknown>>;
  readonly drawerRecordId?: string;
  /** Feeds only the `{name}` placeholders of title and subtitle, never the form values. */
  readonly drawerHeadingValues?: Readonly<Record<string, unknown>>;
  /** Required for a projectionDetail target; the host owns the import that avoids a module cycle. */
  readonly renderDetail?: DrawerDetailRenderer;
  readonly userRoles: readonly string[] | undefined;
  readonly translate?: Translate;
  readonly onClose: () => void;
  readonly onSuccess: () => void;
}): ReactNode {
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
                  schema={schema}
                  drawerAction={drawerAction}
                  drawerScreen={drawerScreen}
                  {...(drawerInitialValues !== undefined && { drawerInitialValues })}
                  {...(drawerRecordId !== undefined && { drawerRecordId })}
                  drawerHeadingValues={drawerHeadingValues}
                  {...(renderDetail !== undefined && { renderDetail })}
                  userRoles={userRoles}
                  {...(translate !== undefined && { translate })}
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
  drawerHeadingValues,
  renderDetail,
  userRoles,
  translate,
  onDirtyChange,
  onFormSuccess,
  showCancel,
}: {
  readonly schema: FeatureSchema;
  readonly drawerAction: DrawerLikeAction;
  readonly drawerScreen: DrawerTargetScreen | undefined;
  readonly drawerInitialValues?: Readonly<Record<string, unknown>>;
  readonly drawerRecordId?: string;
  /** Feeds the `{name}` placeholders of a `{ key, params }` action label used as submit label. */
  readonly drawerHeadingValues?: Readonly<Record<string, unknown>> | undefined;
  readonly renderDetail?: DrawerDetailRenderer;
  readonly userRoles: readonly string[] | undefined;
  readonly translate?: Translate;
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly onFormSuccess: () => void;
  /** The form always offers Cancel (through the host's close request), not only with `cancelInDrawer`. */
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
    return renderDetailTarget({
      actionId: drawerAction.id,
      schema,
      screen: drawerScreen,
      translate,
      entityId: drawerRecordId,
      renderDetail,
      onDirtyChange,
    });
  }
  return (
    <ActionFormBody
      schema={schema}
      screen={drawerScreen}
      {...(translate !== undefined && { translate })}
      {...(drawerInitialValues !== undefined && { initialOverrides: drawerInitialValues })}
      onSuccess={onFormSuccess}
      onDirtyChange={onDirtyChange}
      {...(showCancel === true && { showCancel })}
      submitLabelFallback={
        typeof drawerAction.label === "string"
          ? (translate ?? hookTranslate)(drawerAction.label)
          : resolveRowText(
              drawerAction.label,
              translate ?? hookTranslate,
              drawerHeadingValues ?? {},
            )
      }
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

function renderDetailTarget(input: {
  readonly actionId: string;
  readonly schema: FeatureSchema;
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly translate: Translate | undefined;
  readonly entityId: string | undefined;
  readonly renderDetail: DrawerDetailRenderer | undefined;
  readonly onDirtyChange: (dirty: boolean) => void;
}): ReactNode {
  const { actionId, schema, screen, translate, entityId, renderDetail, onDirtyChange } = input;
  if (renderDetail === undefined) {
    return (
      <ScreenMissingState screenQn={screen.id} testId="kumiko-toolbar-drawer-detail-unavailable" />
    );
  }
  if (entityId === undefined) {
    return <DrawerDetailWithoutRecord actionId={actionId} translate={translate} />;
  }
  return renderDetail({ schema, screen, translate, entityId, onDirtyChange });
}

// A failed placeholder lookup still delivers the message, with the raw submitted values.
function deliverSuccessMessage(input: {
  readonly screen: ActionFormScreenDefinition;
  readonly featureName: string;
  readonly values: FormValues;
  readonly dispatcher: Dispatcher;
  readonly locale: string;
  readonly translate: Translate;
  readonly deliver: (text: string) => void;
}): void {
  const { screen, values, locale } = input;
  const messageKey = screen.successMessage;
  if (messageKey === undefined) return;
  const show = (params: Record<string, string>): void =>
    input.deliver(input.translate(messageKey, params));
  void resolveSuccessMessageParams(screen, input.featureName, values, input.dispatcher, locale)
    .then(show)
    .catch(() => show(formatSummaryParams(values, locale)));
}

// Without a message of its own, a form that resets, redirects or declares success content still confirms the write.
function showsDefaultSuccess(screen: ActionFormScreenDefinition, resultData: unknown): boolean {
  return (
    declaresSuccessContent(screen) ||
    screen.resetOnSuccess === true ||
    screen.redirect !== undefined ||
    parseActionFormDownloads(resultData).length > 0
  );
}

function declaresSuccessContent(screen: ActionFormScreenDefinition): boolean {
  return (
    (screen.successLinks?.length ?? 0) > 0 ||
    (screen.successFacts?.length ?? 0) > 0 ||
    screen.successItems !== undefined
  );
}

function buildSuccessState(
  text: string,
  screen: ActionFormScreenDefinition,
  resultData: unknown,
  context: {
    readonly schema: FeatureSchema;
    readonly appFeatures: readonly FeatureSchema[];
    readonly nav: NavApi;
    readonly translate: Translate;
    readonly locale: string;
  },
): ActionFormSuccessState {
  const { schema, appFeatures, nav, translate, locale } = context;
  return {
    text,
    links: resolveSuccessLinks(
      screen.successLinks,
      resultData,
      schema,
      appFeatures,
      nav,
      translate,
    ),
    facts: resolveSuccessFacts(screen.successFacts, resultData, translate, locale),
    items: resolveSuccessItems(
      screen.successItems,
      resultData,
      schema,
      appFeatures,
      nav,
      translate,
    ),
    downloads: parseActionFormDownloads(resultData),
  };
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
}: {
  readonly schema: FeatureSchema;
  readonly screen: ActionFormScreenDefinition;
  readonly translate?: Translate;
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
  /** Drawer-hosted usage: Cancel (through the host's close request) even without `cancelInDrawer`. */
  readonly showCancel?: boolean;
  /** Drawer-hosted usage: submit label when the screen declares none (the opening action's label), already translated. */
  readonly submitLabelFallback?: string;
}): ReactNode {
  const nav = useNav();
  const appFeatures = useAppFeatures();
  const insideDrawer = useInsideDrawer();
  const requestDrawerClose = useDrawerCloseRequest();
  const locale = useLocale().locale();
  const { Banner, StatusBadge } = usePrimitives();
  // Unused when drawer-hosted — onSuccess wins below first.
  const returnTarget = useReturnTarget(screen.id);
  const submittableFields = useMemo(() => actionFormSubmittableFields(screen), [screen]);
  const synthEntity = useMemo(
    () => synthesizeActionFormEntity(submittableFields),
    [submittableFields],
  );
  const synthScreen = useMemo(() => synthesizeActionFormScreen(screen), [screen]);
  const pendingHandoff = useHandoffForScreen(screen.id);
  // A drawer-hosted form is not a navigation target, so it never takes a handoff.
  const handoff = onSuccess === undefined ? pendingHandoff : undefined;
  const handoffValues = handoff?.values;
  const carriedInput = useCarriedReturnInput(useReturnHost());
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
  // This screen has no entity, so a money field here declares its own currency
  // source (boot-enforced) — without one the form would seed a bare
  // `0` the handler's schema rejects. When a tenant-declared field's config
  // query errors or holds no value there is no entity default to use, and
  // submitting a guessed currency would mis-book the amount — block instead.
  const tenantCurrencyFieldNames = useMemo(
    () => tenantCurrencyMoneyFieldNames(screen.fields),
    [screen.fields],
  );
  const {
    overrides: moneyCurrencyOverrides,
    loading: currencyLoading,
    unresolved: currencyUnresolved,
  } = useMoneyCurrencyOverrides(screen.fields, tenantCurrencyFieldNames, undefined);
  const loadableFieldNames = useMemo(
    () =>
      Object.entries(submittableFields)
        .filter(([, field]) => !isSecretFormField(field))
        .map(([name]) => name),
    [submittableFields],
  );
  const loadPrefill = initialOverrides ?? handoffValues;
  const loadRecordId =
    screen.load !== undefined
      ? resolveActionFormRecordId({
          routeEntityId: entityId,
          prefill: loadPrefill,
          searchParams: nav.searchParams,
          idParam: screen.load.idParam,
        })
      : undefined;
  const loadState = useActionFormLoad(
    screen.load,
    loadRecordId,
    loadableFieldNames,
    screen.summary?.paramsFromLoad,
    loadPrefill,
  );
  // What an aiAssist query gets besides its chip params: the same context the form loads with.
  const aiAssistPayload = useMemo((): Readonly<Record<string, unknown>> => {
    if (screen.load === undefined) return loadPrefill ?? {};
    const idPart =
      screen.load.singleton === true
        ? {}
        : { [screen.load.idParam ?? DEFAULT_LOAD_ID_PARAM]: loadRecordId };
    return { ...(screen.load.passPrefill === true && loadPrefill), ...idPart };
  }, [screen.load, loadPrefill, loadRecordId]);
  const loadedValues = loadState?.status === "ready" ? loadState.values : undefined;
  const summaryLoadValues = loadState?.status === "ready" ? loadState.summaryValues : undefined;
  const refetchLoadedValues = loadState?.status === "ready" ? loadState.refetch : undefined;
  const initial = useMemo(() => {
    // With `load` the loaded record is the only source of values: a crafted link
    // or a row's params must not seed fields the record would otherwise own.
    const prefillSources =
      screen.load !== undefined
        ? { searchParams: {}, urlPrefillFields: undefined }
        : {
            searchParams: nav.searchParams,
            urlPrefillFields: screen.urlPrefillFields,
            ...(initialOverrides !== undefined && { drawerOverrides: initialOverrides }),
            ...(handoffValues !== undefined && { handoffValues }),
          };
    return {
      ...mergeSearchParamsIntoInitial(submittableFields, {
        ...prefillSources,
        renderableFields: layoutFieldNames(synthScreen),
        ...(moneyCurrencyOverrides !== undefined && { moneyCurrencyOverrides }),
      }),
      ...loadedValues,
      // Typed by the user before a returnTo round trip, so it wins over the record.
      ...carriedInput,
    };
  }, [
    carriedInput,
    submittableFields,
    screen.load,
    screen.urlPrefillFields,
    nav.searchParams,
    synthScreen,
    moneyCurrencyOverrides,
    initialOverrides,
    handoffValues,
    loadedValues,
  ]);
  const derivedInitial = useMemo(
    () => withDerivedValues(initial, screen.derive !== undefined ? screen : undefined),
    [initial, screen],
  );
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
  const dispatcher = useDispatcher();
  const [success, setSuccess] = useState<ActionFormSuccessState | undefined>(undefined);
  // Bumped after a successful submit with resetOnSuccess: remounts RenderEdit, which
  // re-seeds the form from `initial` (prefill kept, typed values cleared).
  const [formEpoch, setFormEpoch] = useState(0);
  const [previewReloadCount, setPreviewReloadCount] = useState(0);
  const [previewGate, setPreviewGate] = useState<PreviewSubmitGate | undefined>(undefined);
  const [previewSubmitLabel, setPreviewSubmitLabel] = useState<string | undefined>(undefined);
  const [previewSubmitStyle, setPreviewSubmitStyle] = useState<SubmitStyle | undefined>(undefined);
  const confirmAndLabels = useActionFormConfirmAndLabels(
    screen,
    schema.featureName,
    effectiveTranslate,
  );
  const { resetConfirmation } = confirmAndLabels;
  // A slow label lookup of an earlier submit must not overwrite the banner of a later one.
  const successSequence = useRef(0);
  useEffect(
    () => () => {
      successSequence.current += 1;
    },
    [],
  );
  const { notify } = useClientActionRuntime();
  const handleSubmitted = useCallback(
    (result: SubmitResult<unknown>, values: FormValues) => {
      successSequence.current += 1;
      const sequence = successSequence.current;
      setSuccess(undefined);
      if (!result.isSuccess) return;
      resetConfirmation();
      // An onlyWith redirect whose payload field is missing keeps the form open on its success box.
      const redirect =
        screen.redirect !== undefined && redirectTargetAvailable(screen.redirect, result.data)
          ? screen.redirect
          : undefined;
      setConsumedHandoff(handoff);
      const resolveMessage = (deliver: (text: string) => void): void =>
        deliverSuccessMessage({
          screen,
          featureName: schema.featureName,
          values,
          dispatcher,
          locale,
          translate: effectiveTranslate,
          deliver,
        });
      // A redirect or a closing drawer leaves the form, so the success box would never be seen: toast the message.
      if (redirect !== undefined || onSuccess !== undefined) {
        resolveMessage((text) => notify?.({ tone: "success", text }));
      }
      if (onSuccess !== undefined) {
        onSuccess();
        navigateAfterDrawerSubmit({
          nav,
          redirect,
          resultData: result.data,
          schema,
          appFeatures,
        });
        return;
      }
      if (redirect === undefined) {
        const publish = (text: string): void => {
          if (successSequence.current !== sequence) return;
          setSuccess(
            buildSuccessState(text, screen, result.data, {
              schema,
              appFeatures,
              nav,
              translate: effectiveTranslate,
              locale,
            }),
          );
        };
        if (screen.successMessage !== undefined) {
          resolveMessage(publish);
        } else if (showsDefaultSuccess(screen, result.data)) {
          publish(effectiveTranslate("kumiko.actionForm.success"));
        }
        if (screen.resetOnSuccess === true) {
          // A loaded record is stale after the write: reseed the form from the fresh one.
          const remountForm = (): void => setFormEpoch((epoch) => epoch + 1);
          if (refetchLoadedValues === undefined) remountForm();
          else void refetchLoadedValues().finally(remountForm);
        } else {
          setPreviewReloadCount((count) => count + 1);
          // The saved record differs from what the form was seeded with; the next open must not show the old one.
          void refetchLoadedValues?.();
        }
      }
      // Without a redirect the form stays put; returnTo only replaces an existing
      // navigation, and never one to a record screen (see redirectTargetsRecord).
      if (redirect !== undefined) {
        if (returnToWinsOverRedirect(returnTarget, redirect, schema, appFeatures)) {
          navigateToReturn(nav, returnTarget);
        } else {
          navigateToRedirectTarget(
            nav,
            resolveRedirectTarget(redirect, result.data, schema, appFeatures),
          );
        }
      }
    },
    [
      nav,
      screen,
      onSuccess,
      schema,
      appFeatures,
      returnTarget,
      dispatcher,
      locale,
      effectiveTranslate,
      notify,
      refetchLoadedValues,
      handoff,
      resetConfirmation,
    ],
  );
  // The success box disappears with the next edit; a submit clears it itself.
  const handleDirtyChange = useCallback(
    (dirty: boolean) => {
      if (dirty) {
        successSequence.current += 1;
        setSuccess(undefined);
      }
      onDirtyChange?.(dirty);
    },
    [onDirtyChange],
  );
  // Cancel only makes sense when a navigation target exists, otherwise the
  // button would have nowhere to navigate. cancelTarget wins over redirect;
  // `false` switches the button off explicitly (single-action screens where
  // cancel would just be submit-without-sending).
  // returnTo wins over the declared target when both are present.
  // A drawer closes through its × / Esc (which confirms unsaved input), so its footer has no Cancel
  // unless the screen opts in with `cancelInDrawer`, which routes Cancel through that same request.
  const handleCancel = useMemo<(() => void) | undefined>(() => {
    if (insideDrawer) {
      return screen.cancelInDrawer === true || showCancel === true ? requestDrawerClose : undefined;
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
    screen.cancelInDrawer,
    showCancel,
    insideDrawer,
    requestDrawerClose,
    returnTarget,
  ]);
  // Rendering the form before a tenant-declared currency lands would show the
  // fallback and, on a fast click, submit it — hold instead.
  if (currencyLoading) {
    return <QueryLoadingBanner />;
  }
  if (currencyUnresolved) {
    return (
      <Banner padded variant="error" testId="kumiko-screen-currency-unresolved">
        The tenant currency could not be loaded, so this form cannot be submitted.
      </Banner>
    );
  }
  if (loadState !== undefined && loadState.status !== "ready") {
    return (
      <ActionFormLoadStatus state={loadState} screenId={screen.id} translate={effectiveTranslate} />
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
  const markedRequiredFields = new Set(
    Object.entries(screen.fields).flatMap(([name, def]) =>
      def.markRequired === true ? [name] : [],
    ),
  );
  const previewSlots: ReturnType<typeof previewSlotProps> =
    preview === undefined ? {} : previewSlotProps(preview, renderPreview);
  const { extras } = confirmAndLabels;
  const belowSections =
    extras === undefined
      ? undefined
      : (values: FormValues): ReactNode => (
          <>
            {previewSlots.belowSections?.(values)}
            {extras(values)}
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
        {...((screen.fieldBadges !== undefined || markedRequiredFields.size > 0) && {
          labelAppendix: (fieldName: string) => {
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
                    value={effectiveTranslate(badge.label)}
                    tone={statusToneForOptionTone(badge.tone) ?? "muted"}
                    testId={`field-badge-${fieldName}`}
                  />
                )}
              </>
            );
          },
        })}
        writeCommand={submitThrough?.handler ?? screen.handler}
        payloadMode="values"
        {...(submitThrough !== undefined && {
          buildPayload: buildSubmitThroughPayload,
          serverFieldPathPrefix: `${submitThrough.valuesKey}.`,
        })}
        onSubmit={handleSubmitted}
        {...(handleCancel !== undefined && { onCancel: handleCancel })}
        onDirtyChange={handleDirtyChange}
        {...((insideDrawer || screenFillsHeight(screen)) && { fillScreenHeight: true })}
        {...submitLabelProps}
        {...submitVariantProps(previewSubmitStyle, screen.submitStyle)}
        {...(screen.footerActions !== undefined && { footerActions: screen.footerActions })}
        formErrorOnTop
        {...(screen.fieldDescriptions !== undefined && {
          fieldDescription: (fieldName: string, values: FormValues) => {
            const ref = screen.fieldDescriptions?.[fieldName];
            if (ref === undefined) return undefined;
            const { text, complete } = resolveFieldText(
              ref,
              confirmAndLabels.labelledValues(values),
              effectiveTranslate,
            );
            return complete ? text : undefined;
          },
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
