import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { pluralKey } from "../headless/plural-key.ts";
import { useTranslation } from "../i18n.tsx";
import { NativeActionOverflowMenu } from "./action-overflow-menu.tsx";
import { fontFamilyStyle } from "./palette.ts";
import type { SelectionBarModel } from "./row-selection.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const ICON_SIZE = 24;
const TARGET_SIZE = 48;

const barStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: TARGET_SIZE + 8,
      paddingHorizontal: 4,
      backgroundColor: colors.secondary,
    },
    target: {
      width: TARGET_SIZE,
      height: TARGET_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
    count: {
      flex: 1,
      fontSize: 20,
      color: colors.foreground,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

/** The list header while rows are selected on Android: count and close at the left, delete and overflow at the right. */
export function SelectionBar({ bar }: { readonly bar: SelectionBarModel }): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  return (
    <View testID="selection-bar" style={styles.bar}>
      <Pressable
        role="button"
        testID="selection-end"
        accessibilityLabel={t("kumiko.list.selection.end")}
        onPress={bar.onEnd}
        style={styles.target}
      >
        <ControlSymbol name="x" size={ICON_SIZE} color={theme.foreground} />
      </Pressable>
      <Text role="heading" testID="selection-count" style={styles.count}>
        {t(pluralKey("kumiko.list.selection.count", bar.count), { count: bar.count })}
      </Text>
      {bar.onDelete === undefined ? null : (
        <Pressable
          role="button"
          testID="selection-delete"
          accessibilityLabel={t("kumiko.actions.delete")}
          onPress={bar.onDelete}
          style={styles.target}
        >
          <ControlSymbol name="trash" size={ICON_SIZE} color={theme.foreground} />
        </Pressable>
      )}
      {bar.overflow.length === 0 ? null : (
        <NativeActionOverflowMenu
          items={bar.overflow}
          label={t("kumiko.list.row-actions.more")}
          testId="selection-more"
        />
      )}
    </View>
  );
}
