import { type ReactNode, useContext, useMemo, useState } from "react";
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
import { BarMainButton } from "./android-header.tsx";
import { AndroidSheetHandle } from "./android-sheet-handle.tsx";
import { WindowInsetsContext } from "./bottom-bar.tsx";
import { FIELD_FONT_SIZE, fieldBoxStyles } from "./field-box-styles.ts";
import { DockArea, SheetDockContext } from "./form-dock.tsx";
import { type HeaderButtonSpec, type HeaderSearchSpec, sheetStoreOf } from "./header-bridge.ts";
import { KeyboardRoom } from "./keyboard-room.tsx";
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
    // The arrow stands where the system draws it on a page.
    headerWithArrow: { paddingLeft: 6 },
    side: { minWidth: SHEET_SIDE_MIN_WIDTH, flexDirection: "row" },
    sideEnd: { justifyContent: "flex-end" },
    titleBesideArrow: { textAlign: "left" },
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
  /** Names the close control of the drawn sheet where closing keeps what was entered; default "Close". */
  readonly closeLabel?: string | undefined;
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
  closeLabel,
  children,
  footer,
  testID,
  dismiss = "close",
}: SheetProps): ReactNode {
  const styles = useThemedStyles(sheetStyles);
  const t = useTranslation();
  // The full-height Android modal draws under the status bar; the context read tolerates a missing provider.
  const [docked, setDocked] = useState<ReactNode>(null);
  const [mainButton, setMainButton] = useState<HeaderButtonSpec | undefined>(undefined);
  // Material's full-screen dialog: the arrow on the left, the form's main action on the right. The owner's
  // `onClose` already asks about unsaved input.
  const ownHeader = useMemo(
    () => ({
      ...sheetStoreOf({ setSpec: ({ buttons }) => setMainButton(buttons?.[0]) }),
      setDirty: () => {},
    }),
    [],
  );
  const pageInsets = useContext(SafeAreaInsetsContext);
  const statusBarInset = pageInsets?.top ?? 0;
  // The sheet covers the bottom bar, so the gesture area below it is the sheet's to keep free.
  const insets = useContext(WindowInsetsContext) ?? pageInsets;
  // A full page is left by its arrow; a grab bar would promise a sheet to drag.
  const isFullPage = mainButton !== undefined && dismiss === "close";
  const hasArrow = mainButton !== undefined || dismiss === "back";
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
        <KeyboardRoom>
          {isFullPage ? null : <AndroidSheetHandle />}
          <View style={[styles.header, hasArrow && styles.headerWithArrow]}>
            {mainButton === undefined ? (
              <View style={styles.side}>
                {dismiss === "back" && <SheetBackButton onPress={onClose} />}
              </View>
            ) : (
              <SheetBackButton onPress={onClose} />
            )}
            <Text
              role="heading"
              style={[styles.title, mainButton !== undefined && styles.titleBesideArrow]}
            >
              {title}
            </Text>
            {mainButton === undefined ? (
              <View style={[styles.side, styles.sideEnd]}>
                {dismiss === "close" && (
                  <SheetCloseButton
                    label={closeLabel ?? t("kumiko.dialog.close")}
                    onPress={onClose}
                  />
                )}
              </View>
            ) : (
              <BarMainButton button={mainButton} onPress={mainButton.onPress} />
            )}
          </View>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            automaticallyAdjustKeyboardInsets
          >
            {/* The headers around it belong to the sheet or page below. */}
            <SheetHeaderContext value={Platform.OS === "android" ? ownHeader : undefined}>
              <ScreenHeaderContext value={undefined}>
                <SheetDockContext value={setDocked}>{children}</SheetDockContext>
              </ScreenHeaderContext>
            </SheetHeaderContext>
          </ScrollView>
          <SafeAreaInsetsContext.Provider value={insets}>
            <DockArea>{docked}</DockArea>
          </SafeAreaInsetsContext.Provider>
          {footer === undefined ? null : <View style={styles.footer}>{footer}</View>}
        </KeyboardRoom>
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
