import type { SFSymbol } from "sf-symbols-typescript";
import type { ToolbarActionButton } from "../components/render-list-toolbar-action.tsx";
import { selectionDiffersFromDefaults } from "../hooks/use-list-url-state.ts";
import type { DataTableProps } from "../primitives.tsx";
import type { Translate } from "./data-table-text.ts";
import type { HeaderButtonSpec, HeaderMenuEntrySpec } from "./header-bridge.ts";
import {
  activeFacetCount,
  isChipFacet,
  sortMenuEntriesOf,
  sortOfEntry,
  toggledValues,
} from "./list-controls-model.ts";
import { runToolbarAction } from "./list-header.tsx";

export type ListHeaderMenuInput = {
  readonly props: DataTableProps;
  readonly menuActions: readonly ToolbarActionButton[];
  readonly t: Translate;
  readonly reportFailure: (error: unknown) => void;
  readonly sfSymbolFor: ((iconKey: string) => SFSymbol | undefined) | undefined;
  /** Absent unless the list can enter select mode (iPhone). */
  readonly startSelect: (() => void) | undefined;
};

/** The filter button: one section per option facet, chosen options checked, "Reset" last. */
function filterButtonOf({ props, t }: ListHeaderMenuInput): HeaderButtonSpec | undefined {
  const facets = (props.filterFacets ?? []).filter((facet) => !isChipFacet(facet));
  const { filterValues, defaultFilterValues, onFilterChange, onFilterReset } = props;
  if (facets.length === 0 || onFilterChange === undefined) return undefined;
  const active = activeFacetCount(facets, filterValues) > 0;
  const entries: HeaderMenuEntrySpec[] = facets.flatMap((facet) => {
    const selected = filterValues?.[facet.field] ?? [];
    return facet.options.map((option) => ({
      key: `filter:${facet.field}:${option.value}`,
      label: option.label,
      section: facet.label,
      checked: selected.includes(option.value),
      onPress: () => onFilterChange(facet.field, toggledValues(selected, option.value)),
    }));
  });
  if (
    onFilterReset !== undefined &&
    selectionDiffersFromDefaults(filterValues, defaultFilterValues)
  ) {
    entries.push({
      key: "filter:reset",
      label: t("kumiko.list.filter.reset"),
      onPress: onFilterReset,
    });
  }
  return {
    key: "filter",
    label: t("kumiko.list.filter"),
    symbol: active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle",
    iconKey: "filter",
    active,
    menu: entries,
    onPress: () => {},
  };
}

function sortEntriesOf({
  props,
  t,
}: Pick<ListHeaderMenuInput, "props" | "t">): HeaderMenuEntrySpec[] {
  const { sortOptions, sort, onSortChange } = props;
  if (sortOptions === undefined || sortOptions.length === 0 || onSortChange === undefined) {
    return [];
  }
  return sortMenuEntriesOf(sortOptions, sort, t("kumiko.list.sort-by")).map((entry) => ({
    key: entry.id,
    label: entry.title,
    ...(entry.section !== undefined && { section: entry.section }),
    ...(entry.checked !== undefined && { checked: entry.checked }),
    onPress: () => {
      const next = sortOfEntry(sortOptions, entry.id);
      if (next !== undefined) onSortChange(next);
    },
  }));
}

function toolbarActionEntryOf(
  action: ToolbarActionButton,
  { t, reportFailure, sfSymbolFor }: ListHeaderMenuInput,
): HeaderMenuEntrySpec {
  const symbol = action.icon === undefined ? undefined : sfSymbolFor?.(action.icon);
  return {
    key: `action:${action.id}`,
    label: action.label,
    ...(symbol !== undefined && { symbol }),
    ...(action.disabledReason !== undefined && { subtitle: action.disabledReason }),
    ...(action.style === "danger" && { destructive: true }),
    ...(action.disabled === true && { disabled: true }),
    onPress: () => runToolbarAction(action, t, reportFailure),
  };
}

/** The "..." button: sort order, the toolbar's other actions, and select mode. */
function moreButtonOf(input: ListHeaderMenuInput): HeaderButtonSpec | undefined {
  const { menuActions, t, startSelect } = input;
  const entries: HeaderMenuEntrySpec[] = [
    ...sortEntriesOf(input),
    ...menuActions.map((action) => toolbarActionEntryOf(action, input)),
  ];
  if (startSelect !== undefined) {
    entries.push({
      key: "select",
      label: t("kumiko.list.selection.start"),
      symbol: "checkmark.circle",
      onPress: startSelect,
    });
  }
  if (entries.length === 0) return undefined;
  return {
    key: "more",
    label: t("kumiko.list.row-actions.more"),
    symbol: "ellipsis.circle",
    iconKey: "more-horizontal",
    menu: entries,
    onPress: () => {},
  };
}

/** The navigation bar's list buttons: filter, then "more". */
export function listHeaderButtonsOf(input: ListHeaderMenuInput): readonly HeaderButtonSpec[] {
  return [filterButtonOf(input), moreButtonOf(input)].filter(
    (button): button is HeaderButtonSpec => button !== undefined,
  );
}
