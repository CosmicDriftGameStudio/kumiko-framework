import { createContext, type ReactNode, useEffect, useState } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import {
  type EdgeInsets,
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useQuery, useTranslation } from "../index.ts";
import { type BottomBarConfig, type BottomBarItem, MORE_AREA } from "./bottom-bar-areas.ts";
import { fontFamilyStyle } from "./palette.ts";
import { SectionedMenuSheet } from "./sectioned-menu-sheet.tsx";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors, toneNameOf } from "./tone-colors.ts";

// Five labels share the width, so large system fonts stop growing here instead of cutting the words.
const MAX_FONT_SCALE = 1.3;

const barStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    bar: {
      flexDirection: "row",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderRow,
      backgroundColor: colors.card,
    },
    item: { flex: 1, minHeight: 64, alignItems: "center", justifyContent: "center", gap: 4 },
    label: { fontSize: 12, color: colors.mutedForeground, ...font },
    labelSelected: { color: colors.foreground, fontWeight: "700" },
    badge: {
      position: "absolute",
      top: -6,
      left: 14,
      minWidth: 18,
      borderRadius: 9,
      paddingHorizontal: 4,
      alignItems: "center",
    },
    badgeText: { fontSize: 11, fontWeight: "700", ...font },
  });
});

/** The pages above the bar end where it starts, so they must not keep the gesture area free a second time. */
/** The window's own insets, for what covers the bottom bar, like a full-screen sheet. */
export const WindowInsetsContext = createContext<EdgeInsets | undefined>(undefined);

export function AboveBottomBar({
  barShown,
  children,
}: {
  readonly barShown: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const insets = useSafeAreaInsets();
  return (
    <WindowInsetsContext value={insets}>
      <SafeAreaInsetsContext.Provider value={barShown ? { ...insets, bottom: 0 } : insets}>
        {children}
      </SafeAreaInsetsContext.Provider>
    </WindowInsetsContext>
  );
}

export function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const opened = Keyboard.addListener("keyboardDidShow", () => setShown(true));
    const closed = Keyboard.addListener("keyboardDidHide", () => setShown(false));
    return () => {
      opened.remove();
      closed.remove();
    };
  }, []);
  return shown;
}

function Tab({
  item,
  selected,
  count,
  onPress,
}: {
  readonly item: BottomBarItem;
  readonly selected: boolean;
  readonly count?: number | undefined;
  readonly onPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  const tone = toneColors(theme, toneNameOf(item.badge?.tone ?? "negative") ?? "negative");
  return (
    <Pressable
      role="tab"
      testID={`bottom-bar-${item.screenId}`}
      aria-selected={selected}
      accessibilityState={{ selected }}
      accessibilityLabel={count === undefined ? item.label : `${item.label}, ${count}`}
      onPress={onPress}
      style={styles.item}
    >
      <View>
        <ControlSymbol
          name={item.icon ?? "more-horizontal"}
          size={24}
          color={selected ? theme.foreground : theme.mutedForeground}
        />
        {count === undefined ? null : (
          <View style={[styles.badge, { backgroundColor: tone.surface }]}>
            <Text
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              style={[styles.badgeText, { color: tone.text }]}
            >
              {count}
            </Text>
          </View>
        )}
      </View>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        maxFontSizeMultiplier={MAX_FONT_SCALE}
        style={[styles.label, selected && styles.labelSelected]}
      >
        {item.label}
      </Text>
    </Pressable>
  );
}

// The query runs with the viewer's own rights: an error or a missing right shows no number.
function CountedTab({
  badge,
  ...props
}: Parameters<typeof Tab>[0] & {
  readonly badge: NonNullable<BottomBarItem["badge"]>;
}): ReactNode {
  const { data, error } = useQuery<Readonly<Record<string, unknown>>>(
    badge.query,
    {},
    { live: true, batch: true },
  );
  const count = data?.[badge.field];
  return (
    <Tab
      {...props}
      count={error === null && typeof count === "number" && count > 0 ? count : undefined}
    />
  );
}

export function BottomBar({
  config,
  area,
  onOpenArea,
  onOpenMore,
}: {
  readonly config: BottomBarConfig;
  readonly area: string;
  readonly onOpenArea: (screenId: string) => void;
  readonly onOpenMore: (screenId: string) => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  const t = useTranslation();
  const insets = useSafeAreaInsets();
  const [moreOpen, setMoreOpen] = useState(false);
  const more = t("kumiko.native.more");
  return (
    <View role="tablist" testID="bottom-bar" style={[styles.bar, { paddingBottom: insets.bottom }]}>
      {config.items.map((item) => {
        const props = {
          item,
          selected: area === item.screenId,
          onPress: () => onOpenArea(item.screenId),
        };
        return item.badge === undefined ? (
          <Tab key={item.screenId} {...props} />
        ) : (
          <CountedTab key={item.screenId} {...props} badge={item.badge} />
        );
      })}
      {config.more.length === 0 ? null : (
        <Tab
          item={{ screenId: MORE_AREA, label: more, icon: "more-horizontal" }}
          selected={area === MORE_AREA}
          onPress={() => setMoreOpen(true)}
        />
      )}
      {moreOpen ? (
        <SectionedMenuSheet
          title={more}
          entries={config.more.map((item) => ({
            id: item.screenId,
            title: item.label,
            ...(item.section !== undefined && { section: item.section }),
          }))}
          onPick={onOpenMore}
          onClose={() => setMoreOpen(false)}
        />
      ) : null}
    </View>
  );
}
