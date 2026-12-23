import { useCallback, useMemo, useState } from "react";
import {
  buildFilterFacets,
  buildFilterPayload,
  mergeReferenceFacetOptions,
  resolveProjectionFacetSpecs,
} from "../app/list-facets.ts";
import {
  type ReferenceFacetState,
  withReferenceFacetState,
} from "../app/reference-facet-bridge.tsx";
import type { EditRelatedListSectionViewModel, Translate } from "../headless/index.ts";
import { buildRelatedListParentPayload } from "../hooks/related-list-parent-payload.ts";
import { relatedListServerSort } from "../hooks/use-related-list-rows.ts";
import type { useRelatedListState } from "../hooks/use-related-list-state.ts";
import type { DataTableFacet } from "../primitives.tsx";

export function useRelatedListQuery(
  section: EditRelatedListSectionViewModel,
  list: ReturnType<typeof useRelatedListState>,
  {
    translate,
    featureName,
    record,
    parentId,
  }: {
    readonly translate: Translate;
    readonly featureName: string;
    readonly record: Readonly<Record<string, unknown>>;
    readonly parentId: string;
  },
) {
  const { search, setSearch, filters, defaultFilters, setFilters, sort } = list;
  const facetSpecs = useMemo(
    () => resolveProjectionFacetSpecs(section.facets, translate, featureName),
    [section.facets, translate, featureName],
  );
  const [referenceFacetOptions, setReferenceFacetOptions] = useState<
    Record<string, ReferenceFacetState>
  >({});
  const handleFacetOptions = useCallback(
    (field: string, state: ReferenceFacetState) =>
      setReferenceFacetOptions((prev) => withReferenceFacetState(prev, field, state)),
    [],
  );
  const resolvedFacetSpecs = useMemo(
    () => mergeReferenceFacetOptions(facetSpecs, referenceFacetOptions),
    [facetSpecs, referenceFacetOptions],
  );
  const filterPayload = useMemo(
    () =>
      buildFilterPayload(
        filters,
        (field) => resolvedFacetSpecs.find((spec) => spec.field === field)?.type,
      ),
    [filters, resolvedFacetSpecs],
  );
  const filterFacets = useMemo<DataTableFacet[]>(
    () => buildFilterFacets(resolvedFacetSpecs, record),
    [resolvedFacetSpecs, record],
  );
  const onFilterChange = useCallback(
    (field: string, values: readonly string[]) =>
      setFilters((prev) => ({ ...prev, [field]: values })),
    [setFilters],
  );
  // Back to the opening selection: with no "All" chip an empty one would leave nothing chosen.
  const onFilterReset = useCallback(() => setFilters(defaultFilters), [setFilters, defaultFilters]);
  const searchFilterProps = {
    ...(section.searchable === true && {
      searchable: true as const,
      searchValue: search,
      onSearchChange: setSearch,
    }),
    ...(filterFacets.length > 0 && {
      filterFacets,
      filterValues: filters,
      defaultFilterValues: defaultFilters,
      onFilterChange,
      onFilterReset,
    }),
  };
  const serverSort = relatedListServerSort(section, sort);
  const payload = useMemo(
    () => ({
      // Kept separate from the user facets in `filters` below so a facet selection can never
      // clear or overwrite the parent pin.
      ...buildRelatedListParentPayload(
        { parentFilter: section.parentFilter, parentParam: section.parentParam },
        parentId,
      ),
      ...(section.pageSize !== undefined && { limit: section.pageSize }),
      // Gated on the declared capability, not just on state carrying a value —
      // same rule as ProjectionListBody: a param the bound query's Zod schema
      // doesn't accept would 422 the whole section.
      ...(section.searchable === true && search !== "" && { search }),
      ...(section.facets !== undefined && filterPayload.length > 0 && { filters: filterPayload }),
      ...(serverSort !== undefined && { sort: serverSort.field, sortDirection: serverSort.dir }),
    }),
    [
      section.parentFilter,
      section.parentParam,
      section.pageSize,
      section.searchable,
      section.facets,
      parentId,
      search,
      filterPayload,
      serverSort,
    ],
  );
  return { facetSpecs, filterFacets, handleFacetOptions, searchFilterProps, payload };
}
