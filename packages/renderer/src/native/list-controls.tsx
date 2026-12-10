import { type ReactNode, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ToolbarActionButton } from "../components/render-list-toolbar-action.tsx";
import type { DataTableFacetChip } from "../data-table-facet-types.ts";
import { selectionDiffersFromDefaults } from "../hooks/use-list-url-state.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableFacet, DataTableProps } from "../primitives.tsx";
import { OverflowTrigger } from "./action-overflow-menu.tsx";
import {
  activeFacetCount,
  type ChipFacet,
  chipLabelOf,
  chipLookOf,
  isChipFacet,
  menuGroupsOf,
  selectedChipOf,
  sortMenuEntriesOf,
  sortOfEntry,
  toggledValues,
  unsupportedListPropsOf,
  valuesAfterChipTap,
  visibleChipsOf,
} from "./list-controls-model.ts";
import { runToolbarAction } from "./list-header.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { useReportRowFailure } from "./row-actions.ts";
import { NativeSheet } from "./sheet.tsx";
import { type SystemMenuAction, useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

// Matches the toolbar padding of the list card; the chip row bleeds to the card edge so a cut chip shows it scrolls.
const TOOLBAR_INSET = 12;
const PAGE_INSET = 16;

const controlStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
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
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.borderStrong,
    },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipScrollPage: { marginHorizontal: 0 },
    chipRowPage: { paddingVertical: 8, paddingHorizontal: PAGE_INSET },
    chipPageOn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: colors.secondaryContainer,
      borderColor: colors.secondaryContainer,
    },
    chipLabelPageOn: { color: colors.onSecondaryContainer },
    chipLabel: { fontSize: 14, fontWeight: "500", color: colors.foreground, ...font },
    chipLabelOn: { color: colors.primaryForeground },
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
    group: { paddingVertical: 8 },
    groupTitle: {
      paddingHorizontal: 16,
      paddingVertical: 6,
      fontSize: 13,
      color: colors.mutedForeground,
      ...font,
    },
    option: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      backgroundColor: colors.card,
    },
    optionTexts: { flex: 1, paddingVertical: 8 },
    optionDim: { opacity: 0.5 },
    optionLabel: { fontSize: 16, color: colors.foreground, ...font },
    optionDestructive: { color: colors.destructive },
    optionSubtitle: { fontSize: 13, color: colors.mutedForeground, ...font },
    reset: { padding: 16 },
    resetLabel: { fontSize: 16, color: colors.primary, ...font },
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
              {tonal ? (
                <ControlSymbol name="check" size={14} color={theme.onSecondaryContainer} />
              ) : null}
              <Text
                numberOfLines={1}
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

/** Chip facets (named filters among them) under the title: segments, a menu or Material chips. */
export function ListChipFacets({
  props,
  onPage = false,
}: {
  readonly props: DataTableProps;
  /** Android draws the chips on the page background, outside the list card. */
  readonly onPage?: boolean;
}): ReactNode {
  const chipFacets = (props.filterFacets ?? []).filter(isChipFacet);
  if (chipFacets.length === 0) return null;
  return (
    <View testID="list-filter-chips">
      {chipFacets.map((facet) => (
        <ChipFacetRow key={facet.field} facet={facet} props={props} onPage={onPage} />
      ))}
    </View>
  );
}

function OptionRow({
  label,
  checked,
  onPress,
  testId,
  subtitle,
  disabled = false,
  destructive = false,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onPress: () => void;
  readonly testId: string;
  readonly subtitle?: string | undefined;
  readonly disabled?: boolean;
  readonly destructive?: boolean;
}): ReactNode {
  const styles = useThemedStyles(controlStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      testID={testId}
      onPress={onPress}
      style={[styles.option, disabled ? styles.optionDim : undefined]}
    >
      <View style={styles.optionTexts}>
        <Text style={[styles.optionLabel, destructive ? styles.optionDestructive : undefined]}>
          {label}
        </Text>
        {subtitle === undefined ? null : <Text style={styles.optionSubtitle}>{subtitle}</Text>}
      </View>
      {checked ? <ControlSymbol name="check" size={18} color={theme.primary} /> : null}
    </Pressable>
  );
}

function FilterSheet({
  props,
  facets,
  onClose,
}: {
  readonly props: DataTableProps;
  readonly facets: readonly DataTableFacet[];
  readonly onClose: () => void;
}): ReactNode {
  const styles = useThemedStyles(controlStyles);
  const t = useTranslation();
  const { filterValues, defaultFilterValues, onFilterChange, onFilterReset } = props;
  const canReset =
    onFilterReset !== undefined && selectionDiffersFromDefaults(filterValues, defaultFilterValues);
  return (
    <NativeSheet
      visible
      title={t("kumiko.list.filter")}
      onClose={onClose}
      testID="list-filter-sheet"
    >
      {facets.map((facet) => {
        const selected = selectedOf(props, facet);
        return (
          <View key={facet.field} style={styles.group}>
            <Text role="heading" style={styles.groupTitle}>
              {facet.label}
            </Text>
            {facet.options.map((option) => (
              <OptionRow
                key={option.value}
                label={option.label}
                checked={selected.includes(option.value)}
                testId={`list-filter-option-${facet.field}-${option.value}`}
                onPress={() => onFilterChange?.(facet.field, toggledValues(selected, option.value))}
              />
            ))}
          </View>
        );
      })}
      {canReset ? (
        <Pressable
          role="button"
          testID="list-filter-reset"
          onPress={onFilterReset}
          style={styles.reset}
        >
          <Text style={styles.resetLabel}>{t("kumiko.list.filter.reset")}</Text>
        </Pressable>
      ) : null}
    </NativeSheet>
  );
}

function FilterButton({ props }: { readonly props: DataTableProps }): ReactNode {
  const styles = useThemedStyles(controlStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const optionFacets = (props.filterFacets ?? []).filter((facet) => !isChipFacet(facet));
  if (optionFacets.length === 0) return null;
  const active = activeFacetCount(optionFacets, props.filterValues);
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
      {open ? (
        <FilterSheet props={props} facets={optionFacets} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

/** A sheet of menu rows: one headed group per section, chosen rows checked. */
export function SectionedMenuSheet({
  title,
  entries,
  onPick,
  onClose,
}: {
  readonly title: string;
  readonly entries: readonly SystemMenuAction[];
  readonly onPick: (id: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  const styles = useThemedStyles(controlStyles);
  return (
    <NativeSheet visible title={title} onClose={onClose} testID="list-more-sheet">
      {menuGroupsOf(entries).map((group) => (
        <View key={group.entries[0]?.id ?? group.section} style={styles.group}>
          {group.section === undefined ? null : (
            <Text role="heading" style={styles.groupTitle}>
              {group.section}
            </Text>
          )}
          {group.entries.map((entry) => (
            <OptionRow
              key={entry.id}
              label={entry.title}
              checked={entry.checked === true}
              subtitle={entry.subtitle}
              disabled={entry.disabled === true}
              destructive={entry.destructive === true}
              testId={`list-more-${entry.id}`}
              onPress={() => {
                onClose();
                onPick(entry.id);
              }}
            />
          ))}
        </View>
      ))}
    </NativeSheet>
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
  return (props.filterFacets?.length ?? 0) > 0 || canSort || menuActions.length > 0;
}

/** Reports what the native list cannot show of the table's props, while the list is mounted. */
export function ListGaps({ props }: { readonly props: DataTableProps }): ReactNode {
  const names = unsupportedListPropsOf(props, { android: Platform.OS === "android" });
  return (
    <>
      {names.map((name) => (
        <ReportGap key={name} name={name} />
      ))}
    </>
  );
}
