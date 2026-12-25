import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { useAppFeatures } from "../app/app-features-context.tsx";
import { resolveRowActions } from "../app/data-table-model.ts";
import { UnregisteredSlotGap } from "../app/extension-sections.tsx";
import { useIsStandInScreen } from "../app/locked-screen-header.tsx";
import type { Translate } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import {
  useListCreateInToolbar,
  usePageHeaderCompact,
  usePageHeaderSlotAvailable,
} from "../page-header-slot.ts";
import { usePrimitives } from "../primitives.tsx";
import { pageHelpButtonOf } from "./page-help-button.tsx";
import { ListHeaderSlotMount, useListHeaderSlotRegistered } from "./render-list-header-slot.tsx";
import { renderReferenceLookupBridges } from "./render-list-reference-bridge.tsx";
import { rowMutedFromField, rowNoteWhenDropped, rowToneFromField } from "./render-list-row-tone.ts";
import {
  tableChromeProps,
  tableFilterProps,
  tableLayoutProps,
  tableRowProps,
  tableSortPagingProps,
} from "./render-list-table-props.ts";
import {
  composeEmptyState,
  createIconOf,
  type ListToolbarModel,
  newDataNoticeProps,
  renderCreateButton,
  renderHeaderActions,
  renderMenuActionError,
  renderPageHeader,
  renderSearchInput,
  renderToolbarEnd,
} from "./render-list-toolbar.tsx";
import type { ToolbarActionButton } from "./render-list-toolbar-action.tsx";
import {
  buildPromotedMenuItems,
  resolveItemNoun,
  resolveToolbarLabels,
  resolveToolbarTitle,
  splitToolbarActions,
} from "./render-list-toolbar-model.ts";
import type { RenderListProps } from "./render-list-types.ts";
import { useRenderListColumns } from "./use-render-list-columns.ts";
import { useRenderListSearch } from "./use-render-list-search.ts";
import { facetsThatNarrow, useSearchNeeded } from "./use-search-needed.ts";
import { wholeListView } from "./whole-list-view.ts";

export type { ToolbarActionButton };

// RenderList is a presentational view for entityList screens.
//
// Data and state are fully controlled by the caller (KumikoScreen):
//   - rows come from the server (through the useQuery + URL-state payload)
//   - sort/q are props; RenderList calls onSortChange/onQChange when
//     the user performs UI actions
//   - Search is server-side (via SearchAdapter / Meilisearch). Local state
//     in the search input is only a debounce buffer, not a filter.
//
// Apps that use RenderList without server state (for example, a static
// lookup) provide stable rows and omit sort/q — DataTable then falls back
// to no sort wiring and no search.

export type { RenderListProps } from "./render-list-types.ts";

function headerSlotOf(notices: ReactNode, mounted: ReactNode): ReactNode {
  if (notices === undefined && mounted === undefined) return undefined;
  return (
    <>
      {notices}
      {mounted}
    </>
  );
}

// One two-line column explains itself. A longer sortable list keeps its header: the sort sits there.
function oneColumnFrame({
  columns,
  hasRowMenu,
  searchNeeded,
  showHeader,
  hideCountFooter,
}: {
  readonly columns: readonly { readonly hint?: unknown; readonly sortable?: boolean }[];
  readonly hasRowMenu: boolean;
  readonly searchNeeded: boolean;
  readonly showHeader: false | undefined;
  readonly hideCountFooter: boolean | undefined;
}): { readonly showHeader: false | undefined; readonly hideCountFooter: boolean | undefined } {
  const [only, ...others] = columns;
  const menuRows =
    !hasRowMenu &&
    others.length === 0 &&
    only?.hint !== undefined &&
    (only.sortable !== true || !searchNeeded);
  return {
    showHeader: showHeader ?? (menuRows ? false : undefined),
    hideCountFooter: hideCountFooter ?? (menuRows && !searchNeeded ? true : undefined),
  };
}

export function RenderList(props: RenderListProps): ReactNode {
  const {
    screen,
    entity,
    rows,
    featureName,
    translate: translateProp,
    onRowClick,
    emptyState,
    onCreate,
    createDisabledReason,
    createLabel,
    newData,
    notices,
    searchable = false,
    searchPlaceholder,
    description,
    footnote,
    emptyContent,
    narrowed = false,
    namedFilterEmpty,
    defaultFilterActive: defaultFilterActiveProp = false,
    itemNounKey,
    searchValue,
    onSearchChange,
    sort,
    onSortChange,
    sortOptions,
    toolbarSort,
    pager,
    onReachEnd,
    loadingMore,
    hasMore,
    rowActions,
    rowActionMode,
    bulk,
    rowTone,
    toolbarActions,
    filterFacets,
    filterValues,
    defaultFilterValues,
    onFilterChange,
    onFilterReset,
    onShowAll,
    dateRangeFacets,
    onDateRangeChange,
    paramFilters,
    onParamFilterRemove,
    chromeless,
    headerTone,
    scrollBody,
    hideCountFooter,
    plainPhoneCards,
    showHeader,
    bodyOverride,
    screenPadding,
    expandedRowIds,
    expandedRowsTitle,
    onToggleRowExpanded,
    onExpandedRowsChange,
    renderExpandedRow,
    totalWithNested,
    ...tableBlockProps
  } = props;
  // As in RenderEdit, fall back to the i18next context for translation;
  // otherwise column headers would display raw i18n keys.
  const t = useTranslation();
  const appFeatures = useAppFeatures();
  const translate: Translate = translateProp ?? t;
  const isStandIn = useIsStandInScreen();
  const { DataTable, Button, Dialog, Input, Banner, PageHeader, Text } = usePrimitives();
  const pageHeaderSlotAvailable = usePageHeaderSlotAvailable();
  const pageHeaderCompact = usePageHeaderCompact();
  const createInToolbar = useListCreateInToolbar();
  const createInPageHeader = onCreate !== undefined && pageHeaderSlotAvailable;
  // Promoted actions that moved into the phone header's overflow menu have no button of
  // their own, so their busy and error state lives here.
  const [menuActionBusyId, setMenuActionBusyId] = useState<string | null>(null);
  const [menuActionError, setMenuActionError] = useState<string | null>(null);
  const effectiveRowTone = useMemo(
    () => rowTone ?? rowToneFromField(screen.rowToneField),
    [rowTone, screen.rowToneField],
  );
  const droppedIds = newData?.removedIds;
  const rowMuted = useMemo(
    () => rowMutedFromField(screen.mutedRowField, droppedIds),
    [screen.mutedRowField, droppedIds],
  );
  const goneLabel = translate("kumiko.list.newData.rowGone");
  const rowNote = useMemo(() => rowNoteWhenDropped(droppedIds, goneLabel), [droppedIds, goneLabel]);
  const { localQ, setLocalQ } = useRenderListSearch(searchValue, onSearchChange);
  const { referenceRequests, handleLookupMap, enrichedVm } = useRenderListColumns({
    screen,
    entity,
    rows,
    featureName,
    translate,
  });

  const labelInput = {
    screen,
    translate,
    createLabel,
    searchPlaceholder,
    itemNounKey,
    featureName,
  };
  const { effectiveCreateLabel, effectiveSearchPlaceholder } = resolveToolbarLabels(labelInput);
  const itemNoun = resolveItemNoun(labelInput);
  const listTotal = Math.max(pager?.total ?? 0, totalWithNested ?? 0);
  const searchNeeded = useSearchNeeded({
    query: localQ !== "" ? localQ : (searchValue ?? ""),
    narrowed,
    rowCount: rows.length,
    total: listTotal,
    hasMore: hasMore === true,
  });
  const { view } = tableBlockProps;
  const { wholeListShown, columnsShown } = wholeListView({
    rows,
    hasMore,
    narrowed,
    total: listTotal,
    grouped: tableBlockProps.serverGroups !== undefined,
    filterValues,
    screenColumns: screen.columns,
    columns: enrichedVm.columns,
  });
  const hideViewMenu = wholeListShown && !searchNeeded && view?.viewIsDefault === true;
  const frame = oneColumnFrame({
    columns: columnsShown,
    hasRowMenu: (resolveRowActions(props).tableActions?.length ?? 0) > 0 || bulk !== undefined,
    searchNeeded,
    showHeader,
    hideCountFooter,
  });
  const toolbarStart =
    searchable && searchNeeded
      ? renderSearchInput(Input, localQ, setLocalQ, effectiveSearchPlaceholder)
      : undefined;

  // Toolbar-end slot: an optional header slot (for example, a cap counter,
  // at the left of the right-hand cluster), toolbar actions from the schema,
  // and an optional "+ New" button at the right edge. The header slot lives
  // inside the toolbar row, with the same card frame, rather than as loose
  // text above the screen title. Items retain array order, and "+ New" comes
  // last because it is the most common and prominent CTA.
  const split = splitToolbarActions({
    toolbarActions,
    pageHeaderSlotAvailable,
    pageHeaderCompact,
    createInPageHeader,
    toolbarActionsPlacement: screen.toolbarActionsPlacement,
  });
  const headerSlotRegistered = useListHeaderSlotRegistered(screen);
  const toolbarModel: ListToolbarModel = {
    screen,
    Button,
    Dialog,
    Banner,
    onCreate,
    createDisabledReason,
    createInPageHeader,
    pageHeaderCompact,
    effectiveCreateLabel,
    split,
  };
  const createButton = renderCreateButton(toolbarModel);
  const promotedMenuItems = buildPromotedMenuItems({
    promotedToolbarActions: split.promotedToolbarActions,
    promotedInOverflowMenu: split.promotedInOverflowMenu,
    menuActionBusyId,
    setMenuActionBusyId,
    setMenuActionError,
  });
  const pageHelp = pageHelpButtonOf([{ spec: screen.pageHelp, defaultEntity: screen.entity }], {
    featureName,
    screenId: screen.id,
    ownEntities: { [screen.entity]: entity },
    translate,
    appFeatures,
  });
  const headerActions = renderHeaderActions(toolbarModel, createButton);
  const toolbarEnd = renderToolbarEnd(toolbarModel, createButton);
  const composedEmptyState = composeEmptyState({
    Button,
    Text,
    emptyState,
    onCreate,
    createDisabledReason,
    emptyContent,
    narrowed,
    namedFilterEmpty,
    defaultFilterActive: defaultFilterActiveProp && onShowAll !== undefined,
    onShowAll,
    translate,
    createInPageHeader,
    createInToolbar,
    effectiveCreateLabel,
    createIcon: createIconOf(screen),
  });
  const toolbarTitle = resolveToolbarTitle(screen, translate);

  return (
    <>
      {(headerActions !== undefined || pageHelp !== undefined || split.promotedInOverflowMenu) &&
        renderPageHeader(
          PageHeader,
          headerActions,
          pageHelp,
          split.promotedInOverflowMenu,
          promotedMenuItems,
        )}
      {split.promotedInOverflowMenu &&
        menuActionError !== null &&
        renderMenuActionError(Banner, menuActionError)}
      {renderReferenceLookupBridges(referenceRequests, handleLookupMap)}
      <UnregisteredSlotGap slot={screen.slots?.header} entityName={screen.entity} />
      <DataTable
        columns={columnsShown}
        rows={enrichedVm.rows}
        toolbarTitle={toolbarTitle}
        headerSlot={headerSlotOf(
          notices,
          headerSlotRegistered ? <ListHeaderSlotMount screen={screen} /> : undefined,
        )}
        {...newDataNoticeProps(Button, translate, newData)}
        {...tableChromeProps({
          onRowClick,
          composedEmptyState,
          toolbarStart,
          description,
          footnote,
          toolbarEnd,
          itemNoun,
        })}
        {...tableSortPagingProps({
          narrowFacets: screen.narrowFacets,
          sort,
          onSortChange,
          sortOptions,
          toolbarSort,
          screenToolbarSort: screen.toolbarSort,
          isStandIn,
          pager,
          onReachEnd,
          loadingMore,
          hasMore,
        })}
        {...tableRowProps({
          rowActions,
          rowActionMode,
          bulk,
          rowTone: effectiveRowTone,
          rowMuted,
          rowNote,
        })}
        {...tableFilterProps({
          filterFacets: wholeListShown
            ? facetsThatNarrow(filterFacets, rows, !searchNeeded)
            : filterFacets,
          filterValues,
          defaultFilterValues,
          onFilterChange,
          onFilterReset,
          dateRangeFacets,
          onDateRangeChange,
          paramFilters,
          onParamFilterRemove,
        })}
        {...tableLayoutProps({
          chromeless,
          headerTone,
          scrollBody,
          hideCountFooter: frame.hideCountFooter,
          isStandIn,
          plainPhoneCards,
          showHeader: frame.showHeader,
          bodyOverride,
          screenPadding,
          expandedRowIds,
          expandedRowsTitle,
          onToggleRowExpanded,
          onExpandedRowsChange,
          renderExpandedRow,
        })}
        {...(screen.phoneRow !== undefined && { phoneRow: screen.phoneRow })}
        {...tableBlockProps}
        {...(hideViewMenu && { view: { ...view, menuHidden: true } })}
        testId="render-list-table"
      />
    </>
  );
}
