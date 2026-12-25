import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useCallback, useState } from "react";
import { pageHelpButtonOf } from "../components/page-help-button.tsx";
import { useRelatedListCellEditor } from "../components/related-list-cell-editor.ts";
import { RenderEdit } from "../components/render-edit.tsx";
import {
  WriteFormDirtyReporterProvider,
  WriteFormRegistryProvider,
} from "../components/write-form-registry.ts";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import { useUserRoles } from "../context/user-roles-context.tsx";
import type { Translate } from "../headless/index.ts";
import { useViewerTimeZone } from "../hooks/use-viewer-time-zone.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import { FlushDrawerBodyProvider } from "../inside-drawer.ts";
import { usePageHeaderCompact, usePageHeaderSlotAvailable } from "../page-header-slot.ts";
import { usePrimitives } from "../primitives.tsx";
import type { DrawerDetailRenderer } from "./action-form-body.tsx";
import { useAppFeatures } from "./app-features-context.tsx";
import { useClientActionRuntime } from "./client-actions.tsx";
import { DrawerDetailScope } from "./drawer-detail-scope.tsx";
import type { ErrorNotice } from "./error-reference.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import { useNav } from "./nav.tsx";
import { detailEditLayoutProps } from "./projection-detail-edit-layout.ts";
import { hasFlatDetailHeader } from "./projection-detail-flat-header.ts";
import {
  PinnedPrimaryAction,
  ProjectionDetailFooterForm,
  useDetailScreenWithoutFooter,
} from "./projection-detail-footer.tsx";
import { detailStepsInTabProps } from "./projection-detail-guidance.tsx";
import { hasRecordGuidance } from "./projection-detail-guidance-data.ts";
import { footerPrimaryOf } from "./projection-detail-header.tsx";
import { isShownOnTab } from "./projection-detail-header-model.ts";
import {
  type DetailRegionModel,
  deriveDetailRegionPieces,
  renderDetailHeaderContent,
  renderDetailTabStrip,
  renderFlatDetailHeader,
} from "./projection-detail-header-region.tsx";
import { InPlaceActionForm } from "./projection-detail-inplace-form.tsx";
import {
  type ProjectionDetailScreenWithTarget,
  renderDetailQueryError,
  renderMissingIdBanner,
  renderRecordNotFound,
} from "./projection-detail-states.tsx";
import { renderProjectionDrawerHost } from "./projection-drawer-host.tsx";
import { QueryLoadingBanner } from "./query-state-banners.tsx";
import { useReferenceLinkResolver } from "./reference-link.ts";
import { useReturnHost, useReturnTarget } from "./return-to.tsx";
import { useDetailDrawerState } from "./use-detail-drawer-state.ts";
import { useProjectionDetailActions } from "./use-projection-detail-actions.ts";
import { useProjectionDetailData } from "./use-projection-detail-data.ts";
import { useProjectionDetailLayout } from "./use-projection-detail-layout.ts";
import { useRelatedListTabCounts } from "./use-related-list-tab-counts.ts";

// Detail opened from a row action inside a Drawer: own tab state, own record id.
export const renderDetailInDrawer: DrawerDetailRenderer = ({
  schema,
  screen,
  translate,
  entityId,
  onDirtyChange,
}) => (
  <DrawerDetailScope key={entityId}>
    <ProjectionDetailBody
      schema={schema}
      screen={screen}
      entityId={entityId}
      onDirtyChange={onDirtyChange}
      scrollContentOnly
      {...(translate !== undefined && { translate })}
    />
  </DrawerDetailScope>
);

// The badge edit is the related list's cell edit applied to the one record on screen.
function useHeaderStatusEditor(args: {
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly schema: FeatureSchema;
  readonly record: Readonly<Record<string, unknown>> | null | undefined;
  readonly translate: Translate;
  readonly refetch: () => Promise<void>;
  readonly onError: (notice: ErrorNotice | null) => void;
}) {
  const { screen, schema, record, translate, refetch, onError } = args;
  const statusField = screen.header?.status;
  const edit = screen.header?.statusEdit;
  const columns =
    statusField === undefined || edit === undefined ? [] : [{ field: statusField, edit }];
  const cellEditor = useRelatedListCellEditor({
    columns,
    sourceEntity: edit === undefined ? undefined : schema.entities[edit.entity],
    feature: schema.featureName,
    entityName: edit?.entity,
    translate,
    refetch,
    onError,
  });
  const recordId = record?.["id"];
  const statusEditor =
    statusField !== undefined && typeof recordId === "string" && record
      ? cellEditor?.({ id: recordId, values: record }, statusField)
      : undefined;
  return statusEditor;
}

function useDetailActionError(reloadDetailData: () => Promise<boolean>) {
  // Header actions render outside RenderEdit, so the detail itself owns the
  // state that surfaces their failures.
  const [actionError, setActionError] = useState<ErrorNotice | null>(null);
  // Every successful write of this detail reloads it (footer and header actions, related-list row
  // actions and inline cell edits through reloadHost), so the reload is where a stale failure goes.
  const reloadDetailForSections = useCallback(async (): Promise<boolean> => {
    setActionError(null);
    return reloadDetailData();
  }, [reloadDetailData]);
  const reloadDetail = useCallback(async (): Promise<void> => {
    await reloadDetailForSections();
  }, [reloadDetailForSections]);
  return { actionError, setActionError, reloadDetailForSections, reloadDetail };
}

// One bottom edge: a footer form, footer actions or the in-place form's own bar keep it.
function pinnedPrimaryOf(
  model: DetailRegionModel,
  { onPhonePage, bottomEdge }: { onPhonePage: boolean; bottomEdge: readonly unknown[] },
) {
  const bottomEdgeFree = bottomEdge.every((owner) => owner === undefined);
  return onPhonePage && bottomEdgeFree ? footerPrimaryOf(model) : undefined;
}

// Projection detail body: read-only single-row inspector over an explicit
// query instead of an entity (see projection-detail-shim.ts for the debt
// doc). Fetches itself via `screen.query` + `idParam` (like
// EntityEditUpdateBody, which derives the query QN from the entity
// convention; here the QN is author-explicit, as with ProjectionListBody).
// Renders through RenderEdit WITH a no-op customSubmit instead of a
// writeCommand: hasEditableSection() hides the save button (every field is
// readOnly), and even a native form submit (Enter keypress) would throw
// against controller.submit() without a submit config if there were no
// customSubmit; the no-op makes that path harmless instead of leaving it to
// chance.
export function ProjectionDetailBody({
  schema,
  screen: declaredScreen,
  translate,
  entityId,
  onDirtyChange,
  scrollContentOnly = false,
}: {
  readonly schema: FeatureSchema;
  // detailFor sits on the ScreenDefinition intersection, not on the
  // projectionDetail variant itself (screen.ts) — widen the prop type
  // to keep reading it here instead of re-deriving it from schema.screens.
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly translate?: Translate;
  readonly entityId?: string;
  /** Reports whether any writeForm section holds unsent input (a drawer host asks before closing). */
  readonly onDirtyChange?: (dirty: boolean) => void;
  /** Drawer hosting: only the record content scrolls, the footer form stays pinned below it. */
  readonly scrollContentOnly?: boolean;
}): ReactNode {
  const primitives = usePrimitives();
  const t = useTranslation();
  const locale = useLocale().locale();
  const timeZone = useViewerTimeZone();
  const pageHeaderSlotAvailable = usePageHeaderSlotAvailable();
  const pageHeaderCompactContext = usePageHeaderCompact();
  const effectiveTranslate = translate ?? t;
  const nav = useNav();
  const { footerSection, screen } = useDetailScreenWithoutFooter(declaredScreen);
  // Singleton screens ignore whatever id the path happens to carry — the
  // server picks the row from session/context, so forwarding a path id
  // (even a stray/spoofed one) into the query or into extension sections'
  // entityId fallback (resolveExtensionEntityId in render-edit.tsx) would
  // let a client-controlled value leak where none is meant to reach.
  const effectiveEntityId = screen.singleton === true ? undefined : entityId;
  const {
    activeSection,
    activeSections,
    visibleSections,
    aboveTabsStepLists,
    hasTabs,
    entity,
    detailScreen,
    detailQuery,
    reloadNonce,
    reloadDetail: reloadDetailData,
  } = useProjectionDetailData({ screen, nav, effectiveEntityId });

  const { actionError, setActionError, reloadDetailForSections, reloadDetail } =
    useDetailActionError(reloadDetailData);

  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  const dispatcher = useOptionalDispatcher();
  const clientActions = useClientActionRuntime();
  const resolveReference = useReferenceLinkResolver();
  const host = useReturnHost();
  const returnTargetParam = useReturnTarget(screen.id);
  // A singleton has no record route to come back to — same as entityEdit.
  const returnTarget = screen.singleton === true ? undefined : returnTargetParam;
  const {
    drawer,
    openDrawer,
    inPlaceForm,
    inPlaceFormGuard,
    writeForms,
    dirtyWriteForms,
    reportWriteFormDirty,
    reloadAfterDrawer,
  } = useDetailDrawerState({
    schema,
    screenId: screen.id,
    recordId: effectiveEntityId,
    scrollContentOnly,
    footerSection,
    reloadDetail,
    onDirtyChange,
  });
  const flatHeader = scrollContentOnly && hasFlatDetailHeader(declaredScreen);
  const { buildSectionActions, buildItemActions, headerActions, footerActions, footerFormButtons } =
    useProjectionDetailActions({
      schema,
      screen,
      effectiveTranslate,
      effectiveEntityId,
      nav,
      host,
      dispatcher,
      clientActions,
      appFeatures,
      userRoles,
      returnTarget,
      openDrawer,
      detailQuery,
      reloadDetail,
      activeTabId: activeSection?.id,
      writeForms,
      dirtyWriteForms,
      footerFormActions: footerSection?.actions,
    });
  const pageHelp = detailPageHelpOf(
    screen,
    visibleSections,
    schema,
    effectiveTranslate,
    appFeatures,
  );
  const { hasMetrics, headerActionsList, hasHeaderActions, hasHeaderCard, renderedDetailScreen } =
    useProjectionDetailLayout({ screen, headerActions, hasTabs, detailScreen, pageHelp });

  const recordId = detailQuery.data?.["id"];
  const tabCounts = useRelatedListTabCounts({
    sections: hasTabs ? visibleSections : [],
    parentId: effectiveEntityId ?? (typeof recordId === "string" ? recordId : undefined),
  });

  const statusEditor = useHeaderStatusEditor({
    screen,
    schema,
    record: detailQuery.data,
    translate: effectiveTranslate,
    refetch: reloadDetail,
    onError: setActionError,
  });

  const unavailableState = renderDetailUnavailableState({
    primitives,
    screen,
    effectiveEntityId,
    detailQuery,
    effectiveTranslate,
  });
  if (unavailableState !== null) return unavailableState;
  // A failed refetch keeps the last good record on screen.
  const refetchErrorBanner = detailQuery.error
    ? renderDetailQueryError(
        detailQuery.error,
        effectiveTranslate,
        detailQuery.refetch,
        detailQuery.answeredAt,
      )
    : null;
  const record = detailQuery.data;
  if (!record) {
    return renderRecordNotFound({ schema, screen, nav, returnTarget, effectiveTranslate });
  }
  const visibleMetrics = visibleMetricsOf(screen, record, activeSection?.id);
  const regionModel: DetailRegionModel = {
    screen: {
      ...screen,
      ...(visibleMetrics !== undefined && { metrics: visibleMetrics }),
      layout: { ...screen.layout, sections: visibleSections },
    },
    record,
    primitives,
    effectiveTranslate,
    locale,
    timeZone,
    nav,
    appFeatures,
    userRoles,
    host,
    headerActionsList,
    aboveTabsStepLists,
    ...(pageHelp !== undefined && { pageHelp }),
    setActionError,
    actionError,
    ...(statusEditor !== undefined && { statusEditor }),
    pageHeaderSlotAvailable,
    pageHeaderCompactContext,
    hasHeaderActions,
    hasMetrics: hasMetrics && (visibleMetrics?.length ?? 0) > 0,
    hasHeaderCard,
    hasTabs,
    tabCounts,
    activeSection,
    resolveReference,
    buildItemActions,
    ...(inPlaceForm !== undefined && {
      beforeTabSwitch: inPlaceFormGuard.requestCloseThen,
    }),
  };
  const fullPageFooter = footerSection !== undefined && !scrollContentOnly;
  const bodyPaneClassName = fullPageFooter
    ? "min-h-0 flex-1"
    : paneClassName(scrollContentOnly, "min-h-0 flex-1 overflow-y-auto", inPlaceForm);
  // The in-place form replaces the drawer for its action.
  const hostedDrawer =
    inPlaceForm === undefined ? drawer : { ...drawer, drawerAction: null, drawerScreen: undefined };
  const regionPieces = deriveDetailRegionPieces(regionModel);
  const editLayout = detailEditLayoutProps({
    screen,
    hasTabs,
    activeSections,
    translate: effectiveTranslate,
  });
  const showsHeaderRegion =
    !flatHeader &&
    (hasHeaderRegion(screen, hasHeaderCard, hasTabs) || aboveTabsStepLists.length > 0);
  const pinnedPrimary = pinnedPrimaryOf(regionModel, {
    onPhonePage: regionPieces.pageHeaderCompact && showsHeaderRegion && !scrollContentOnly,
    bottomEdge: [footerSection, footerActions?.[0], inPlaceForm],
  });
  const headerModel: DetailRegionModel =
    pinnedPrimary === undefined ? regionModel : { ...regionModel, primaryInFooter: true };
  const renderHeaderContent = (headerSlot: ReactNode | undefined): ReactNode =>
    renderDetailHeaderContent(headerModel, regionPieces, headerSlot);
  return (
    <WriteFormRegistryProvider value={writeForms}>
      <WriteFormDirtyReporterProvider value={reportWriteFormDirty}>
        {flatHeader && renderFlatDetailHeader(regionModel, regionPieces)}
        {flatHeader && renderDetailTabStrip(regionModel)}
        {inPlaceForm !== undefined && (
          <InPlaceActionForm
            schema={schema}
            action={inPlaceForm.action}
            screen={inPlaceForm.screen}
            initialValues={drawer.drawerInitialValues}
            draftRecordId={drawer.drawerDraftRecordId}
            headingValues={drawer.drawerHeadingValues}
            translate={translate}
            userRoles={userRoles}
            guard={inPlaceFormGuard}
            onSubmitted={() => {
              drawer.closeDrawer();
              void reloadAfterDrawer();
            }}
          />
        )}
        <FooterColumn enabled={fullPageFooter}>
          {/* Hidden, not unmounted, while the form is shown: an unsent footer note must survive it. */}
          <PaneWrap className={bodyPaneClassName}>
            {refetchErrorBanner}
            <FlushDrawerBodyProvider value={flatHeader}>
              <RenderEdit
                key={entityId}
                refreshToken={reloadNonce}
                screen={renderedDetailScreen}
                entity={entity}
                featureName={schema.featureName}
                initial={record}
                entityId={effectiveEntityId}
                customSubmit={async () => ({
                  isSuccess: true,
                  validationBlocked: false,
                  data: undefined,
                })}
                onReload={reloadDetailForSections}
                onRelatedListDrawerAction={openDrawer}
                {...(translate !== undefined && { translate })}
                {...(hasTabs && activeSection !== undefined && { activeTabId: activeSection.id })}
                {...editLayout}
                {...detailStepsInTabProps(regionModel)}
                {...(showsHeaderRegion && { headerRegion: renderHeaderContent })}
                {...(footerActions !== undefined &&
                  footerActions.length > 0 && { actions: footerActions })}
                buildSectionActions={buildSectionActions}
                valueDisplay={screen.valueDisplay ?? "text"}
              />
            </FlushDrawerBodyProvider>
          </PaneWrap>
          {footerSection !== undefined && (
            <PaneWrap className={paneClassName(scrollContentOnly, "shrink-0", inPlaceForm)}>
              <ProjectionDetailFooterForm
                section={footerSection}
                screenId={declaredScreen.id}
                featureName={schema.featureName}
                record={record}
                translate={effectiveTranslate}
                buttons={footerFormButtons}
                onSubmitted={reloadDetail}
                onActionError={setActionError}
              />
            </PaneWrap>
          )}
        </FooterColumn>
        {pinnedPrimary !== undefined && (
          <PinnedPrimaryAction action={pinnedPrimary} onActionError={setActionError} />
        )}
        {renderProjectionDrawerHost({
          schema,
          translate,
          userRoles,
          drawer: hostedDrawer,
          refreshRows: reloadAfterDrawer,
          renderDetail: renderDetailInDrawer,
        })}
      </WriteFormDirtyReporterProvider>
    </WriteFormRegistryProvider>
  );
}

function detailPageHelpOf(
  screen: ProjectionDetailScreenWithTarget,
  sections: ProjectionDetailScreenWithTarget["layout"]["sections"],
  schema: FeatureSchema,
  translate: Translate,
  appFeatures: readonly FeatureSchema[],
): ReactNode {
  const sectionSources = sections.flatMap((section) =>
    "kind" in section && section.kind === "relatedList"
      ? [
          {
            spec: section.pageHelp,
            defaultEntity: section.entity ?? "",
            scopeTitle: section.title,
          },
        ]
      : [],
  );
  return pageHelpButtonOf([{ spec: screen.pageHelp, defaultEntity: "" }, ...sectionSources], {
    featureName: schema.featureName,
    screenId: screen.id,
    ownEntities: schema.entities,
    translate,
    appFeatures,
  });
}

// null: a record is on screen (possibly with a refetch error); otherwise the banner that replaces the body.
export function renderDetailUnavailableState(input: {
  readonly primitives: ReturnType<typeof usePrimitives>;
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly effectiveEntityId: string | undefined;
  readonly detailQuery: ReturnType<typeof useProjectionDetailData>["detailQuery"];
  readonly effectiveTranslate: Translate;
}): ReactNode {
  const { primitives, screen, effectiveEntityId, detailQuery, effectiveTranslate } = input;
  if (effectiveEntityId === undefined && screen.singleton !== true) {
    return renderMissingIdBanner(primitives, screen);
  }
  if (detailQuery.data !== null) return null;
  if (detailQuery.loading) return <QueryLoadingBanner />;
  if (detailQuery.error) {
    return renderDetailQueryError(detailQuery.error, effectiveTranslate, detailQuery.refetch);
  }
  return null;
}

export function visibleMetricsOf(
  screen: ProjectionDetailScreenWithTarget,
  record: Readonly<Record<string, unknown>>,
  activeTabId: string | undefined,
): ProjectionDetailScreenWithTarget["metrics"] {
  return screen.metrics?.filter(
    (metric) =>
      isShownOnTab(metric.showOnTabs, activeTabId) &&
      (metric.visibleWhen === undefined || evalFieldCondition(metric.visibleWhen, { ...record })),
  );
}

function hasHeaderRegion(
  screen: ProjectionDetailScreenWithTarget,
  hasHeaderCard: boolean,
  hasTabs: boolean,
): boolean {
  return (
    hasHeaderCard ||
    hasTabs ||
    hasRecordGuidance(screen) ||
    screen.slots?.header !== undefined ||
    screen.recordTitleField !== undefined
  );
}

function paneClassName(
  scrollContentOnly: boolean,
  base: string,
  inPlaceForm: object | undefined,
): string | undefined {
  if (!scrollContentOnly) return undefined;
  return inPlaceForm === undefined ? base : `${base} hidden`;
}

// Full page with a footer form: the body is `h-full`, so a footer sibling after it would push the
// page past <main>'s height and give two scroll areas. In one flex column the body pane shrinks
// instead and the form content scrolls itself; the footer stays a direct child so its `sticky`
// still works where the shell does not constrain the height.
function FooterColumn({
  enabled,
  children,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const { FillContainer } = usePrimitives();
  return enabled ? <FillContainer className="h-full">{children}</FillContainer> : children;
}

// A wrapper only where a drawer layout needs it; on the full page the children stay direct
// siblings (see FooterColumn).
function PaneWrap({
  className,
  children,
}: {
  readonly className: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const { FillContainer } = usePrimitives();
  return className === undefined ? (
    children
  ) : (
    <FillContainer className={className}>{children}</FillContainer>
  );
}
