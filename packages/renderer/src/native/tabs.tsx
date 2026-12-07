import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { TabsProps } from "../primitives.tsx";
import { ChoiceList } from "./choice-list.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { NativeSheet } from "./sheet.tsx";
import { type SystemMenuAction, useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

type TabItem = TabsProps["items"][number];

const MAX_SEGMENTS = 4;

const tabsStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    strip: { paddingVertical: 8 },
    drawn: {
      flexDirection: "row",
      padding: 2,
      borderRadius: radiusScale(colors.radius).md,
      backgroundColor: colors.borderRow,
    },
    segment: {
      flex: 1,
      minHeight: 32,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 6,
      borderRadius: radiusScale(colors.radius).md - 2,
    },
    segmentOn: { backgroundColor: colors.card },
    segmentLabel: { fontSize: 13, fontWeight: "500", color: colors.mutedForeground, ...font },
    segmentLabelOn: { color: colors.foreground },
    current: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: radiusScale(colors.radius).md,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.borderRow,
    },
    currentLabel: { flex: 1, fontSize: 16, color: colors.foreground, ...font },
  });
});

function labelOf(item: TabItem): string {
  return item.count === undefined ? item.label : `${item.label} (${item.count})`;
}

function DrawnSegments({
  items,
  activeId,
  onSelect,
}: Pick<TabsProps, "items" | "activeId" | "onSelect">): ReactNode {
  const styles = useThemedStyles(tabsStyles);
  return (
    <View role="tablist" style={styles.drawn}>
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <Pressable
            key={item.id}
            role="tab"
            aria-selected={active}
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(item.id)}
            style={[styles.segment, active ? styles.segmentOn : undefined]}
          >
            <Text
              numberOfLines={1}
              style={[styles.segmentLabel, active ? styles.segmentLabelOn : undefined]}
            >
              {labelOf(item)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Segments(props: Pick<TabsProps, "items" | "activeId" | "onSelect">): ReactNode {
  const { SegmentedControl } = useSystemControls();
  const { items, activeId, onSelect } = props;
  if (SegmentedControl === undefined) return <DrawnSegments {...props} />;
  // -1 selects no segment, matching the drawn fallback while the active id is unknown.
  const selectedIndex = items.findIndex((item) => item.id === activeId);
  return (
    <SegmentedControl
      values={items.map(labelOf)}
      selectedIndex={selectedIndex}
      onChange={(index) => {
        const picked = items[index];
        if (picked !== undefined) onSelect(picked.id);
      }}
    />
  );
}

function CurrentTabRow({
  item,
  onPress,
}: {
  readonly item: TabItem | undefined;
  readonly onPress?: () => void;
}): ReactNode {
  const styles = useThemedStyles(tabsStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      role="button"
      accessibilityLabel={item?.label}
      onPress={onPress}
      style={styles.current}
    >
      <Text numberOfLines={1} style={styles.currentLabel}>
        {item === undefined ? "" : labelOf(item)}
      </Text>
      <ControlSymbol name="chevron-up-down" size={16} color={theme.mutedForeground} />
    </Pressable>
  );
}

function TabPicker({
  items,
  activeId,
  onSelect,
}: Pick<TabsProps, "items" | "activeId" | "onSelect">): ReactNode {
  const { Menu } = useSystemControls();
  const [open, setOpen] = useState(false);
  const current = items.find((item) => item.id === activeId);
  if (Menu !== undefined) {
    const actions: readonly SystemMenuAction[] = items.map((item) => ({
      id: item.id,
      title: labelOf(item),
      checked: item.id === activeId,
    }));
    return (
      <Menu actions={actions} onPick={onSelect}>
        <CurrentTabRow item={current} />
      </Menu>
    );
  }
  return (
    <>
      <CurrentTabRow item={current} onPress={() => setOpen(true)} />
      <NativeSheet visible={open} title={current?.label ?? ""} onClose={() => setOpen(false)}>
        <ChoiceList
          options={items.map((item) => ({ value: item.id, label: labelOf(item) }))}
          isSelected={(option) => option.value === activeId}
          onPick={(option) => {
            setOpen(false);
            onSelect(option.value);
          }}
        />
      </NativeSheet>
    </>
  );
}

/** Up to four tabs sit in a segmented control; more collapse into one row that opens a menu. */
export function NativeTabs({ items, activeId, onSelect, testId }: TabsProps): ReactNode {
  const styles = useThemedStyles(tabsStyles);
  const hasExtras = items.some(
    (item) => item.icon !== undefined || item.detail !== undefined || item.badge !== undefined,
  );
  return (
    <View testID={testId} style={styles.strip}>
      {hasExtras ? <ReportGap name="Tabs icon, detail and badge" /> : null}
      {items.length <= MAX_SEGMENTS ? (
        <Segments items={items} activeId={activeId} onSelect={onSelect} />
      ) : (
        <TabPicker items={items} activeId={activeId} onSelect={onSelect} />
      )}
    </View>
  );
}
