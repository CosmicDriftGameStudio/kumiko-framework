import type { DataTableFacet, DataTableFacetChip } from "../data-table-facet-types.ts";
import type { DataTableSort } from "../data-table-sort-types.ts";
import type { DataTableProps } from "../primitives.tsx";
import type { SystemMenuAction } from "./system-controls.ts";

/** The system segmented control stays readable up to this many segments (Mail, Reminders). */
export const MAX_SEGMENTS = 3;

export type FilterValues = Readonly<Record<string, readonly string[]>>;
export type ChipFacet = DataTableFacet & { readonly chips: readonly DataTableFacetChip[] };
export type ChipLook = "segment" | "menu" | "chips";
type SortOption = NonNullable<DataTableProps["sortOptions"]>[number];

export function isChipFacet(facet: DataTableFacet): facet is ChipFacet {
  return facet.chips !== undefined;
}

export function sameValues(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

export function selectedChipOf(
  facet: ChipFacet,
  selected: readonly string[],
): DataTableFacetChip | undefined {
  return facet.chips.find((chip) => sameValues(chip.values, selected));
}

/** A chip nobody matches stays out when the facet hides empty ones, unless it is the pressed one. */
export function visibleChipsOf(
  facet: ChipFacet,
  pressed: DataTableFacetChip | undefined,
): readonly DataTableFacetChip[] {
  if (facet.hideEmpty !== true) return facet.chips;
  return facet.chips.filter((chip) => chip === pressed || chip.count !== 0);
}

export function chipLabelOf(chip: DataTableFacetChip, showCounts: boolean | undefined): string {
  return showCounts === true && chip.count !== undefined
    ? `${chip.label} (${chip.count})`
    : chip.label;
}

export function chipLookOf(args: {
  readonly facet: ChipFacet;
  readonly visible: readonly DataTableFacetChip[];
  readonly android: boolean;
}): ChipLook {
  const { facet, visible, android } = args;
  if (android) return facet.display === "select" ? "menu" : "chips";
  // With no chip pressed the segments show none selected, like the web's unselected filter.
  const fitsSegments = visible.length >= 2 && visible.length <= MAX_SEGMENTS;
  return fitsSegments && facet.display !== "select" ? "segment" : "menu";
}

/** What a tap on a chip sets: a pressed chip clears the facet only when the facet has no "all" chip to return to. */
export function valuesAfterChipTap(
  facet: ChipFacet,
  chip: DataTableFacetChip,
  pressed: DataTableFacetChip | undefined,
): readonly string[] {
  const hasAllChip = facet.chips.some((candidate) => candidate.values.length === 0);
  return chip === pressed && !hasAllChip ? [] : chip.values;
}

export function toggledValues(selected: readonly string[], value: string): readonly string[] {
  return selected.includes(value)
    ? selected.filter((entry) => entry !== value)
    : [...selected, value];
}

export function activeFacetCount(
  facets: readonly DataTableFacet[],
  values: FilterValues | undefined,
): number {
  return facets.filter((facet) => (values?.[facet.field]?.length ?? 0) > 0).length;
}

export function sameSort(a: DataTableSort | null | undefined, b: DataTableSort): boolean {
  return a?.field === b.field && a.dir === b.dir;
}

const sortEntryId = (option: SortOption): string => `sort:${option.field}:${option.dir}`;

export function sortMenuEntriesOf(
  options: readonly SortOption[],
  current: DataTableSort | null | undefined,
  sectionTitle: string,
): readonly SystemMenuAction[] {
  return options.map((option) => ({
    id: sortEntryId(option),
    title: option.label,
    section: sectionTitle,
    checked: sameSort(current, option),
  }));
}

export type MenuGroup = {
  readonly section: string | undefined;
  readonly entries: readonly SystemMenuAction[];
};

/** Each run of entries with the same section becomes one group; entries without a section form plain groups. */
export function menuGroupsOf(entries: readonly SystemMenuAction[]): readonly MenuGroup[] {
  const groups: { section: string | undefined; entries: SystemMenuAction[] }[] = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.section === entry.section) last.entries.push(entry);
    else groups.push({ section: entry.section, entries: [entry] });
  }
  return groups;
}

export function sortOfEntry(
  options: readonly SortOption[],
  entryId: string,
): DataTableSort | undefined {
  const picked = options.find((option) => sortEntryId(option) === entryId);
  return picked === undefined ? undefined : { field: picked.field, dir: picked.dir };
}

/** Props of the table that the native list cannot show; each one is reported, never dropped silently. */
export function unsupportedListPropsOf(
  props: DataTableProps,
  platform: { readonly android: boolean },
): readonly string[] {
  const gaps: string[] = [];
  if ((props.dateRangeFacets?.length ?? 0) > 0) gaps.push("DataTable dateRangeFacets");
  if (props.filterFacets?.some((facet) => facet.onSearchChange !== undefined) === true) {
    gaps.push("DataTable facet search");
  }
  if (props.rowMuted !== undefined) gaps.push("DataTable rowMuted");
  if (props.rowStruck !== undefined) gaps.push("DataTable rowStruck");
  if (props.rowFill !== undefined) gaps.push("DataTable rowFill");
  if (props.cellEditor !== undefined) gaps.push("DataTable cellEditor");
  // The iPhone's select mode has no field for a typed confirmation, so such actions are not offered there.
  if (
    !platform.android &&
    props.bulk?.actions.some((action) => action.typeToConfirm !== undefined)
  ) {
    gaps.push("DataTable bulk typeToConfirm (iOS)");
  }
  return gaps;
}
