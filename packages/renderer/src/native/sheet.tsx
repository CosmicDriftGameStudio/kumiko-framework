import { type ReactNode, useContext, useState } from "react";
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { useTranslation } from "../i18n.tsx";
import { AndroidSheetHandle } from "./android-sheet-handle.tsx";
import { FIELD_FONT_SIZE, fieldBoxStyles } from "./field-box-styles.ts";
import { DockArea, SheetDockContext } from "./form-dock.tsx";
import type { HeaderSearchSpec } from "./header-bridge.ts";
import { KeyboardRoomContext } from "./keyboard-room.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import { SheetChromeContext } from "./sheet-chrome-context.ts";
import { SheetBackButton, SheetCloseButton } from "./sheet-header.tsx";
import { SheetHeaderContext } from "./sheet-header-context.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

// Wide enough for a localized "Close" so the capsule never wraps.
const SHEET_SIDE_MIN_WIDTH = 104;

const sheetStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.borderStrong,
    },
    side: { flexGrow: 1, flexBasis: 0, minWidth: SHEET_SIDE_MIN_WIDTH, flexDirection: "row" },
    sideEnd: { justifyContent: "flex-end" },
    title: {
      flex: 1,
      textAlign: "center",
      fontSize: 17,
      fontWeight: "600",
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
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
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: FIELD_FONT_SIZE,
      color: colors.foreground,
      ...font,
    },
  });
});

export type SheetProps = {
  /** The system search field in the bar; iPhone only, the drawn sheet leaves its search to the content. */
  readonly search?: HeaderSearchSpec | undefined;
  readonly visible: boolean;
  readonly title: string;
  readonly onClose: () => void;
  /** Closes without asking; for an owner whose `onClose` asks about unsaved input, which the system sheet has already done. */
  readonly onDiscard?: (() => void) | undefined;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly testID?: string | undefined;
  /** A "+" in the bar of the system sheet; the drawn sheet leaves it to its content. */
  readonly addAction?: { readonly label: string; readonly onPress: () => void } | undefined;
  /** "back" shows the round arrow on the left, for a sheet opened from another one. */
  readonly dismiss?: "close" | "back";
  /** The iPhone system sheet rises to half the height with a grabber; the drawn sheet ignores it. */
  readonly compact?: boolean;
};

/** A page sheet over the screen; the Modal stays in the React tree, so theme, locale and toast contexts reach its content. */
export function NativeSheet(props: SheetProps): ReactNode {
  const Chrome = useContext(SheetChromeContext);
  return Chrome === undefined ? <DrawnSheet {...props} /> : <Chrome {...props} />;
}

function DrawnSheet({
  visible,
  title,
  onClose,
  children,
  footer,
  testID,
  dismiss = "close",
}: SheetProps): ReactNode {
  const styles = useThemedStyles(sheetStyles);
  const t = useTranslation();
  // The full-height Android modal draws under the status bar; the context read tolerates a missing provider.
  const [docked, setDocked] = useState<ReactNode>(null);
  const statusBarInset = useContext(SafeAreaInsetsContext)?.top ?? 0;
  const rootStyle =
    Platform.OS === "android" ? [styles.root, { paddingTop: statusBarInset }] : styles.root;
  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={rootStyle} testID={testID}>
        <AndroidSheetHandle />
        <View style={styles.header}>
          <View style={styles.side}>
            {dismiss === "back" && <SheetBackButton onPress={onClose} />}
          </View>
          <Text role="heading" style={styles.title}>
            {title}
          </Text>
          <View style={[styles.side, styles.sideEnd]}>
            {dismiss === "close" && (
              <SheetCloseButton label={t("kumiko.dialog.close")} onPress={onClose} />
            )}
          </View>
        </View>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          {/* A form in here keeps its own buttons: the header it would reach belongs to the sheet below. */}
          <KeyboardRoomContext value={false}>
            <SheetHeaderContext value={undefined}>
              <ScreenHeaderContext value={undefined}>
                <SheetDockContext value={setDocked}>{children}</SheetDockContext>
              </ScreenHeaderContext>
            </SheetHeaderContext>
          </KeyboardRoomContext>
        </ScrollView>
        <DockArea>{docked}</DockArea>
        {footer === undefined ? null : <View style={styles.footer}>{footer}</View>}
      </View>
    </Modal>
  );
}

export function SheetTextInput(props: TextInputProps): ReactNode {
  const box = useThemedStyles(fieldBoxStyles);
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
      style={[box.box, styles.textField]}
    />
  );
}
