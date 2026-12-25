import type { SFSymbol } from "sf-symbols-typescript";
import type { ToolbarActionButton } from "../components/render-list-toolbar-action.tsx";
import { selectionDiffersFromDefaults } from "../hooks/use-list-url-state.ts";
import type { DataTableProps } from "../primitives.tsx";
import type { Translate } from "./data-table-text.ts";
import type { HeaderButtonSpec, HeaderMenuEntrySpec } from "./header-bridge.ts";
import {
  activeFilterCount,
  filterChoicesOf,
  filterHeadingOf,
  opensFilterSheet,
  optionFacetsOf,
  sortMenuEntriesOf,
  sortOfEntry,
} from "./list-controls-model.ts";
import { runToolbarAction } from "./list-header.tsx";

export type ListHeaderMenuInput = {
  readonly props: DataTableProps;
  readonly menuActions: readonly ToolbarActionButton[];
  readonly t: Translate;
  readonly reportFailure: (error: unknown) => void;
  readonly sfSymbolFor: ((iconKey: string) => SFSymbol | undefined) | undefined;
  /** A short, unfiltered list has nothing to filter. */
  readonly withoutFilter?: boolean;
  /** Absent unless the list can enter select mode (iPhone). */
  readonly startSelect: (() => void) | undefined;
  /** Opens the filter sheet, which a system menu cannot replace once a range or a server search is among the filters. */
  readonly openFilterSheet: () => void;
  /** A text button shares the phone's bar: an idle filter moves into "...", or the bar drops buttons by width. */
  readonly foldsFilter?: boolean;
  /** Opens or closes all rows from the "..." menu, where the bar has no room for a text button. */
  readonly expandAll?: HeaderButtonSpec | undefined;
};

const filterSymbolOf = (active: boolean): HeaderButtonSpec["symbol"] =>
  active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle";

/** The filter button: a menu of the option facets, or the filter sheet when a menu cannot hold every filter. */
function filterButtonOf(input: ListHeaderMenuInput): HeaderButtonSpec | undefined {
  const { props, t } = input;
  const facets = optionFacetsOf(props);
  const { filterValues, defaultFilterValues, onFilterChange, onFilterReset } = props;
  const active = activeFilterCount(props) > 0;
  if (opensFilterSheet(props)) {
    return {
      key: "filter",
      label: t("kumiko.list.filter"),
      symbol: filterSymbolOf(active),
      iconKey: "filter",
      active,
      opensPopover: true,
      onPress: input.openFilterSheet,
    };
  }
  if (facets.length === 0 || onFilterChange === undefined) return undefined;
  const entries: HeaderMenuEntrySpec[] = facets.flatMap((facet) => {
    const section = filterHeadingOf(facet);
    return filterChoicesOf(facet, filterValues?.[facet.field] ?? []).map((choice) => ({
      key: `filter:${facet.field}:${choice.id}`,
      label: choice.label,
      ...(section !== undefined && { section }),
      checked: choice.checked,
      onPress: () => onFilterChange(facet.field, choice.nextValues),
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
    symbol: filterSymbolOf(active),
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
function moreButtonOf(
  input: ListHeaderMenuInput,
  foldedFilter: HeaderButtonSpec | undefined,
): HeaderButtonSpec | undefined {
  const { menuActions, t, startSelect, expandAll } = input;
  const entries: HeaderMenuEntrySpec[] = [
    ...(expandAll === undefined
      ? []
      : [{ key: expandAll.key, label: expandAll.label, onPress: expandAll.onPress }]),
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
  if (foldedFilter !== undefined) {
    entries.push(
      ...(foldedFilter.menu ?? [
        { key: "filter", label: foldedFilter.label, onPress: foldedFilter.onPress },
      ]),
    );
  }
  if (entries.length === 0) return undefined;
  return {
    key: "more",
    label: t("kumiko.list.row-actions.more"),
    symbol: "ellipsis.circle",
    iconKey: "more-vertical",
    menu: entries,
    onPress: () => {},
  };
}

/** The navigation bar's list buttons: filter, then "more". */
export function listHeaderButtonsOf(input: ListHeaderMenuInput): readonly HeaderButtonSpec[] {
  const filter = input.withoutFilter === true ? undefined : filterButtonOf(input);
  const folds = input.foldsFilter === true && filter?.active !== true;
  return [folds ? undefined : filter, moreButtonOf(input, folds ? filter : undefined)].filter(
    (button): button is HeaderButtonSpec => button !== undefined,
  );
}
