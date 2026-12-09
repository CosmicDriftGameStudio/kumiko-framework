import { type ReactNode, useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { DataTableServerGroup, DataTableServerGroups } from "../data-table-aggregate-types.ts";
import type { ListColumnViewModel, ListRowViewModel } from "../headless/index.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import { cellText } from "./data-table-text.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

export type ListSection = {
  readonly group: DataTableServerGroup;
  // Mutable because SectionList's section type is.
  data: ListRowViewModel[];
};

/**
 * Server groups slice the flat `rows` by each group's `rowCount`, in group order. Slicing runs on the
 * unfiltered rows because the counts include rows a swipe has hidden; `visible` then drops those.
 */
export function sectionsOf(
  rows: readonly ListRowViewModel[],
  serverGroups: DataTableServerGroups,
  visible: readonly ListRowViewModel[],
): ListSection[] {
  const visibleIds = new Set(visible.map((row) => row.id));
  let offset = 0;
  return serverGroups.groups.map((group) => {
    const members = rows.slice(offset, offset + group.rowCount);
    offset += group.rowCount;
    return {
      group,
      data: group.collapsed ? [] : members.filter((row) => visibleIds.has(row.id)),
    };
  });
}

const sectionStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 32,
      paddingTop: 20,
      paddingBottom: 6,
      backgroundColor: colors.background,
    },
    title: { fontSize: 14, fontWeight: "600", color: colors.mutedForeground, ...font },
    count: { fontSize: 13, color: colors.mutedForeground, ...font },
    more: { paddingHorizontal: 32, paddingVertical: 10 },
    moreText: { fontSize: 15, color: colors.primary, ...font },
  });
});

function useGroupLabel(
  group: DataTableServerGroup,
  column: ListColumnViewModel | undefined,
): string {
  const t = useTranslation();
  const locale = useOptionalLocale();
  if (group.label !== undefined) return group.label;
  if (group.value === null || group.value === "") return t("kumiko.list.group.empty");
  if (column === undefined) return String(group.value);
  const shown = cellText(
    { id: group.key, values: { [column.field]: group.value } },
    column,
    locale,
    t,
  );
  return shown === "" ? String(group.value) : shown;
}

/** Heading of one section; its rows load once the heading is on screen, and a tap folds the section. */
export function ListSectionHeader({
  group,
  owner,
  column,
}: {
  readonly group: DataTableServerGroup;
  readonly owner: DataTableServerGroups;
  readonly column: ListColumnViewModel | undefined;
}): ReactNode {
  const styles = useThemedStyles(sectionStyles);
  const label = useGroupLabel(group, column);
  // The list renders a heading only near the viewport, so mounting is the "visible" signal.
  const reportVisible = useRef(owner.onHeaderVisible);
  reportVisible.current = owner.onHeaderVisible;
  useEffect(() => reportVisible.current(group.key), [group.key]);
  return (
    <Pressable
      role="button"
      accessibilityState={{ expanded: !group.collapsed }}
      testID={`list-section-${group.key}`}
      onPress={() => owner.onToggle(group.key)}
      style={styles.header}
    >
      <Text style={styles.title}>{label}</Text>
      <Text style={styles.count}>{group.count.toLocaleString()}</Text>
    </Pressable>
  );
}

/** "Load more" under a section that has further rows on the server. */
export function ListSectionMore({
  group,
  owner,
}: {
  readonly group: DataTableServerGroup;
  readonly owner: DataTableServerGroups;
}): ReactNode {
  const styles = useThemedStyles(sectionStyles);
  const t = useTranslation();
  if (group.collapsed || (!group.hasMore && !group.loading)) return null;
  return (
    <Pressable
      role="button"
      testID={`list-section-${group.key}-more`}
      disabled={group.loading}
      onPress={() => owner.onLoadMore(group.key)}
      style={styles.more}
    >
      <View>
        <Text style={styles.moreText}>
          {group.loading ? t("kumiko.list.group.loading") : t("kumiko.list.group.load-more")}
        </Text>
      </View>
    </Pressable>
  );
}
