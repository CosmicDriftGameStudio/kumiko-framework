import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ListRowAction,
  RowActionNavigate,
  SelectOptionTone,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { normalizeListColumn } from "@cosmicdrift/kumiko-framework/ui-types";
import { entityListDeclaresSearch, type ListBadgeTone } from "@cosmicdrift/kumiko-types/screen";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListGroupPageBridges } from "../components/list-group-page-bridges.tsx";
import { RenderList } from "../components/render-list.tsx";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import { useIsEmbeddedScreen } from "../context/embedded-screen-context.tsx";
import { useUserRoles } from "../context/user-roles-context.tsx";
import { rendererWarn } from "../dev-console.ts";
import type { ListRowViewModel, Translate } from "../headless/index.ts";
import { computeRelatedListSectionViewModel } from "../headless/index.ts";
import { useCreateCapReached } from "../hooks/use-create-cap-reached.ts";
import { useTranslation } from "../i18n.tsx";
import { type DataTableFacet, type DataTableRowAction, usePrimitives } from "../primitives.tsx";
import { screenFillsHeight } from "../screen-fills-height.ts";
import { toggleSetMember } from "../toggle-set-member.ts";
import { DrawerHost } from "./action-form-body.tsx";
import { useAppFeatures } from "./app-features-context.tsx";
import { type ArrangeApi, ArrangeProvider, useArrangeApi } from "./arrange-context.tsx";
import { useClientActionRuntime } from "./client-actions.tsx";
import { useReportDroppedToolbarActions } from "./dropped-toolbar-actions.ts";
import {
  createExpansionEpoch,
  EntityListExpandedRow,
  useRefreshWithSubLists,
} from "./entity-list-expanded-row.tsx";
import { resolveEntityFacetSpecs } from "./entity-list-facet-specs.ts";
import {
  displayPropsFor,
  expandableRowPropsFor,
  facetPropsFor,
  showsStoredOrder,
  toolbarAndCreatePropsFor,
} from "./entity-list-render-props.ts";
import { FacetCountBridges, FacetValueCountBridges } from "./facet-count-bridge.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import { LinkFilterGate } from "./link-filter-gate.tsx";
import { useListBulk } from "./list-bulk-actions.ts";
import {
  isDefaultFilterActive,
  isListNarrowed,
  useListEmptyContent,
} from "./list-empty-content.ts";
import {
  buildEntityFilterFacets,
  mergeReferenceFacetOptions,
  withoutPinnedFacet,
} from "./list-facets.ts";
import { ListNoticeBanner } from "./list-notice-banner.tsx";
import { referenceLinksOfFields } from "./list-reference-links.ts";
import { translatedSortOptionProps } from "./list-sort-options.ts";
import {
  buildNamedFilterFacet,
  routeFacetChange,
  withNamedFilterValues,
} from "./named-filter-facet.ts";
import { NamedFilterRemove } from "./named-filter-remove.tsx";
import { type ScreenTarget, useNav } from "./nav.tsx";
import { renderDetailInDrawer } from "./projection-detail-body.tsx";
import { QueryErrorBanner, QueryLoadingBanner } from "./query-state-banners.tsx";
import {
  ReferenceFacetBridges,
  type ReferenceFacetState,
  withReferenceFacetState,
} from "./reference-facet-bridge.tsx";
import { navigateWithReturnTo, useReturnHost } from "./return-to.tsx";
import {
  buildDefaultEditRowAction,
  buildRowActions,
  findRowClickAction,
  isRowActionDisabled,
  navigateActionSearchParams,
  runDrawerRowAction,
} from "./row-actions.ts";
import type { Row } from "./row-replacements.ts";
import { findEditScreenFor } from "./screen-access.ts";
import { rowTargetReachesEdit } from "./screen-lookup.ts";
import {
  entityQueryCommand,
  entityWriteCommand,
  isEntityEditScreenOfEntity,
  useNavigateToCreateFor,
} from "./screen-shared.tsx";
import {
  placeListNotices,
  ScreenStateFrame,
  useNoticesInListHeader,
} from "./screen-state-frame.tsx";
import { useTextFileSaver, useUrlDownloader } from "./text-file-saver-context.tsx";
import { buildProjectionToolbarActions } from "./toolbar-actions.ts";
import { buildTrashFacet, TRASH_FACET_FIELD, withTrashValue } from "./trash-facet.ts";
import { useDrawerAction } from "./use-drawer-action.ts";
import { useEntityFacetValueCounts } from "./use-entity-facet-value-counts.ts";
import { useEntityListPayload } from "./use-entity-list-payload.ts";
import { useEntityRangeFacets } from "./use-entity-range-facets.ts";
import { useFacetCounts } from "./use-facet-counts.ts";
import { useGatedToolbarActions } from "./use-gated-toolbar-actions.tsx";
import { useNestedListTotal } from "./use-list-total.ts";
import { useNamedFilterQueue } from "./use-named-filter-queue.ts";
import { useNamedFilterUrlState } from "./use-named-filter-url-state.ts";
import { listPager, useScreenListRows } from "./use-screen-list-rows.ts";
import { useScreenListTable } from "./use-screen-list-table.ts";

export function EntityListScreen({
  schema,
  screen,
  translate,
  onRowClick,
  rowTargetScreenId,
}: {
  readonly schema: FeatureSchema;
  readonly screen: EntityListScreenDefinition;
  readonly translate?: Translate;
  readonly onRowClick?: (row: ListRowViewModel, entityName: string) => void;
  readonly rowTargetScreenId?: string;
}): ReactNode {
  const { Banner, Text } = usePrimitives();
  const entity = schema.entities[screen.entity];
  if (!entity) {
    return (
      <ScreenStateFrame>
        <Banner padded variant="error" testId="kumiko-screen-entity-missing">
          Entity <Text variant="code">{screen.entity}</Text> referenced by screen{" "}
          <Text variant="code">{screen.id}</Text> not registered in the schema.
        </Banner>
      </ScreenStateFrame>
    );
  }
  // Entity resolved — mount the inner component so useQuery only fires
  // when there's actually something to render. A missing entity is a
  // dev-error state; no point hitting the server for it.
  const filterableFields = Object.entries(entity.fields)
    .filter(([, field]) => propertyOf(field, "filterable") === true)
    .map(([name]) => name);
  return (
    <LinkFilterGate screenId={screen.id} filterFields={filterableFields}>
      <EntityListBody
        schema={schema}
        screen={screen}
        entity={entity}
        {...(translate !== undefined && { translate })}
        {...(onRowClick !== undefined && { onRowClick })}
        {...(rowTargetScreenId !== undefined && { rowTargetScreenId })}
      />
    </LinkFilterGate>
  );
}

// An embedding tile already shows the description in its section head.
function toolbarDescriptionOf(
  description: string | undefined,
  isEmbedded: boolean,
  translate: Translate,
): string | undefined {
  return description === undefined || isEmbedded ? undefined : translate(description);
}

// Searchable default: explicit author choice wins, otherwise auto-on when
// the entity has searchable fields (dead toolbar slot otherwise — the
// server search index has nothing to filter). Gated on
// schema.searchAdapterMissing !== true regardless of source (explicit or
// auto) — a search bar the server can't serve would 422 at request-time;
// matches the boot-time check in api/server.ts.
function isEntityListSearchable(
  schema: FeatureSchema,
  screen: EntityListScreenDefinition,
  entity: EntityDefinition,
): boolean {
  return schema.searchAdapterMissing !== true && entityListDeclaresSearch(screen, entity);
}

type OpenDrawer = ReturnType<typeof useDrawerAction>["openDrawer"];
type RunNavigate = (action: RowActionNavigate, row: ListRowViewModel) => void;

// Shared navigate execution: the "..." action menu (rowActions) and the row
// body click (rowClick) both go through it, so the two cannot drift apart.
function useRowNavigateRunner({
  schema,
  entityName,
}: {
  readonly schema: FeatureSchema;
  readonly entityName: string;
}): RunNavigate {
  const nav = useNav();
  const host = useReturnHost();
  const appFeatures = useAppFeatures();
  return useCallback(
    (action, row) => {
      if (action.entity !== undefined) {
        // Entity targets only resolve in the NavApi implementation
        // against ALL features (resolveTarget in renderer/web/nav.tsx); this
        // package only knows `schema` (the one calling feature) and cannot look up
        // detailFor across features itself.
        const explicit =
          action.entityId !== undefined ? String(row.values[action.entityId] ?? "") : undefined;
        // Same-entity only — cross-entity targets must declare entityId (boot-validator).
        const fallback = action.entity === entityName ? String(row.values["id"] ?? "") : undefined;
        const id = explicit ?? fallback ?? "";
        if (id === "") return;
        const params = navigateActionSearchParams(action, row.values);
        navigateWithReturnTo(nav, { entity: action.entity, id }, host, params);
      } else if (action.screen !== undefined) {
        // Default entityId for entityEdit targets: row["id"] when no explicit
        // entityId field name is set. Only for targets of the SAME entity, otherwise
        // a cross-entity edit screen would get the wrong row.id injected.
        const targetIsEntityEdit = isEntityEditScreenOfEntity(
          entityName,
          action.screen,
          schema,
          appFeatures,
        );
        const explicit =
          action.entityId !== undefined ? String(row.values[action.entityId] ?? "") : undefined;
        const fallback = targetIsEntityEdit ? String(row.values["id"] ?? "") : undefined;
        const entityId = explicit ?? fallback;
        const target: ScreenTarget = {
          screenId: action.screen,
          ...(entityId !== undefined && entityId !== "" && { entityId }),
        };
        // setSearchParams takes string|null, so complex values become strings (the
        // reader only knows strings via the URL). Known edge: if the action targets
        // the CURRENT pathname, the params merge onto the old ?-string (practically
        // unreachable for row actions, the path differs).
        const params = navigateActionSearchParams(action, row.values);
        navigateWithReturnTo(nav, target, host, params);
      }
    },
    [nav, schema, appFeatures, entityName, host],
  );
}

// Trash view: rows only offer the entity's restore verb, plus the retention hint.
function useTrashView({
  screen,
  trashActive,
  retentionDays,
  featureName,
  dispatcher,
  translate,
  refresh,
}: {
  readonly screen: EntityListScreenDefinition;
  readonly trashActive: boolean;
  readonly retentionDays: number | undefined;
  readonly featureName: string;
  readonly dispatcher: ReturnType<typeof useOptionalDispatcher>;
  readonly translate: Translate;
  readonly refresh: () => Promise<void>;
}): {
  readonly trashRowActions: readonly DataTableRowAction[] | undefined;
  readonly trashHint: string | undefined;
} {
  const trashRowActions = useMemo(
    () =>
      buildRowActions({
        rowActions: [
          {
            id: "restore",
            label: "kumiko.actions.restore",
            handler: entityWriteCommand(featureName, screen.entity, "restore"),
          },
        ],
        translate,
        dispatcher,
        refetch: refresh,
        navigate: () => {},
      }),
    [dispatcher, featureName, screen.entity, translate, refresh],
  );
  const trashHint =
    trashActive && retentionDays !== undefined
      ? translate("kumiko.list.trash.retention", { days: retentionDays })
      : undefined;
  return { trashRowActions, trashHint };
}

// `narrowed` is what the user changed; a default filter hides rows too.
function listNarrowing(
  namedFilterActive: boolean,
  { q, filters }: { readonly q: string; readonly filters: Parameters<typeof isListNarrowed>[1] },
  defaultFilters: Parameters<typeof isListNarrowed>[2],
): { readonly narrowed: boolean; readonly hidesRows: boolean } {
  return {
    narrowed: namedFilterActive || isListNarrowed(q, filters, defaultFilters),
    hidesRows: namedFilterActive || isListNarrowed(q, filters),
  };
}

const CONSPICUOUS_TONES: ReadonlySet<unknown> = new Set<ListBadgeTone | SelectOptionTone>([
  "warn",
  "negative",
  "bad",
  "critical",
]);

/** Rows whose status asks for attention and that have sub-rows, which only a `countField` tells. */
function conspicuousRowIds(
  rows: readonly Row[],
  { columns, phoneRow }: Pick<EntityListScreenDefinition, "columns" | "phoneRow">,
): readonly string[] {
  const countField = phoneRow?.countField;
  if (countField === undefined) return [];
  const toneFields = columns.flatMap((column) => normalizeListColumn(column).badgeToneField ?? []);
  return rows
    .filter(
      (row) =>
        Number(row[countField]) > 0 &&
        toneFields.some((field) => CONSPICUOUS_TONES.has(row[field])),
    )
    .map((row) => String(row["id"]));
}

// Expandable rows: open state is keyed by row id, so it survives refetch,
// sort and page changes. Several rows can be open at once.
function useExpandableRows({
  screen,
  rows,
  translate,
  propTranslate,
  featureName,
  openDrawer,
  onAfterWrite,
  expansionEpoch,
  arrangeApi,
}: {
  readonly screen: EntityListScreenDefinition;
  readonly rows: readonly Row[];
  readonly translate: Translate;
  readonly propTranslate: Translate | undefined;
  readonly featureName: string;
  readonly openDrawer: OpenDrawer;
  readonly onAfterWrite: () => Promise<void>;
  readonly expansionEpoch: ReturnType<typeof createExpansionEpoch>;
  readonly arrangeApi: ArrangeApi | undefined;
}) {
  const { expandableRow } = screen;
  const expandableSection = useMemo(
    () =>
      expandableRow !== undefined
        ? computeRelatedListSectionViewModel(expandableRow, translate)
        : undefined,
    [expandableRow, translate],
  );
  const [expandedRowIds, setExpandedRowIds] = useState<ReadonlySet<string>>(() => new Set());
  const toggleRowExpanded = useCallback((rowId: string) => {
    setExpandedRowIds((prev) => toggleSetMember(prev, rowId));
  }, []);
  // Each row is opened at most once, so a refetch does not reopen what the user closed.
  const openedByStatus = useRef(new Set<string>());
  useEffect(() => {
    if (expandableRow === undefined) return;
    const opening = conspicuousRowIds(rows, screen).filter((id) => !openedByStatus.current.has(id));
    if (opening.length === 0) return;
    for (const id of opening) openedByStatus.current.add(id);
    setExpandedRowIds((previous) => new Set([...previous, ...opening]));
  }, [expandableRow, rows, screen]);
  const invalidateExpansions = expansionEpoch.bump;
  const renderExpandedRow = useCallback(
    (row: ListRowViewModel): ReactNode =>
      expandableSection === undefined ? null : (
        <EntityListExpandedRow
          arrangeApi={arrangeApi}
          section={expandableSection}
          row={row}
          featureName={featureName}
          {...(propTranslate !== undefined && { translate: propTranslate })}
          expansionEpoch={expansionEpoch}
          openDrawer={openDrawer}
          onAfterWrite={onAfterWrite}
          onSubListInvalidated={invalidateExpansions}
        />
      ),
    [
      expandableSection,
      featureName,
      propTranslate,
      expansionEpoch,
      openDrawer,
      onAfterWrite,
      invalidateExpansions,
      arrangeApi,
    ],
  );
  return {
    expandableSection,
    expandedRowIds,
    setExpandedRowIds,
    toggleRowExpanded,
    renderExpandedRow,
    invalidateExpansions,
  };
}

// RenderList's onRowClick is a 1-arg callback; KumikoScreen's 2-arg shape
// (row, entityName) is the public surface. A navigate/drawer rowAction marked
// rowClick wins over the app's onRowClick; the trash view has no row click.
function rowClickHandlerFor({
  trashActive,
  rowClickAction,
  runNavigate,
  openDrawer,
  onRowClick,
  entityName,
}: {
  readonly trashActive: boolean;
  readonly rowClickAction: ReturnType<typeof findRowClickAction>;
  readonly runNavigate: RunNavigate;
  readonly openDrawer: OpenDrawer;
  readonly onRowClick: ((row: ListRowViewModel, entityName: string) => void) | undefined;
  readonly entityName: string;
}): ((row: ListRowViewModel) => void) | undefined {
  if (trashActive) return undefined;
  if (rowClickAction !== undefined) {
    return (row) => {
      if (isRowActionDisabled(rowClickAction, row)) return;
      if (rowClickAction.kind === "drawer") runDrawerRowAction(rowClickAction, openDrawer, row);
      else runNavigate(rowClickAction, row);
    };
  }
  return onRowClick === undefined ? undefined : (row) => onRowClick(row, entityName);
}

function EntityListDrawer({
  schema,
  drawer,
  userRoles,
  translate,
  onSuccess,
}: {
  readonly schema: FeatureSchema;
  readonly drawer: ReturnType<typeof useDrawerAction>;
  readonly userRoles: ReturnType<typeof useUserRoles>;
  readonly translate: Translate | undefined;
  readonly onSuccess: () => void;
}): ReactNode {
  return (
    <DrawerHost
      schema={schema}
      drawer={drawer}
      renderDetail={renderDetailInDrawer}
      userRoles={userRoles}
      {...(translate !== undefined && { translate })}
      onSuccess={onSuccess}
    />
  );
}

// A "..." column holding nothing but what a tap on the row does is noise.
function editScreenForRowMenu({
  allowEdit,
  rowActions,
  editScreen,
  rowTargetScreenId,
  features,
  userRoles,
}: {
  readonly allowEdit: boolean | undefined;
  readonly rowActions: readonly ListRowAction[] | undefined;
  readonly editScreen: EntityEditScreenDefinition | undefined;
  readonly rowTargetScreenId: string | undefined;
  readonly features: readonly FeatureSchema[];
  readonly userRoles: readonly string[] | undefined;
}): EntityEditScreenDefinition | undefined {
  if (allowEdit === false || editScreen === undefined) return undefined;
  const opener = findRowClickAction(rowActions);
  const hasMenuActions = rowActions?.some((action) => {
    const inMenu = "inMenu" in action ? action.inMenu : undefined;
    return inMenu ?? action !== opener;
  });
  const target = opener === undefined ? rowTargetScreenId : opener.screen;
  // A conditional opener leaves some rows without it, so those still need the menu.
  if (hasMenuActions === true || opener?.visible !== undefined || target === undefined) {
    return editScreen;
  }
  return rowTargetReachesEdit(target, features, editScreen, userRoles) ? undefined : editScreen;
}

function EntityListBody({
  schema,
  screen,
  entity,
  translate,
  onRowClick,
  rowTargetScreenId,
}: {
  readonly schema: FeatureSchema;
  readonly screen: EntityListScreenDefinition;
  readonly entity: EntityDefinition;
  readonly translate?: Translate;
  readonly onRowClick?: (row: ListRowViewModel, entityName: string) => void;
  readonly rowTargetScreenId?: string;
}): ReactNode {
  const isEmbeddedScreen = useIsEmbeddedScreen();
  const noticesInListHeader = useNoticesInListHeader();
  const featureName = schema.featureName;
  const resolvedCreate = useNavigateToCreateFor(
    schema,
    screen.entity,
    screen.createScreen,
    screen.createUnavailable,
  );
  const onCreate = screen.allowCreate === false ? undefined : resolvedCreate;
  const { reached: createCapReached, refetch: refetchCreateCap } = useCreateCapReached(
    screen.createCap,
    screen.entity,
  );
  const queryType = entityQueryCommand(featureName, screen.entity, "list");
  const nav = useNav();
  const host = useReturnHost();
  const userRoles = useUserRoles();
  const appFeatures = useAppFeatures();
  const drawer = useDrawerAction(schema, screen.id);
  const { openDrawer, closeDrawer } = drawer;
  const defaultEditScreen = useMemo(
    () => findEditScreenFor(screen.entity, appFeatures, userRoles),
    [appFeatures, screen.entity, userRoles],
  );

  // URL state: sort/dir/q/page live under the screen.id namespace
  // (`/orders?orders.sort=createdAt&orders.dir=desc&orders.q=acme`) so two
  // lists on the same route do not fight over the same query keys. The default
  // sort from the screen definition only wins when the URL has no sort:
  // author default vs user choice.
  const { urlState, defaultFilters, activeNamedFilter } = useNamedFilterUrlState(screen);
  const limit = urlState.pageSize ?? screen.pageSize ?? 50;
  const paginationMode = screen.pagination ?? "pages";
  const usePager = paginationMode === "pages";
  const useInfinite = paginationMode === "infinite";
  // Hook order: ALL hooks before the early return for loading/error,
  // otherwise the hook slots collide between renders.
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const toolbarDescription = toolbarDescriptionOf(
    screen.description,
    isEmbeddedScreen,
    effectiveTranslate,
  );
  const range = useEntityRangeFacets({
    fields: entity.fields,
    screen,
    featureName,
    defaultCurrency: entity.defaultCurrency ?? "EUR",
    translate: effectiveTranslate,
    urlState,
  });

  const [trashShown, setTrashShown] = useState(false);
  const trashActive = screen.trash !== undefined && trashShown;
  // The server rejects onlyDeleted together with a search term.
  const searchable = !trashActive && isEntityListSearchable(schema, screen, entity);
  const totalWithNested = useNestedListTotal(screen, searchable ? queryType : undefined);

  const { filterPayload, listPayloadFor, queryPayload, effectiveSort } = useEntityListPayload({
    screen,
    entity,
    searchable,
    urlState,
    rangeFilters: range.rangeFilters,
    activeNamedFilter,
    onlyDeleted: trashActive,
    limit,
    usePager,
    useInfinite,
  });
  const { namedFilterCountQueries, namedFilterEmpty } = useNamedFilterQueue({
    screen,
    urlState,
    userRoles,
    translate: effectiveTranslate,
    filterPayload,
    rangeFilters: range.rangeFilters,
    activeNamedFilter,
    listPayloadFor,
  });

  // Facet counts come from their own queries, which a write leaves untouched.
  const [facetCountRefreshNonce, setFacetCountRefreshNonce] = useState(0);
  const refreshFacetCounts = useCallback(() => setFacetCountRefreshNonce((n) => n + 1), []);

  // Faceted filter: one dropdown per filterable select/boolean/reference field.
  // Labels + select option labels use the same i18n convention as the column
  // headers (fieldLabelKey / :option:<value>); reference fields load their
  // options asynchronously through ReferenceFacetBridges.
  const entityFacetSpecs = useMemo(
    () => resolveEntityFacetSpecs(entity.fields, featureName, screen.entity, effectiveTranslate),
    [entity.fields, featureName, screen.entity, effectiveTranslate],
  );
  const facetFilterFields = useMemo(
    () => [...entityFacetSpecs.map((spec) => spec.field), ...range.rangeFields],
    [entityFacetSpecs, range.rangeFields],
  );
  const referenceLinks = useMemo(
    () => referenceLinksOfFields(entity.fields, featureName),
    [entity.fields, featureName],
  );
  const hideTrash = useCallback(() => setTrashShown(false), []);
  const listTable = useScreenListTable({
    screen,
    featureName,
    payload: queryPayload,
    filterFields: facetFilterFields,
    queryType,
    pageSize: limit,
    paging: useInfinite ? "cursor" : "offset",
    translate: effectiveTranslate,
    referenceLinks,
    local: { atDefault: !trashShown, reset: hideTrash },
  });
  const listRows = useScreenListRows({
    queryType,
    payload: queryPayload,
    infinite: useInfinite,
    aggregates: listTable.aggregates,
    rowDecoration: screen.rowDecoration,
    restoring: listTable.restoring,
    patchEntityName: screen.entity,
    referenceLinks,
  });
  const { refreshAfterWrite: refreshListAfterWrite } = listRows;
  const refreshRowsAfterWrite = useCallback(async () => {
    refreshFacetCounts();
    await Promise.all([
      refreshListAfterWrite(),
      screen.createCap === undefined ? undefined : refetchCreateCap(),
    ]);
  }, [refreshFacetCounts, refreshListAfterWrite, refetchCreateCap, screen.createCap]);
  // Bumped after a drawer submit or a title-row action so open sub-lists reload.
  const [expansionEpoch] = useState(createExpansionEpoch);
  const refreshAfterRowAction = useRefreshWithSubLists(screen.expandableRow, refreshRowsAfterWrite);
  const [entityReferenceFacetOptions, setEntityReferenceFacetOptions] = useState<
    Record<string, ReferenceFacetState>
  >({});
  const handleEntityFacetOptions = useCallback(
    (field: string, state: ReferenceFacetState) =>
      setEntityReferenceFacetOptions((prev) => withReferenceFacetState(prev, field, state)),
    [],
  );
  const { facetCounts, handleFacetCount } = useFacetCounts();
  const { valueCountQueries, facetValueCounts, handleFacetValueCounts } = useEntityFacetValueCounts(
    {
      specs: entityFacetSpecs,
      facets: screen.facets,
      urlFilters: urlState.filters,
      search: urlState.q,
      screenFilter: screen.filter,
      fields: entity.fields,
      rangeFilters: range.rangeFilters,
      activeNamedFilter,
      onlyDeleted: trashActive,
    },
  );
  const filterFacets = useMemo<DataTableFacet[]>(() => {
    const namedFacet = buildNamedFilterFacet(
      screen.namedFilters,
      effectiveTranslate,
      userRoles,
      screen.namedFilterFacet,
      facetCounts,
    );
    const named = namedFacet !== undefined ? [namedFacet] : [];
    const declared = buildEntityFilterFacets(
      mergeReferenceFacetOptions(entityFacetSpecs, entityReferenceFacetOptions),
      screen.facets,
      effectiveTranslate,
      facetValueCounts,
    );
    const pickable = withoutPinnedFacet(declared, screen.filter);
    return [
      ...(screen.namedFilterFacet?.placement === "first"
        ? [...named, ...pickable]
        : [...pickable, ...named]),
      ...(screen.trash !== undefined ? [buildTrashFacet(effectiveTranslate)] : []),
    ];
  }, [
    screen.trash,
    entityFacetSpecs,
    entityReferenceFacetOptions,
    screen.facets,
    screen.filter,
    screen.namedFilters,
    screen.namedFilterFacet,
    effectiveTranslate,
    userRoles,
    facetCounts,
    facetValueCounts,
  ]);
  const filterValues = useMemo(
    () => withTrashValue(withNamedFilterValues(urlState.filters, activeNamedFilter), trashActive),
    [urlState.filters, activeNamedFilter, trashActive],
  );
  const { setPage } = urlState;
  const onFilterChange = useMemo(() => {
    const routeToUrlState = routeFacetChange(urlState);
    return (field: string, values: readonly string[]) => {
      if (field !== TRASH_FACET_FIELD) {
        routeToUrlState(field, values);
        return;
      }
      setTrashShown((shown) => !shown);
      setPage(1);
    };
  }, [urlState, setPage]);
  const { clearFilters, showAllFilters } = urlState;
  const onFilterReset = useCallback(() => {
    clearFilters();
    setTrashShown(false);
  }, [clearFilters]);
  const onShowAll = useCallback(() => {
    showAllFilters();
    setTrashShown(false);
  }, [showAllFilters]);

  // Soft dispatcher: in tests that mount without a DispatcherProvider,
  // rowActions stays undefined instead of crashing. Real apps have the
  // provider via createKumikoApp; if it is missing it is most likely a setup
  // error, so warn once so the author finds it (otherwise the action column
  // silently renders nothing and the "why are my buttons gone?" debugging is
  // expensive).
  const dispatcher = useOptionalDispatcher();
  const clientActions = useClientActionRuntime();
  const hasRowActions = screen.rowActions !== undefined && screen.rowActions.length > 0;
  useEffect(() => {
    if (hasRowActions && dispatcher === undefined) {
      rendererWarn(
        `[kumiko] Screen "${screen.id}" deklariert rowActions, aber kein <DispatcherProvider> ist mounted — die Action-Spalte wird nicht gerendert. createKumikoApp() wired den Provider automatisch.`,
      );
    }
  }, [hasRowActions, dispatcher, screen.id]);
  const runNavigate = useRowNavigateRunner({ schema, entityName: screen.entity });

  const downloadUrl = useUrlDownloader();
  const editRowScreen = editScreenForRowMenu({
    allowEdit: screen.allowEdit,
    rowActions: screen.rowActions,
    editScreen: defaultEditScreen,
    rowTargetScreenId,
    features: appFeatures,
    userRoles,
  });
  const rowActions = useMemo(
    () =>
      buildRowActions({
        rowActions: screen.rowActions,
        defaultEditRowAction: buildDefaultEditRowAction(editRowScreen),
        translate: effectiveTranslate,
        dispatcher,
        clientActions,
        navigate: runNavigate,
        refetch: refreshAfterRowAction,
        openDrawer,
        downloadUrl,
      }),
    [
      screen,
      downloadUrl,
      editRowScreen,
      effectiveTranslate,
      dispatcher,
      clientActions,
      runNavigate,
      refreshAfterRowAction,
      openDrawer,
    ],
  );
  const { trashRowActions, trashHint } = useTrashView({
    screen,
    trashActive,
    retentionDays: listRows.page?.retentionDays,
    featureName,
    dispatcher,
    translate: effectiveTranslate,
    refresh: refreshRowsAfterWrite,
  });
  const declaredBulk = useListBulk({
    bulkActions: screen.bulkActions,
    rowActions: screen.rowActions,
    translate: effectiveTranslate,
    dispatcher,
    reload: refreshRowsAfterWrite,
  });
  const bulk = trashActive ? undefined : declaredBulk;

  const saveTextFile = useTextFileSaver();
  useReportDroppedToolbarActions(screen.toolbarActions, { saveTextFile, downloadUrl });
  // ToolbarActions: Schema → Resolved-Form (analog rowActions), shared with
  // projectionList and relatedList sections via buildProjectionToolbarActions.
  const resolvedToolbarActions = useMemo(
    () =>
      buildProjectionToolbarActions({
        toolbarActions: screen.toolbarActions,
        translate: effectiveTranslate,
        dispatcher,
        nav,
        refetch: refreshRowsAfterWrite,
        openDrawer,
        host,
        access: { appFeatures, userRoles },
        exportCsv: { listPayload: queryPayload, saveTextFile, downloadUrl },
      }),
    [
      screen.toolbarActions,
      queryPayload,
      saveTextFile,
      downloadUrl,
      effectiveTranslate,
      nav,
      host,
      dispatcher,
      refreshRowsAfterWrite,
      openDrawer,
      appFeatures,
      userRoles,
    ],
  );
  const { actions: toolbarActions, gateQueries: toolbarGateQueries } = useGatedToolbarActions(
    screen.toolbarActions,
    resolvedToolbarActions,
  );
  const emptyContent = useListEmptyContent(screen.emptyState, effectiveTranslate, {
    nav,
    host,
    dispatcher,
    openDrawer,
    onWriteSuccess: refreshRowsAfterWrite,
  });

  const { narrowed, hidesRows } = listNarrowing(
    activeNamedFilter !== undefined,
    urlState,
    defaultFilters,
  );
  const storedOrderShown = showsStoredOrder({
    infinite: useInfinite,
    hasMore: listRows.infinite?.hasMore,
    page: urlState.page,
    rowCount: listRows.rows.length,
    limit,
    trashActive,
    grouped: listTable.groupField !== undefined,
    narrowed: hidesRows,
    sort: urlState.sort,
  });
  const arrangeApi = useArrangeApi(
    storedOrderShown ? screen.expandableRow?.arrange : undefined,
    refreshAfterRowAction,
  );
  const {
    expandableSection,
    expandedRowIds,
    setExpandedRowIds,
    toggleRowExpanded,
    renderExpandedRow,
    invalidateExpansions,
  } = useExpandableRows({
    screen,
    rows: listRows.rows,
    translate: effectiveTranslate,
    propTranslate: translate,
    featureName,
    openDrawer,
    onAfterWrite: refreshRowsAfterWrite,
    expansionEpoch,
    arrangeApi,
  });

  if (listRows.firstLoad) {
    return (
      <ScreenStateFrame>
        <QueryLoadingBanner />
      </ScreenStateFrame>
    );
  }
  if (listRows.error && !listRows.hasData) {
    return (
      <ScreenStateFrame>
        <QueryErrorBanner
          error={listRows.error}
          translate={effectiveTranslate}
          onRetry={listRows.retry}
        />
        <NamedFilterRemove
          active={urlState.namedFilter !== undefined}
          translate={effectiveTranslate}
          onRemove={() => urlState.setNamedFilter(undefined)}
        />
      </ScreenStateFrame>
    );
  }
  // A failed refetch keeps the last good data on screen.
  const refetchErrorBanner = listRows.error ? (
    <QueryErrorBanner
      error={listRows.error}
      translate={effectiveTranslate}
      onRetry={listRows.retry}
      answeredAt={listRows.answeredAt}
      padded={!noticesInListHeader}
    />
  ) : null;
  const listNotice = (
    <ListNoticeBanner
      notice={screen.notice}
      translate={effectiveTranslate}
      padded={!noticesInListHeader}
    />
  );
  const notices = placeListNotices({
    inHeader: noticesInListHeader,
    error: refetchErrorBanner,
    notice: listNotice,
    hasNotice: screen.notice !== undefined,
  });

  // RenderList's onRowClick is a 1-arg callback; KumikoScreen's
  // 2-arg shape (row, entityName) is the public surface — thread the
  // screen's entity through here so callers don't have to re-derive
  // it.
  // Row body click: a navigate rowAction explicitly marked as rowClick wins
  // (declared author intent "clicking the row does X"). Without the flag the
  // path is unchanged: create-app's entityEdit default or an onRowClick set
  // by the app author.
  const wrappedOnRowClick = rowClickHandlerFor({
    trashActive,
    rowClickAction: findRowClickAction(screen.rowActions),
    runNavigate,
    openDrawer,
    onRowClick,
    entityName: screen.entity,
  });

  // Assemble pager props only for pagination="pages". The server total
  // arrives async; until it is there RenderList renders the table without a
  // pager (the pager has its own total>0 guard).
  const pager = listPager({ usePager, page: listRows.page, limit, urlState });
  const shownRowActions = trashActive ? trashRowActions : rowActions;
  const facetProps = facetPropsFor({
    filterFacets,
    range,
    filterValues,
    defaultFilterValues: defaultFilters,
    onFilterChange,
    onFilterReset,
    onShowAll,
  });
  const toolbarAndCreateProps = toolbarAndCreatePropsFor({
    trashActive,
    toolbarActions,
    onCreate,
    createDisabledReason: createCapReached
      ? effectiveTranslate("kumiko.list.createCapReached")
      : undefined,
  });
  const expandableRowProps = expandableRowPropsFor({
    trashActive,
    expandableSection,
    expandedRowIds,
    onToggleRowExpanded: toggleRowExpanded,
    onExpandedRowsChange: setExpandedRowIds,
    renderExpandedRow,
  });

  return (
    <>
      {notices.errorAbove}
      <ListGroupPageBridges {...listTable.aggregates.groupPages} />
      <ReferenceFacetBridges
        specs={entityFacetSpecs}
        selected={urlState.filters}
        onState={handleEntityFacetOptions}
      />
      <FacetCountBridges
        queryType={queryType}
        queries={namedFilterCountQueries}
        onCount={handleFacetCount}
        refreshNonce={facetCountRefreshNonce}
      />
      <FacetValueCountBridges
        queryType={queryType}
        queries={valueCountQueries}
        onValueCounts={handleFacetValueCounts}
        refreshNonce={facetCountRefreshNonce}
      />
      {notices.noticeAbove}
      <ArrangeProvider api={arrangeApi}>
        <RenderList
          {...(notices.header !== undefined && { notices: notices.header })}
          screen={screen}
          entity={entity}
          rows={listRows.rows}
          featureName={featureName}
          searchable={searchable}
          totalWithNested={totalWithNested}
          narrowed={narrowed}
          namedFilterEmpty={namedFilterEmpty}
          defaultFilterActive={isDefaultFilterActive(urlState.q, urlState.filters, defaultFilters)}
          searchValue={urlState.q}
          onSearchChange={urlState.setQ}
          sort={effectiveSort}
          onSortChange={urlState.setSort}
          {...translatedSortOptionProps(screen.sortOptions, effectiveTranslate)}
          {...displayPropsFor({
            trashHint,
            description: toolbarDescription,
            emptyContent,
            isEmbedded: isEmbeddedScreen,
            fillsHeight: screenFillsHeight(screen),
            pager,
            rowActions: shownRowActions,
            rowActionMode: screen.rowActionMode,
            bulk,
          })}
          {...toolbarAndCreateProps}
          {...(listRows.liveNotices && {
            newData: { ...listRows.waiting, show: listRows.showNewData },
          })}
          {...listRows.infinite}
          {...(translate !== undefined && { translate })}
          {...(wrappedOnRowClick !== undefined && { onRowClick: wrappedOnRowClick })}
          {...facetProps}
          {...listTable.props}
          {...expandableRowProps}
        />
      </ArrangeProvider>
      {toolbarGateQueries}
      <EntityListDrawer
        schema={schema}
        drawer={drawer}
        userRoles={userRoles}
        translate={translate}
        onSuccess={() => {
          closeDrawer();
          invalidateExpansions();
          void refreshRowsAfterWrite();
        }}
      />
    </>
  );
}
