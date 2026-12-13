import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { useCallback, useMemo } from "react";
import type { DataTableParamFilter } from "../data-table-facet-types.ts";
import type { Translate } from "../headless/index.ts";
import type { ListUrlStateApi } from "../hooks/use-list-url-state.ts";
import { isFacetI18nKey } from "./list-facets.ts";

/** param facets bypass `filters`: the URL value is sent as the top-level query param named by the facet. */
export function useProjectionParamFilters(
  facets: ProjectionListScreenDefinition["facets"],
  translate: Translate,
  urlState: ListUrlStateApi,
) {
  const { rawFilters, filterLabels, setFilter } = urlState;
  const active = useMemo(
    () =>
      (facets ?? []).flatMap((facet) => {
        if (facet.type !== "param") return [];
        const value = rawFilters[facet.field];
        return value === undefined ? [] : [{ facet, value }];
      }),
    [facets, rawFilters],
  );
  const paramPayload = useMemo(
    () => Object.fromEntries(active.map(({ facet, value }) => [facet.field, value])),
    [active],
  );
  const paramFilters = useMemo<DataTableParamFilter[]>(
    () =>
      active.map(({ facet, value }) => ({
        field: facet.field,
        label: isFacetI18nKey(facet.label) ? translate(facet.label) : facet.label,
        valueText: filterLabels[facet.field] ?? value,
      })),
    [active, filterLabels, translate],
  );
  const handleParamFilterRemove = useCallback((field: string) => setFilter(field, []), [setFilter]);
  return { paramPayload, paramFilters, handleParamFilterRemove };
}
