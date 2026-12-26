import { type ReactNode, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ToolbarActionButton } from "../components/render-list-toolbar-action.tsx";
import type { DataTableFacetChip } from "../data-table-facet-types.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableFacet, DataTableProps } from "../primitives.tsx";
import { OverflowTrigger } from "./action-overflow-menu.tsx";
import {
  activeFilterCount,
  type ChipFacet,
  chipLabelOf,
  chipLookOf,
  hasParamFilters,
  hasRangeFilters,
  optionFacetsOf,
  pageFacetsOf,
  selectedChipOf,
  sortMenuEntriesOf,
  sortOfEntry,
  valuesAfterChipTap,
  visibleChipsOf,
} from "./list-controls-model.ts";
import { FilterSheet } from "./list-filter-sheet.tsx";
import { runToolbarAction } from "./list-header.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { useReportRowFailure } from "./row-actions.ts";
import { SectionedMenuSheet } from "./sectioned-menu-sheet.tsx";
import { type SystemMenuAction, useSystemControls } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

// Matches the toolbar padding of the list card; the chip row bleeds to the card edge so a cut chip shows it scrolls.
const TOOLBAR_INSET = 12;
const PAGE_INSET = 16;

const controlStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const system = isSystemLook(colors);
  return StyleSheet.create({
    facetStack: { gap: Platform.OS === "ios" ? 8 : 0 },
    chipScroll: { marginHorizontal: -TOOLBAR_INSET },
    chipRow: {
      flexDirection: "row",
      gap: 8,
      paddingVertical: 2,
      paddingHorizontal: TOOLBAR_INSET,
    },
    chip: {
      flexShrink: 0,
      minHeight: 32,
      justifyContent: "center",
      paddingHorizontal: 12,
      // iPhone system look: category pills like Mail, grey and frameless, the chosen one inverted.
      borderRadius: system ? 999 : 8,
      borderWidth: system ? 0 : 1,
      borderColor: colors.borderStrong,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      ...(system ? { backgroundColor: colors.secondary } : {}),
    },
    chipOn: system
      ? { backgroundColor: colors.foreground }
      : { backgroundColor: colors.primary, borderColor: colors.primary },
    chipScrollPage: { marginHorizontal: 0 },
    chipRowPage: { paddingVertical: 8, paddingHorizontal: PAGE_INSET },
    chipPageOn: {
      backgroundColor: colors.secondaryContainer,
      borderColor: colors.secondaryContainer,
    },
    chipLabelPageOn: { color: colors.onSecondaryContainer },
    chipLabel: { fontSize: 14, fontWeight: "500", color: colors.foreground, ...font },
    chipLabelOn: { color: system ? colors.background : colors.primaryForeground },
    picker: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 40,
      paddingHorizontal: 12,
      borderRadius: 10,
      backgroundColor: colors.borderRow,
    },
    pickerLabel: { flex: 1, fontSize: 15, color: colors.foreground, ...font },
    pill: {
      minHeight: 36,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      borderRadius: 18,
      backgroundColor: colors.borderRow,
    },
    pillOn: { backgroundColor: colors.primary },
    pillLabel: { fontSize: 14, color: colors.foreground, ...font },
    pillLabelOn: { color: colors.primaryForeground },
  });
});

function selectedOf(props: DataTableProps, facet: DataTableFacet): readonly string[] {
  return props.filterValues?.[facet.field] ?? [];
}

function DrawnChips({
  facet,
  props,
  chips,
  pressed,
  onPage,
}: {
  readonly facet: ChipFacet;
  readonly props: DataTableProps;
  readonly chips: readonly DataTableFacetChip[];
  readonly pressed: DataTableFacetChip | undefined;
  readonly onPage: boolean;
}): ReactNode {
  const styles = useThemedStyles(controlStyles);
  const theme = useNativeTheme();
  const system = isSystemLook(theme);
  return (
    <ScrollView
      horizontal
      style={[styles.chipScroll, onPage ? styles.chipScrollPage : undefined]}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <View role="tablist" style={[styles.chipRow, onPage ? styles.chipRowPage : undefined]}>
        {chips.map((chip) => {
          const on = chip === pressed;
          const tonal = on && onPage;
          return (
            <Pressable
              key={chip.id}
              role="button"
              aria-pressed={on}
              aria-selected={on}
              testID={`list-filter-chip-${facet.field}-${chip.id}`}
              onPress={() =>
                props.onFilterChange?.(facet.field, valuesAfterChipTap(facet, chip, pressed))
              }
              style={[
                styles.chip,
                on && !onPage ? styles.chipOn : undefined,
                tonal ? styles.chipPageOn : undefined,
              ]}
            >
              {on && !system ? (
                <ControlSymbol
                  name="check"
                  size={14}
                  color={onPage ? theme.onSecondaryContainer : theme.primaryForeground}
                />
              ) : null}
              <Text
                style={[
                  styles.chipLabel,
                  on && !onPage ? styles.chipLabelOn : undefined,
                  tonal ? styles.chipLabelPageOn : undefined,
                ]}
              >
                {chipLabelOf(chip, facet.showCounts)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

function ChipFacetRow({
  facet,
  props,
  onPage,
}: {
  readonly facet: ChipFacet;
  readonly props: DataTableProps;
  readonly onPage: boolean;
}): ReactNode {
  const styles = useThemedStyles(controlStyles);
  const theme = useNativeTheme();
  const { SegmentedControl, Menu } = useSystemControls();
  const pressed = selectedChipOf(facet, selectedOf(props, facet));
  const visible = visibleChipsOf(facet, pressed);
  const look = chipLookOf({ facet, visible, android: Platform.OS === "android" });
  const choose = (chip: DataTableFacetChip | undefined): void => {
    if (chip !== undefined)
      props.onFilterChange?.(facet.field, valuesAfterChipTap(facet, chip, pressed));
  };
  if (look === "segment" && SegmentedControl !== undefined) {
    return (
      <SegmentedControl
        accessibilityLabel={facet.label}
        values={visible.map((chip) => chipLabelOf(chip, facet.showCounts))}
        selectedIndex={pressed === undefined ? -1 : visible.indexOf(pressed)}
        onChange={(index) => choose(visible[index])}
      />
    );
  }
  if (look === "menu" && Menu !== undefined) {
    return (
      <Menu
        fill
        actions={visible.map((chip) => ({
          id: chip.id,
          title: chipLabelOf(chip, facet.showCounts),
          checked: chip === pressed,
        }))}
        onPick={(id) => choose(visible.find((chip) => chip.id === id))}
      >
        <View role="button" accessibilityLabel={facet.label} style={styles.picker}>
          <Text numberOfLines={1} style={styles.pickerLabel}>
            {pressed === undefined ? facet.label : chipLabelOf(pressed, facet.showCounts)}
          </Text>
          <ControlSymbol name="chevron-down" size={16} color={theme.mutedForeground} />
        </View>
      </Menu>
    );
  }
  return (
    <DrawnChips facet={facet} props={props} chips={visible} pressed={pressed} onPage={onPage} />
  );
}

/** Query-parameter filters a navigation target set: one removable chip each, so a narrowed list never hides why. */
function ParamFilterChips({ props }: { readonly props: DataTableProps }): ReactNode {
  const styles = useThemedStyles(controlStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const { paramFilters, onParamFilterRemove } = props;
  if (paramFilters === undefined || paramFilters.length === 0) return null;
  return (
    <View style={styles.chipRow}>
      {paramFilters.map((filter) => (
        <Pressable
          key={filter.field}
          role="button"
          accessibilityLabel={`${t("kumiko.list.filter.reset")} ${filter.label}`}
          testID={`list-param-filter-${filter.field}`}
          onPress={() => onParamFilterRemove?.(filter.field)}
          style={[styles.chip, styles.chipPageOn]}
        >
          <Text numberOfLines={1} style={[styles.chipLabel, styles.chipLabelPageOn]}>
            {`${filter.label}: ${filter.valueText}`}
          </Text>
          <ControlSymbol name="x" size={14} color={theme.onSecondaryContainer} />
        </Pressable>
      ))}
    </View>
  );
}

/** Chip facets (named filters among them) under the title: segments, a menu or Material chips. */
export function ListChipFacets({
  props,
  onPage = false,
}: {
  readonly props: DataTableProps;
  /** Android draws the chips on the page background, outside the list card. */
  readonly onPage?: boolean;
}): ReactNode {
  const styles = useThemedStyles(controlStyles);
  const chipFacets = pageFacetsOf(props);
  if (chipFacets.length === 0 && !hasParamFilters(props)) return null;
  return (
    <View testID="list-filter-chips" style={styles.facetStack}>
      {chipFacets.map((facet) => (
        <ChipFacetRow key={facet.field} facet={facet} props={props} onPage={onPage} />
      ))}
      <ParamFilterChips props={props} />
    </View>
  );
}

function FilterButton({ props }: { readonly props: DataTableProps }): ReactNode {
  const styles = useThemedStyles(controlStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  if (optionFacetsOf(props).length === 0 && !hasRangeFilters(props)) return null;
  const active = activeFilterCount(props);
  const label = t("kumiko.list.filter");
  return (
    <>
      <Pressable
        role="button"
        accessibilityLabel={label}
        testID="list-filter-button"
        onPress={() => setOpen(true)}
        style={[styles.pill, active > 0 ? styles.pillOn : undefined]}
      >
        <ControlSymbol
          name="filter"
          size={16}
          color={active > 0 ? theme.primaryForeground : theme.foreground}
        />
        <Text style={[styles.pillLabel, active > 0 ? styles.pillLabelOn : undefined]}>
          {active > 0 ? `${label} (${active})` : label}
        </Text>
      </Pressable>
      {open ? <FilterSheet props={props} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function MoreMenu({
  entries,
  onPick,
}: {
  readonly entries: readonly SystemMenuAction[];
  readonly onPick: (id: string) => void;
}): ReactNode {
  const { Menu } = useSystemControls();
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const label = t("kumiko.list.row-actions.more");
  if (Menu !== undefined) {
    return (
      <Menu actions={entries} onPick={onPick}>
        <OverflowTrigger label={label} testId="list-more-menu" />
      </Menu>
    );
  }
  return (
    <>
      <OverflowTrigger label={label} testId="list-more-menu" onPress={() => setOpen(true)} />
      {open ? (
        <SectionedMenuSheet
          title={label}
          entries={entries}
          onPick={onPick}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

const TOOLBAR_ACTION_PREFIX = "action:";

/** The filter button and the "more" menu (sort order, then the toolbar's other actions) for the toolbar's end. */
export function ListControlButtons({
  props,
  menuActions,
}: {
  readonly props: DataTableProps;
  readonly menuActions: readonly ToolbarActionButton[];
}): ReactNode {
  const t = useTranslation();
  const reportFailure = useReportRowFailure();
  const { sortOptions, sort, onSortChange } = props;
  const sortEntries =
    sortOptions === undefined || sortOptions.length === 0 || onSortChange === undefined
      ? []
      : sortMenuEntriesOf(sortOptions, sort, t("kumiko.list.sort-by"));
  const entries: readonly SystemMenuAction[] = [
    ...sortEntries,
    ...menuActions.map((action) => ({
      id: `${TOOLBAR_ACTION_PREFIX}${action.id}`,
      title: action.label,
      destructive: action.style === "danger",
      disabled: action.disabled === true,
      ...(action.disabledReason !== undefined && { subtitle: action.disabledReason }),
      ...(action.icon !== undefined && { symbol: action.icon }),
    })),
  ];
  const pick = (id: string): void => {
    if (id.startsWith(TOOLBAR_ACTION_PREFIX)) {
      const picked = menuActions.find((action) => `${TOOLBAR_ACTION_PREFIX}${action.id}` === id);
      if (picked !== undefined) runToolbarAction(picked, t, reportFailure);
      return;
    }
    const next = sortOptions === undefined ? undefined : sortOfEntry(sortOptions, id);
    if (next !== undefined) onSortChange?.(next);
  };
  return (
    <>
      <FilterButton props={props} />
      {entries.length === 0 ? null : <MoreMenu entries={entries} onPick={pick} />}
    </>
  );
}

/** Whether the toolbar has anything of its own to show for these props. */
export function hasListControls(
  props: DataTableProps,
  menuActions: readonly ToolbarActionButton[],
): boolean {
  const canSort = (props.sortOptions?.length ?? 0) > 0 && props.onSortChange !== undefined;
  return (
    (props.filterFacets?.length ?? 0) > 0 ||
    hasRangeFilters(props) ||
    canSort ||
    hasParamFilters(props) ||
    menuActions.length > 0
  );
}
