import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "../i18n.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { fontFamilyStyle } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const pageStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    back: {
      minWidth: FIELD_MIN_HEIGHT,
      minHeight: FIELD_MIN_HEIGHT,
      alignItems: "center",
      justifyContent: "center",
    },
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      minHeight: FIELD_MIN_HEIGHT + 8,
    },
    title: {
      paddingHorizontal: 24,
      paddingTop: 16,
      paddingBottom: 16,
      fontSize: 32,
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    scroll: { flex: 1 },
    content: { padding: 16, gap: 12 },
    searchInput: {
      flex: 1,
      minHeight: FIELD_MIN_HEIGHT,
      fontSize: FIELD_FONT_SIZE,
      color: colors.foreground,
      ...font,
    },
    clear: {
      minWidth: FIELD_MIN_HEIGHT,
      minHeight: FIELD_MIN_HEIGHT,
      alignItems: "center",
      justifyContent: "center",
    },
  });
});

/** A full page over the app, Android's form of a sheet: arrow back, a large title or a search bar, the content below. */
export function AndroidPage({
  visible,
  onClose,
  title,
  bar,
  children,
}: {
  readonly visible: boolean;
  readonly onClose: () => void;
  /** Large title under the bar; left out while the bar is a search field. */
  readonly title?: string | undefined;
  /** Replaces the empty space right of the arrow. */
  readonly bar?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(pageStyles);
  const colors = useNativeTheme();
  const t = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { paddingTop: insets.top }]} testID="android-page">
        <View style={styles.bar}>
          <Pressable
            role="button"
            testID="android-page-back"
            accessibilityLabel={t("kumiko.actions.back")}
            onPress={onClose}
            style={styles.back}
          >
            <ControlSymbol name="arrow-left" size={24} color={colors.foreground} />
          </Pressable>
          {bar}
        </View>
        {title === undefined ? null : (
          <Text role="heading" style={styles.title}>
            {title}
          </Text>
        )}
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

/** The input of a full-page search, with a cross that empties it. */
export function AndroidSearchBar({
  value,
  onChangeText,
  placeholder,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly placeholder: string;
}): ReactNode {
  const styles = useThemedStyles(pageStyles);
  const colors = useNativeTheme();
  const t = useTranslation();
  return (
    <>
      <TextInput
        role="searchbox"
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        accessibilityLabel={placeholder}
        placeholderTextColor={colors.mutedForeground}
        selectionColor={colors.primary}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        style={styles.searchInput}
      />
      {value === "" ? null : (
        <Pressable
          role="button"
          accessibilityLabel={t("kumiko.dialog.close")}
          onPress={() => onChangeText("")}
          style={styles.clear}
        >
          <ControlSymbol name="x" size={18} color={colors.foreground} />
        </Pressable>
      )}
    </>
  );
}
