import { X } from "lucide-react";
import type { ReactNode } from "react";
import type { DataTableListNotice } from "../../../data-table-aggregate-types.ts";
import { selectionDiffersFromDefaults } from "../../../hooks/use-list-url-state.ts";
import { type DataTableProps, useOptionalTranslation } from "../../../index.ts";
import { Button as UiButton } from "../../ui/button.tsx";
import { DateRangeFacetFilter, FacetFilter } from "../facet-filter.tsx";
import { NumberRangeFacetFilter } from "../number-range-facet.tsx";
import { ResetAllButton } from "./reset-all-button.tsx";

type FacetClusterProps = Pick<
  DataTableProps,
  | "filterFacets"
  | "filterValues"
  | "defaultFilterValues"
  | "onFilterChange"
  | "onFilterReset"
  | "dateRangeFacets"
  | "onDateRangeChange"
  | "paramFilters"
  | "onParamFilterRemove"
  | "rangeFacets"
  | "onRangeChange"
  | "resetAll"
  | "notice"
> & { readonly dense: boolean; readonly pills: boolean };

function ListNotice({ notice }: { readonly notice: DataTableListNotice }): ReactNode {
  const translate = useOptionalTranslation();
  const fallback =
    notice === "truncated"
      ? "Not every group is shown. Please narrow the list with a filter."
      : "The search matched too many entries; groups and totals cover only part of them. Please filter further.";
  return (
    <p
      role="status"
      data-testid="list-notice"
      data-notice={notice}
      className="m-0 basis-full text-xs text-muted-foreground"
    >
      {translate?.(`kumiko.list.notice.${notice}`) ?? fallback}
    </p>
  );
}

function FacetResetButton({ onReset }: { readonly onReset: () => void }): ReactNode {
  const translate = useOptionalTranslation();
  return (
    <UiButton
      variant="ghost"
      size="sm"
      className="h-9 px-2"
      onClick={onReset}
      data-testid="facet-reset"
    >
      {translate?.("kumiko.list.filter.reset") ?? "Reset"}
      <X />
    </UiButton>
  );
}

type Facet = NonNullable<FacetClusterProps["filterFacets"]>[number];

function hasAllChip(facet: Facet): boolean {
  return facet.chips?.some((chip) => chip.values.length === 0) === true;
}

// Without an "All" chip the active chip is the only way back to "no filter", unless a default always keeps one chosen.
function isDeselectable(facet: Facet, defaults: FacetClusterProps["defaultFilterValues"]): boolean {
  return (
    facet.chips !== undefined && !hasAllChip(facet) && (defaults?.[facet.field]?.length ?? 0) === 0
  );
}

// A chip facet without an "All" chip and with a default always has one option chosen; leaving its default is a choice, not an active filter.
function isMandatoryChoice(
  facet: Facet,
  defaults: FacetClusterProps["defaultFilterValues"],
): boolean {
  return (
    facet.chips !== undefined && !hasAllChip(facet) && (defaults?.[facet.field]?.length ?? 0) > 0
  );
}

function withoutFields(
  values: Readonly<Record<string, readonly string[]>>,
  fields: ReadonlySet<string>,
): Readonly<Record<string, readonly string[]>> {
  return Object.fromEntries(Object.entries(values).filter(([field]) => !fields.has(field)));
}

function ParamFilterChip({
  filter,
  onRemove,
}: {
  readonly filter: NonNullable<FacetClusterProps["paramFilters"]>[number];
  readonly onRemove: (field: string) => void;
}): ReactNode {
  const translate = useOptionalTranslation();
  const removeLabel = `${translate?.("kumiko.list.filter.reset") ?? "Reset"} ${filter.label}`;
  return (
    <span className="inline-flex h-9 items-center gap-1 rounded-full border bg-muted px-3 text-sm">
      <span className="text-muted-foreground">{filter.label}:</span>
      <span>{filter.valueText}</span>
      <button
        type="button"
        aria-label={removeLabel}
        className="ml-1 inline-flex size-5 items-center justify-center rounded-full hover:bg-accent"
        onClick={() => onRemove(filter.field)}
      >
        <X className="size-3" />
      </button>
    </span>
  );
}

/** The toolbar's filter controls; undefined when the list has none. */
export function buildFacetCluster({
  filterFacets,
  filterValues,
  defaultFilterValues,
  onFilterChange,
  onFilterReset,
  dateRangeFacets,
  onDateRangeChange,
  paramFilters,
  onParamFilterRemove,
  rangeFacets,
  onRangeChange,
  resetAll,
  notice,
  dense,
  pills,
}: FacetClusterProps): ReactNode | undefined {
  const hasFacets =
    filterFacets !== undefined && filterFacets.length > 0 && onFilterChange !== undefined;
  const hasDateRangeFacets =
    dateRangeFacets !== undefined && dateRangeFacets.length > 0 && onDateRangeChange !== undefined;
  const hasParamFilters =
    paramFilters !== undefined && paramFilters.length > 0 && onParamFilterRemove !== undefined;
  const hasRangeFacets =
    rangeFacets !== undefined && rangeFacets.length > 0 && onRangeChange !== undefined;
  const mandatoryFields = new Set(
    (filterFacets ?? [])
      .filter((facet) => isMandatoryChoice(facet, defaultFilterValues))
      .map((facet) => facet.field),
  );
  const hasActiveFilters =
    filterValues !== undefined &&
    selectionDiffersFromDefaults(
      withoutFields(filterValues, mandatoryFields),
      defaultFilterValues === undefined
        ? undefined
        : withoutFields(defaultFilterValues, mandatoryFields),
    );
  const showsResetAll = resetAll?.active === true;
  if (
    !hasFacets &&
    !hasDateRangeFacets &&
    !hasRangeFacets &&
    !hasParamFilters &&
    !showsResetAll &&
    notice === undefined
  ) {
    return undefined;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {hasFacets &&
        filterFacets.map((facet) => (
          <FacetFilter
            key={facet.field}
            facet={facet}
            selected={filterValues?.[facet.field] ?? []}
            onChange={onFilterChange}
            deselectable={isDeselectable(facet, defaultFilterValues)}
            dense={dense}
            pill={pills}
          />
        ))}
      {hasParamFilters &&
        paramFilters.map((filter) => (
          <ParamFilterChip key={filter.field} filter={filter} onRemove={onParamFilterRemove} />
        ))}
      {hasDateRangeFacets &&
        dateRangeFacets.map((facet) => (
          <DateRangeFacetFilter key={facet.field} facet={facet} onChange={onDateRangeChange} />
        ))}
      {hasRangeFacets &&
        rangeFacets.map((facet) => (
          <NumberRangeFacetFilter key={facet.field} facet={facet} onChange={onRangeChange} />
        ))}
      {resetAll === undefined && hasActiveFilters && onFilterReset !== undefined && (
        <FacetResetButton onReset={onFilterReset} />
      )}
      {showsResetAll && <ResetAllButton onReset={resetAll.onReset} />}
      {notice !== undefined && <ListNotice notice={notice} />}
    </div>
  );
}
