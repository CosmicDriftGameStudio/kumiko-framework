import type { ComponentProps } from "react";
import type { RenderList } from "../components/render-list.tsx";
import type { DataTableFacet } from "../primitives.tsx";
import type { useEntityRangeFacets } from "./use-entity-range-facets.ts";

type RenderListProps = Partial<ComponentProps<typeof RenderList>>;

export function facetPropsFor({
  filterFacets,
  range,
  filterValues,
  defaultFilterValues,
  onFilterChange,
  onFilterReset,
  onShowAll,
}: {
  readonly filterFacets: readonly DataTableFacet[];
  readonly range: ReturnType<typeof useEntityRangeFacets>;
  readonly filterValues: RenderListProps["filterValues"];
  readonly defaultFilterValues: RenderListProps["defaultFilterValues"];
  readonly onFilterChange: RenderListProps["onFilterChange"];
  readonly onFilterReset: RenderListProps["onFilterReset"];
  readonly onShowAll: RenderListProps["onShowAll"];
}): RenderListProps {
  const hasFacets = filterFacets.length > 0;
  const hasRange = range.rangeFacets.length > 0;
  return {
    ...(hasFacets && { filterFacets, onFilterChange }),
    ...(hasRange && { rangeFacets: range.rangeFacets, onRangeChange: range.onRangeChange }),
    ...((hasFacets || hasRange) && { filterValues, defaultFilterValues, onFilterReset, onShowAll }),
  };
}

// The trash view lists deleted rows: no create button and no toolbar actions.
export function toolbarAndCreatePropsFor({
  trashActive,
  toolbarActions,
  onCreate,
  createDisabledReason,
}: {
  readonly trashActive: boolean;
  readonly toolbarActions: RenderListProps["toolbarActions"];
  readonly onCreate: RenderListProps["onCreate"];
  readonly createDisabledReason: string | undefined;
}): RenderListProps {
  if (trashActive) return {};
  return {
    ...(toolbarActions !== undefined && toolbarActions.length > 0 && { toolbarActions }),
    ...(onCreate !== undefined && {
      onCreate,
      ...(createDisabledReason !== undefined && { createDisabledReason }),
    }),
  };
}

export function expandableRowPropsFor({
  trashActive,
  expandableSection,
  expandedRowIds,
  onToggleRowExpanded,
  onExpandedRowsChange,
  renderExpandedRow,
}: {
  readonly trashActive: boolean;
  readonly expandableSection: { readonly title: string } | undefined;
  readonly expandedRowIds: RenderListProps["expandedRowIds"];
  readonly onToggleRowExpanded: RenderListProps["onToggleRowExpanded"];
  readonly onExpandedRowsChange: RenderListProps["onExpandedRowsChange"];
  readonly renderExpandedRow: RenderListProps["renderExpandedRow"];
}): RenderListProps {
  if (trashActive || expandableSection === undefined) return {};
  return {
    expandedRowIds,
    expandedRowsTitle: expandableSection.title,
    onToggleRowExpanded,
    onExpandedRowsChange,
    renderExpandedRow,
  };
}

export function displayPropsFor({
  trashHint,
  description,
  emptyContent,
  isEmbedded,
  fillsHeight,
  pager,
  rowActions,
  rowActionMode,
  bulk,
}: {
  readonly trashHint: string | undefined;
  readonly description: string | undefined;
  readonly emptyContent: RenderListProps["emptyContent"];
  readonly isEmbedded: boolean;
  readonly fillsHeight: boolean;
  readonly pager: RenderListProps["pager"];
  readonly rowActions: RenderListProps["rowActions"];
  readonly rowActionMode: RenderListProps["rowActionMode"];
  readonly bulk: RenderListProps["bulk"];
}): RenderListProps {
  const shownDescription = trashHint ?? description;
  return {
    ...(shownDescription !== undefined && { description: shownDescription }),
    ...(emptyContent !== undefined && { emptyContent }),
    ...(isEmbedded ? { screenPadding: false, chromeless: true } : { screenPadding: true }),
    ...(fillsHeight && { scrollBody: true }),
    ...(pager !== undefined && { pager }),
    ...(rowActions !== undefined && { rowActions }),
    ...(rowActionMode !== undefined && { rowActionMode }),
    ...(bulk !== undefined && { bulk }),
  };
}

// Dragging sets the stored order, so it needs the whole list in exactly that order.
export function showsStoredOrder({
  infinite,
  hasMore,
  page,
  rowCount,
  limit,
  trashActive,
  grouped,
  narrowed,
  sort,
}: {
  readonly infinite: boolean;
  readonly hasMore: boolean | undefined;
  readonly page: number;
  readonly rowCount: number;
  readonly limit: number;
  readonly trashActive: boolean;
  readonly grouped: boolean;
  readonly narrowed: boolean;
  readonly sort: RenderListProps["sort"];
}): boolean {
  const showsWholeList = infinite ? hasMore !== true : page === 1 && rowCount < limit;
  const sorted = sort !== undefined && sort !== null;
  return showsWholeList && !trashActive && !grouped && !narrowed && !sorted;
}
