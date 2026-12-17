import { type ReactNode, useMemo } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { HeaderButtonSpec } from "./header-bridge.ts";
import { cardEdgeStyle, fontFamilyStyle, PRESS_RIPPLE } from "./palette.ts";
import { type SystemMenuAction, useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const FIELD_HEIGHT = 36;
const PILL_HEIGHT = 48;
// The system's translucent fill (iOS tertiary system fill): the field lets the sidebar glass through, like Settings.
const SYSTEM_FILL = "rgba(120,120,128,0.16)";

const rowStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginHorizontal: 16,
      marginTop: 8,
    },
    field: {
      flex: 1,
      height: FIELD_HEIGHT,
      paddingHorizontal: 12,
      borderRadius: FIELD_HEIGHT / 2,
      fontSize: 17,
      color: colors.foreground,
      backgroundColor: SYSTEM_FILL,
      ...fontFamilyStyle(colors.fontFamily),
    },
    pill: {
      flex: 1,
      height: PILL_HEIGHT,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      borderRadius: PILL_HEIGHT / 2,
      backgroundColor: colors.brandLook === true ? colors.card : SYSTEM_FILL,
      ...cardEdgeStyle(colors),
      overflow: "hidden",
    },
    pillField: {
      flex: 1,
      // Android pads a TextInput itself; without this the placeholder is cut by the pill's height.
      paddingVertical: 0,
      textAlignVertical: "center",
      fontSize: 16,
      color: colors.foreground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    pillHint: {
      flex: 1,
      fontSize: 16,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    plus: {
      width: FIELD_HEIGHT,
      height: FIELD_HEIGHT,
      borderRadius: FIELD_HEIGHT / 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: SYSTEM_FILL,
    },
  }),
);

/** The sidebar's own search field and plus, for a split whose columns have no navigation bar of ours to hold them. */
export function SidebarSearchRow({
  placeholder,
  onChangeText,
  createButton,
  onOpen,
}: {
  readonly placeholder: string;
  readonly onChangeText: (text: string) => void;
  readonly createButton: HeaderButtonSpec | undefined;
  /** Android: the pill is a button that opens the full-page search instead of a field that filters in place. */
  readonly onOpen?: (() => void) | undefined;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const { Menu } = useSystemControls();
  const entries = createButton?.menu;
  const actions = useMemo(
    (): readonly SystemMenuAction[] =>
      (entries ?? []).map((entry) => ({
        id: entry.key,
        title: entry.label,
        ...(entry.subtitle !== undefined && { subtitle: entry.subtitle }),
        ...(entry.disabled === true && { disabled: true }),
        ...(entry.section !== undefined && { section: entry.section }),
        ...(entry.iconKey !== undefined && { symbol: entry.iconKey }),
      })),
    [entries],
  );
  const pick = (id: string): void => {
    const entry = entries?.find((candidate) => candidate.key === id);
    if (entry?.disabled !== true) entry?.onPress();
  };
  return (
    <View style={styles.row} testID="sidebar-search-row">
      {Platform.OS === "android" && onOpen !== undefined ? (
        <Pressable
          role="button"
          testID="sidebar-search"
          accessibilityLabel={placeholder}
          onPress={onOpen}
          android_ripple={PRESS_RIPPLE}
          style={styles.pill}
        >
          <ControlSymbol name="search" size={20} color={theme.mutedForeground} />
          <Text style={styles.pillHint}>{placeholder}</Text>
        </Pressable>
      ) : Platform.OS === "android" ? (
        <View style={styles.pill}>
          <ControlSymbol name="search" size={20} color={theme.mutedForeground} />
          <TextInput
            testID="sidebar-search"
            style={styles.pillField}
            placeholder={placeholder}
            placeholderTextColor={theme.mutedForeground}
            onChangeText={onChangeText}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
          />
        </View>
      ) : (
        <TextInput
          testID="sidebar-search"
          style={styles.field}
          placeholder={placeholder}
          placeholderTextColor={theme.mutedForeground}
          onChangeText={onChangeText}
          clearButtonMode="while-editing"
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
        />
      )}
      {createButton !== undefined && entries === undefined ? (
        <Pressable
          role="button"
          testID="sidebar-create"
          accessibilityLabel={createButton.label}
          style={styles.plus}
          onPress={createButton.onPress}
        >
          <ControlSymbol name="plus" size={20} color={theme.primary} />
        </Pressable>
      ) : createButton === undefined || Menu === undefined ? null : (
        <Menu actions={actions} onPick={pick}>
          <Pressable
            role="button"
            testID="sidebar-create"
            accessibilityLabel={createButton.label}
            style={styles.plus}
          >
            <ControlSymbol name="plus" size={20} color={theme.primary} />
          </Pressable>
        </Menu>
      )}
    </View>
  );
}
