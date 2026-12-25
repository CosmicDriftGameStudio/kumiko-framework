import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { SelectOptionEntry } from "../components/availability-options-select.tsx";
import type { GroupedSelectionViewProps } from "../components/multi-select-grouped.tsx";
import type { GroupState } from "../components/multi-select-grouped-model.ts";
import { useTranslation } from "../i18n.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT, fieldCardShape } from "./field-box-styles.ts";
import { RowRule } from "./layout-helpers.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const MARKER_SIZE = 22;
const ROW_INSET = 16;
/** A list up to this many choices is read at a glance; a search field would only push it down. */
export const GROUPED_SEARCH_MIN_CHOICES = 11;

const groupedStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    root: { gap: 8, marginTop: Platform.OS === "android" ? 8 : 0 },
    search: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: FIELD_MIN_HEIGHT,
      borderRadius: FIELD_MIN_HEIGHT / 2,
      paddingHorizontal: ROW_INSET,
      backgroundColor: colors.secondary,
    },
    searchInput: {
      flex: 1,
      minHeight: FIELD_MIN_HEIGHT,
      fontSize: FIELD_FONT_SIZE,
      color: colors.foreground,
      ...font,
    },
    card: { backgroundColor: colors.card, ...fieldCardShape(colors), overflow: "hidden" },
    row: { flexDirection: "row", alignItems: "center" },
    // Overlaps the row above: rounded to whole pixels, two filled rows can leave a light line between them.
    member: { paddingLeft: MARKER_SIZE + 12, marginTop: -StyleSheet.hairlineWidth },
    selected: { backgroundColor: colors.statusActiveSurface },
    choose: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: FIELD_MIN_HEIGHT,
      paddingHorizontal: ROW_INSET,
      paddingVertical: 8,
    },
    dimmed: { opacity: 0.5 },
    expand: {
      minWidth: FIELD_MIN_HEIGHT,
      minHeight: FIELD_MIN_HEIGHT,
      alignItems: "center",
      justifyContent: "center",
    },
    marker: {
      width: MARKER_SIZE,
      height: MARKER_SIZE,
      borderRadius: MARKER_SIZE / 2,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
      borderColor: colors.mutedForeground,
    },
    markerSquare: { borderRadius: 4 },
    markerFilled: { borderColor: colors.primary, backgroundColor: colors.primary },
    partial: { width: 10, height: 2, backgroundColor: colors.primaryForeground },
    texts: { flex: 1, gap: 2 },
    label: { fontSize: FIELD_FONT_SIZE, color: colors.foreground, ...font },
    groupLabel: { fontWeight: "600" },
    description: { fontSize: 13, color: colors.mutedForeground, ...font },
    empty: { padding: ROW_INSET },
  });
});

function Marker({ state }: { readonly state: GroupState }): ReactNode {
  const styles = useThemedStyles(groupedStyles);
  const theme = useNativeTheme();
  return (
    <View
      testID={`grouped-marker-${state}`}
      style={[
        styles.marker,
        Platform.OS === "android" && styles.markerSquare,
        state === "unchecked" ? undefined : styles.markerFilled,
      ]}
    >
      {state === "checked" ? (
        <ControlSymbol name="check" size={14} color={theme.primaryForeground} />
      ) : null}
      {state === "partial" ? <View style={styles.partial} /> : null}
    </View>
  );
}

function ChooseRow({
  option,
  state,
  disabled,
  isGroup,
  onPress,
}: {
  readonly option: SelectOptionEntry;
  readonly state: GroupState;
  readonly disabled: boolean;
  readonly isGroup: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(groupedStyles);
  const blocked = disabled || option.disabled === true;
  const checked = state === "partial" ? "mixed" : state === "checked";
  return (
    <Pressable
      role="checkbox"
      aria-checked={checked}
      accessibilityLabel={option.label}
      accessibilityState={{ checked, disabled: blocked }}
      disabled={blocked}
      onPress={onPress}
      style={[styles.choose, blocked ? styles.dimmed : undefined]}
    >
      <Marker state={state} />
      <View style={styles.texts}>
        <Text style={[styles.label, isGroup ? styles.groupLabel : undefined]}>{option.label}</Text>
        {option.description === undefined ? null : (
          <Text style={styles.description}>{option.description}</Text>
        )}
      </View>
    </Pressable>
  );
}

export function NativeGroupedSelection({
  id,
  groups,
  selected,
  disabled,
  query,
  onQueryChange,
  stateOf,
  onToggleGroup,
  onToggleMember,
  onToggleExpand,
}: GroupedSelectionViewProps): ReactNode {
  const styles = useThemedStyles(groupedStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const searchLabel = t("kumiko.list.search-placeholder");
  const choiceCount = groups.reduce((count, group) => count + 1 + group.members.length, 0);
  // A query narrows the groups, so the field stays while one is typed.
  const searchable = query !== "" || choiceCount >= GROUPED_SEARCH_MIN_CHOICES;
  return (
    <View style={styles.root}>
      {searchable ? (
        <View style={styles.search}>
          <ControlSymbol name="search" size={18} color={theme.mutedForeground} />
          <TextInput
            accessibilityLabel={searchLabel}
            placeholder={searchLabel}
            placeholderTextColor={theme.mutedForeground}
            value={query}
            onChangeText={onQueryChange}
            autoCorrect={false}
            style={styles.searchInput}
          />
        </View>
      ) : null}
      <View testID={`${id}-grouped`} style={styles.card}>
        {groups.length === 0 ? (
          <Text style={[styles.description, styles.empty]}>{t("kumiko.combobox.empty")}</Text>
        ) : null}
        {groups.map((group, index) => {
          const state = stateOf(group);
          return (
            <View key={group.option.value}>
              {index > 0 ? <RowRule /> : null}
              <View style={[styles.row, state === "unchecked" ? undefined : styles.selected]}>
                <ChooseRow
                  option={group.option}
                  state={state}
                  disabled={disabled}
                  isGroup
                  onPress={() => onToggleGroup(group)}
                />
                {group.members.length === 0 ? null : (
                  <Pressable
                    role="button"
                    testID={`${id}-expand-${group.option.value}`}
                    accessibilityLabel={t(
                      group.expanded ? "kumiko.list.row.collapse" : "kumiko.list.row.expand",
                      { title: group.option.label },
                    )}
                    aria-expanded={group.expanded}
                    onPress={() => onToggleExpand(group.option.value)}
                    style={styles.expand}
                  >
                    <ControlSymbol
                      name={group.expanded ? "chevron-up" : "chevron-down"}
                      size={16}
                      color={theme.mutedForeground}
                    />
                  </Pressable>
                )}
              </View>
              {group.expanded
                ? group.members.map((member) => (
                    <View
                      key={member.value}
                      style={[
                        styles.row,
                        styles.member,
                        selected.has(member.value) ? styles.selected : undefined,
                      ]}
                    >
                      <ChooseRow
                        option={member}
                        state={selected.has(member.value) ? "checked" : "unchecked"}
                        disabled={disabled}
                        isGroup={false}
                        onPress={() => onToggleMember(group, member.value)}
                      />
                    </View>
                  ))
                : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}
