import { type ReactNode, useCallback, useMemo } from "react";
import { useAppFeatures } from "../app/app-features-context.tsx";
import { useClientActionRuntime } from "../app/client-actions.tsx";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { useNav } from "../app/nav.tsx";
import {
  renderDetailInDrawer,
  renderDetailUnavailableState,
  visibleMetricsOf,
} from "../app/projection-detail-body.tsx";
import { useDetailScreenWithoutFooter } from "../app/projection-detail-footer.tsx";
import { synthesizeProjectionDetailScreen } from "../app/projection-detail-shim.ts";
import {
  type ProjectionDetailScreenWithTarget,
  renderDetailQueryError,
  renderRecordNotFound,
} from "../app/projection-detail-states.tsx";
import { renderProjectionDrawerHost } from "../app/projection-drawer-host.tsx";
import { useReturnHost, useReturnTarget } from "../app/return-to.tsx";
import { useDetailDrawerState } from "../app/use-detail-drawer-state.ts";
import { useProjectionDetailActions } from "../app/use-projection-detail-actions.ts";
import { useProjectionDetailData } from "../app/use-projection-detail-data.ts";
import { useProjectionDetailLayout } from "../app/use-projection-detail-layout.ts";
import { useRelatedListTabCounts } from "../app/use-related-list-tab-counts.ts";
import type { RenderEditAction } from "../components/render-edit.tsx";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import { useUserRoles } from "../context/user-roles-context.tsx";
import {
  computeEditViewModel,
  computeStepListSectionViewModel,
  type EditSectionViewModel,
  type Translate,
} from "../headless/index.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import type { StepListSectionModel } from "./detail-data-section.tsx";
import type { SubtitleContext } from "./projection-detail-parts.tsx";

export type NativeDetailModel = {
  /** Replaces the whole page while no record is on screen (loading, error, not found). */
  readonly gate: ReactNode;
  readonly record: Readonly<Record<string, unknown>> | null;
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly translate: Translate;
  readonly locale: string;
  readonly entityId: string | undefined;
  readonly featureName: string;
  /** What the edit view model calls the host entity; extension sections default to it. */
  readonly entityName: string;
  readonly sections: readonly EditSectionViewModel[];
  /** Step lists the web puts above the tab strip. */
  readonly leadingStepLists: readonly StepListSectionModel[];
  readonly hasFooterForm: boolean;
  readonly headerActions: readonly RenderEditAction[];
  readonly buildItemActions: ReturnType<typeof useProjectionDetailActions>["buildItemActions"];
  readonly buildSectionActions: ReturnType<
    typeof useProjectionDetailActions
  >["buildSectionActions"];
  readonly counts: Readonly<Record<string, number>>;
  readonly refetchError: ReactNode;
  readonly reload: () => Promise<boolean>;
  readonly reloadNonce: number;
  readonly openDrawer: ReturnType<typeof useDetailDrawerState>["openDrawer"];
  readonly drawerHost: ReactNode;
  readonly metrics: ProjectionDetailScreenWithTarget["metrics"];
  readonly subtitleContext: SubtitleContext;
};

type RelatedListKeyParts = {
  readonly id?: string | undefined;
  readonly title: string;
  readonly query: string;
  readonly entity?: string | undefined;
  readonly parentParam?: string | undefined;
  readonly parentFilter?: { readonly field: string } | undefined;
};

/** Survives a reload that hides an earlier section, unlike the section's position. The title tells apart lists that share a query. */
export function relatedListKeyOf(section: RelatedListKeyParts): string {
  if (section.id !== undefined) return section.id;
  return [
    section.query,
    section.entity,
    section.parentParam,
    section.parentFilter?.field,
    section.title,
  ].join("|");
}

/** The data side of the native record detail: the same hooks the shared body runs, without its layout. */
export function useNativeDetailModel(input: {
  readonly schema: FeatureSchema;
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly entityId: string | undefined;
}): NativeDetailModel {
  const { schema, screen: declaredScreen } = input;
  const primitives = usePrimitives();
  const translate = useTranslation();
  const locale = useLocale().locale();
  const nav = useNav();
  const { footerSection, screen } = useDetailScreenWithoutFooter(declaredScreen);
  const entityId = screen.singleton === true ? undefined : input.entityId;
  const data = useProjectionDetailData({ screen, nav, effectiveEntityId: entityId });
  const { detailQuery, visibleSections, activeSection, hasTabs, entity } = data;
  const reload = data.reloadDetail;
  const reloadDetail = useCallback(async (): Promise<void> => {
    await reload();
  }, [reload]);

  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  const dispatcher = useOptionalDispatcher();
  const clientActions = useClientActionRuntime();
  const host = useReturnHost();
  const returnTargetParam = useReturnTarget(screen.id);
  const returnTarget = screen.singleton === true ? undefined : returnTargetParam;
  const drawerState = useDetailDrawerState({
    schema,
    screenId: screen.id,
    recordId: entityId,
    scrollContentOnly: false,
    footerSection,
    reloadDetail,
    onDirtyChange: undefined,
  });
  const actions = useProjectionDetailActions({
    schema,
    screen,
    effectiveTranslate: translate,
    effectiveEntityId: entityId,
    nav,
    host,
    dispatcher,
    clientActions,
    appFeatures,
    userRoles,
    returnTarget,
    openDrawer: drawerState.openDrawer,
    detailQuery,
    reloadDetail,
    activeTabId: activeSection?.id,
    writeForms: drawerState.writeForms,
    dirtyWriteForms: drawerState.dirtyWriteForms,
    footerFormActions: footerSection?.actions,
  });
  const layout = useProjectionDetailLayout({
    screen,
    headerActions: actions.headerActions,
    hasTabs,
    detailScreen: data.detailScreen,
    pageHelp: undefined,
  });
  const record = detailQuery.data;
  const recordId = record?.["id"];
  // Keyed from the raw section spec: the view model translates titles, so a key built from it later would differ by language.
  const keyedSections = useMemo(
    () =>
      visibleSections.map((section) =>
        "kind" in section && section.kind === "relatedList" && section.id === undefined
          ? { ...section, id: relatedListKeyOf(section) }
          : section,
      ),
    [visibleSections],
  );
  // Every related list is counted, tabs mode or not; the page lists them as rows keyed by relatedListKeyOf.
  const countedSections = useMemo(
    () =>
      keyedSections.map((section) =>
        "kind" in section && section.kind === "relatedList"
          ? { ...section, count: true as const }
          : section,
      ),
    [keyedSections],
  );
  const queryCounts = useRelatedListTabCounts({
    sections: countedSections,
    parentId: entityId ?? (typeof recordId === "string" ? recordId : undefined),
  });
  // A declared countField wins over the counting query, as in the tab strip.
  const counts = useMemo(() => {
    const merged: Record<string, number> = { ...queryCounts };
    keyedSections.forEach((section) => {
      if (!("kind" in section) || section.kind !== "relatedList") return;
      const declared = section.countField === undefined ? undefined : record?.[section.countField];
      if (typeof declared === "number" && Number.isFinite(declared))
        merged[relatedListKeyOf(section)] = declared;
    });
    return merged;
  }, [queryCounts, keyedSections, record]);
  // Every visible section, not only the active tab's: the phone lists tabs as rows instead of a strip.
  const allSectionsScreen = useMemo(
    () =>
      synthesizeProjectionDetailScreen({
        ...screen,
        layout: { ...screen.layout, sections: keyedSections },
      }),
    [screen, keyedSections],
  );
  const sections = useMemo(
    () =>
      record === null
        ? []
        : computeEditViewModel({
            screen: allSectionsScreen,
            entity,
            values: record,
            translate,
            featureName: schema.featureName,
            mode: "update",
            ...(entityId !== undefined && { entityId }),
          }).sections,
    [record, allSectionsScreen, entity, translate, schema.featureName, entityId],
  );

  const gate = detailGateOf({
    primitives,
    screen,
    entityId,
    detailQuery,
    translate,
    renderNotFound: () =>
      renderRecordNotFound({ schema, screen, nav, returnTarget, effectiveTranslate: translate }),
  });
  const drawerHost = renderProjectionDrawerHost({
    schema,
    translate: undefined,
    userRoles,
    drawer: drawerState.drawer,
    refreshRows: drawerState.reloadAfterDrawer,
    renderDetail: renderDetailInDrawer,
  });
  return {
    gate,
    record,
    screen,
    translate,
    locale,
    entityId,
    featureName: schema.featureName,
    entityName: allSectionsScreen.entity,
    sections,
    leadingStepLists:
      record === null
        ? []
        : data.aboveTabsStepLists.map((section) =>
            computeStepListSectionViewModel(section, record, translate),
          ),
    hasFooterForm: footerSection !== undefined,
    headerActions: layout.headerActionsList,
    buildSectionActions: actions.buildSectionActions,
    buildItemActions: actions.buildItemActions,
    counts,
    refetchError:
      detailQuery.error && record !== null
        ? renderDetailQueryError(
            detailQuery.error,
            translate,
            detailQuery.refetch,
            detailQuery.answeredAt,
          )
        : null,
    reload,
    reloadNonce: data.reloadNonce,
    openDrawer: drawerState.openDrawer,
    drawerHost,
    metrics: record === null ? undefined : visibleMetricsOf(screen, record, activeSection?.id),
    subtitleContext: { nav, features: appFeatures, roles: userRoles, host },
  };
}

function detailGateOf(input: {
  readonly primitives: ReturnType<typeof usePrimitives>;
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly entityId: string | undefined;
  readonly detailQuery: ReturnType<typeof useProjectionDetailData>["detailQuery"];
  readonly translate: Translate;
  readonly renderNotFound: () => ReactNode;
}): ReactNode {
  const { primitives, screen, entityId, detailQuery, translate, renderNotFound } = input;
  const unavailable = renderDetailUnavailableState({
    primitives,
    screen,
    effectiveEntityId: entityId,
    detailQuery,
    effectiveTranslate: translate,
  });
  if (unavailable !== null) return unavailable;
  return detailQuery.data === null ? renderNotFound() : null;
}
