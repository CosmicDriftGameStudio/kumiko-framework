import type { ReactNode } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from "react-native";
import { useTranslation } from "../i18n.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const MIN_TAP_SIZE = 44;
const MIN_FONT_SIZE = 16;

const sheetStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingLeft: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.borderStrong,
    },
    title: {
      flex: 1,
      paddingVertical: 12,
      fontSize: 17,
      fontWeight: "600",
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    close: {
      minHeight: MIN_TAP_SIZE,
      minWidth: MIN_TAP_SIZE,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    closeLabel: { fontSize: MIN_FONT_SIZE, fontWeight: "500", color: colors.primary, ...font },
    scroll: { flex: 1 },
    content: { padding: 16, gap: 12 },
    footer: {
      padding: 16,
      gap: 8,
      backgroundColor: colors.card,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderStrong,
    },
    textField: {
      minHeight: MIN_TAP_SIZE,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radiusScale(colors.radius).md,
      backgroundColor: colors.card,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: MIN_FONT_SIZE,
      color: colors.foreground,
      ...font,
    },
  });
});

export type SheetProps = {
  readonly visible: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly testID?: string | undefined;
};

/** A page sheet over the screen; the Modal stays in the React tree, so theme, locale and toast contexts reach its content. */
export function NativeSheet({
  visible,
  title,
  onClose,
  children,
  footer,
  testID,
}: SheetProps): ReactNode {
  const styles = useThemedStyles(sheetStyles);
  const t = useTranslation();
  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.root} testID={testID}>
        <View style={styles.header}>
          <Text role="heading" style={styles.title}>
            {title}
          </Text>
          <Pressable role="button" onPress={onClose} style={styles.close}>
            <Text style={styles.closeLabel}>{t("kumiko.dialog.close")}</Text>
          </Pressable>
        </View>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
        {footer === undefined ? null : <View style={styles.footer}>{footer}</View>}
      </View>
    </Modal>
  );
}

export function SheetTextInput(props: TextInputProps): ReactNode {
  const styles = useThemedStyles(sheetStyles);
  const colors = useNativeTheme();
  return (
    <TextInput
      placeholderTextColor={colors.mutedForeground}
      selectionColor={colors.primary}
      keyboardAppearance={colors.dark ? "dark" : "light"}
      autoCapitalize="none"
      autoCorrect={false}
      {...props}
      style={styles.textField}
    />
  );
}
