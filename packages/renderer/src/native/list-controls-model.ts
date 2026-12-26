import { Platform } from "react-native";
import { NAMED_FILTER_FACET_FIELD } from "../app/named-filter-facet.ts";
import type { DataTableRangeFacet } from "../data-table-aggregate-types.ts";
import type {
  DataTableDateRangeFacet,
  DataTableFacet,
  DataTableFacetChip,
} from "../data-table-facet-types.ts";
import type { DataTableSort } from "../data-table-sort-types.ts";
import { selectionDiffersFromDefaults } from "../hooks/use-list-url-state.ts";
import type { DataTableProps } from "../primitives.tsx";
import type { SystemMenuAction } from "./system-controls.ts";

/** The system segmented control stays readable up to this many segments (Mail, Reminders). */
export const MAX_SEGMENTS = 3;
/** Characters the segmented control shows across a phone's width before it cuts a label (measured: 16 in each of three). */
const SEGMENT_ROW_CHARS = 48;
/** Room for " (99)". Reserved up front, so the look cannot flip when the counts load. */
const SEGMENT_COUNT_CHARS = 5;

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

// Full-width scripts (CJK, Hangul, kana, fullwidth forms) and emoji take about two Latin characters of room.
const WIDE_CODE_POINT_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2e80, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f300, 0x1faff],
  [0x20000, 0x3fffd],
];

/** Label width in Latin-character units: one per code point, two for wide scripts and emoji. */
export function labelWidthOf(label: string): number {
  let width = 0;
  for (const character of label) {
    const codePoint = character.codePointAt(0) ?? 0;
    width += WIDE_CODE_POINT_RANGES.some(([from, to]) => codePoint >= from && codePoint <= to)
      ? 2
      : 1;
  }
  return width;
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
  if (facet.display === "select") return "menu";
  // A named filter stays in sight above the rows, however many entries it has.
  if (!fitsSegments) return facet.field === NAMED_FILTER_FACET_FIELD ? "chips" : "menu";
  const room =
    Math.floor(SEGMENT_ROW_CHARS / visible.length) -
    (facet.showCounts === true ? SEGMENT_COUNT_CHARS : 0);
  const labelsFit = visible.every((chip) => labelWidthOf(chip.label) <= room);
  return labelsFit ? "segment" : "chips";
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

/** On the iPhone only a short switch (segments, or scrolling chips for long labels) stands above the rows; longer chip facets go behind the filter button, as in Photos. */
function standsAboveRows(facet: DataTableFacet, values: FilterValues | undefined): boolean {
  if (!isChipFacet(facet)) return false;
  if (Platform.OS !== "ios") return true;
  const visible = visibleChipsOf(facet, selectedChipOf(facet, values?.[facet.field] ?? []));
  return chipLookOf({ facet, visible, android: false }) !== "menu";
}

export function pageFacetsOf(props: DataTableProps): readonly ChipFacet[] {
  return (props.filterFacets ?? [])
    .filter(isChipFacet)
    .filter((facet) => standsAboveRows(facet, props.filterValues));
}

export function hasNamedFilterFacet(props: DataTableProps): boolean {
  return (props.filterFacets ?? []).some((facet) => facet.field === NAMED_FILTER_FACET_FIELD);
}

export function hasParamFilters(props: DataTableProps): boolean {
  return (props.paramFilters?.length ?? 0) > 0;
}

/** The facets behind the filter button. */
export function optionFacetsOf(props: DataTableProps): readonly DataTableFacet[] {
  return (props.filterFacets ?? []).filter((facet) => !standsAboveRows(facet, props.filterValues));
}

export type FilterChoice = {
  readonly id: string;
  readonly label: string;
  readonly checked: boolean;
  /** What the facet holds after this choice is tapped. */
  readonly nextValues: readonly string[];
};

/** What the filter button offers for one facet: its options, or its chips. */
export function filterChoicesOf(
  facet: DataTableFacet,
  selected: readonly string[],
): readonly FilterChoice[] {
  if (!isChipFacet(facet)) {
    return facet.options.map((option) => ({
      id: option.value,
      label: option.label,
      checked: selected.includes(option.value),
      nextValues: toggledValues(selected, option.value),
    }));
  }
  const pressed = selectedChipOf(facet, selected);
  return visibleChipsOf(facet, pressed).map((chip) => ({
    id: chip.id,
    label: chipLabelOf(chip, facet.showCounts),
    checked: chip === pressed,
    nextValues: valuesAfterChipTap(facet, chip, pressed),
  }));
}

/** A facet with a single chip is named by that chip, so it gets no heading of its own. */
export function filterHeadingOf(facet: DataTableFacet): string | undefined {
  return isChipFacet(facet) && facet.chips.length === 1 ? undefined : facet.label;
}

export function dateRangesOf(props: DataTableProps): readonly DataTableDateRangeFacet[] {
  return props.onDateRangeChange === undefined ? [] : (props.dateRangeFacets ?? []);
}

export function numberRangesOf(props: DataTableProps): readonly DataTableRangeFacet[] {
  return props.onRangeChange === undefined ? [] : (props.rangeFacets ?? []);
}

export function hasRangeFilters(props: DataTableProps): boolean {
  return dateRangesOf(props).length > 0 || numberRangesOf(props).length > 0;
}

/** A system menu cannot take a date or typed text, so these facets send the filter button to the sheet. */
export function opensFilterSheet(props: DataTableProps): boolean {
  return (
    hasRangeFilters(props) ||
    optionFacetsOf(props).some((facet) => facet.onSearchChange !== undefined)
  );
}

function isDateRangeSet(facet: DataTableDateRangeFacet): boolean {
  return facet.from !== "" || facet.to !== "";
}

function isNumberRangeSet(facet: DataTableRangeFacet): boolean {
  return facet.min !== "" || facet.max !== "";
}

/** Filters in effect behind the filter button: option facets with a selection and ranges with a bound. */
export function activeFilterCount(props: DataTableProps): number {
  return (
    activeFacetCount(optionFacetsOf(props), props.filterValues) +
    dateRangesOf(props).filter(isDateRangeSet).length +
    numberRangesOf(props).filter(isNumberRangeSet).length
  );
}

export function canResetFilters(props: DataTableProps): boolean {
  if (props.onFilterReset === undefined) return false;
  return (
    selectionDiffersFromDefaults(props.filterValues, props.defaultFilterValues) ||
    dateRangesOf(props).some(isDateRangeSet) ||
    numberRangesOf(props).some(isNumberRangeSet)
  );
}

/** The number a typed bound stands for; unreadable text counts as empty. */
export function numberOfBound(text: string): number | "" {
  const trimmed = text.trim();
  if (trimmed === "") return "";
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : "";
}

/** Names of selected values the current options do not list stay readable while the sheet is open. */
export function optionsWithSelected(
  options: DataTableFacet["options"],
  selected: readonly string[],
  knownLabels: ReadonlyMap<string, string>,
): DataTableFacet["options"] {
  const listed = new Set(options.map((option) => option.value));
  const missing = selected
    .filter((value) => !listed.has(value))
    .map((value) => ({ value, label: knownLabels.get(value) ?? value }));
  return [...options, ...missing];
}
