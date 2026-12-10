import { type ReactNode, useContext, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { AndroidSheetHandle } from "./android-sheet-handle.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ActionSheetPresenterContext, actionSheetOptions } from "./row-action-sheet.ts";
import { triggerWithConfirm, useReportRowFailure } from "./row-actions.ts";
import { systemMenuActionsOf } from "./row-opener.tsx";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const menuStyles = createThemedStyles((colors) => {
  const radii = radiusScale(colors.radius);
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    // Material touch target.
    iconButtonAndroid: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
    dots: { fontSize: 12, color: colors.mutedForeground, ...font },
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.3)", justifyContent: "flex-end" },
    sheet: {
      backgroundColor: colors.card,
      padding: 8,
      borderTopLeftRadius: radii.xl,
      borderTopRightRadius: radii.xl,
    },
    menuTitle: {
      padding: 16,
      paddingBottom: 8,
      fontSize: 14,
      fontWeight: "600",
      color: colors.mutedForeground,
      ...font,
    },
    // Material 3 bottom sheet: 28 top corners, the bottom inset is added at render time.
    sheetAndroid: { borderTopLeftRadius: 28, borderTopRightRadius: 28 },
    menuItem: { padding: 16 },
    menuItemWithSymbol: { flexDirection: "row", alignItems: "center", gap: 16 },
    symbolSlot: { width: 24, alignItems: "center" },
    menuCancel: { padding: 16, marginTop: 8, borderTopWidth: 1, borderTopColor: colors.borderRow },
    menuItemText: { fontSize: 16, color: colors.foreground, ...font },
    danger: { color: colors.destructive },
  });
});

export function RowMenu({
  title,
  row,
  actions,
  testId,
}: {
  readonly title: string;
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
  readonly testId: string;
}): ReactNode {
  const styles = useThemedStyles(menuStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const reportFailure = useReportRowFailure();
  const presentSheet = useContext(ActionSheetPresenterContext);
  const { Menu } = useSystemControls();
  const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const android = Platform.OS === "android";
  const anySymbol = android && actions.some((action) => action.icon !== undefined);
  // iOS shows the system action sheet; the drawn menu stays for every other platform.
  const openMenu = (): void => {
    if (Platform.OS !== "ios") {
      setOpen(true);
      return;
    }
    presentSheet(actionSheetOptions(title, actions, row, t("kumiko.actions.cancel")), (index) => {
      // The cancel entry comes last and has no action.
      const action = actions[index];
      if (action !== undefined) triggerWithConfirm(action, row, t, reportFailure);
    });
  };
  const dots = (
    <Pressable
      role="button"
      accessibilityLabel={t("kumiko.list.row-actions.more")}
      testID={`${testId}-menu`}
      style={Platform.OS === "android" ? styles.iconButtonAndroid : styles.iconButton}
      onPress={Menu === undefined ? openMenu : undefined}
    >
      {Platform.OS === "android" ? (
        <ControlSymbol name="more-vertical" size={24} color={theme.foreground} />
      ) : (
        <Text style={styles.dots}>•••</Text>
      )}
    </Pressable>
  );
  if (Menu !== undefined) {
    return (
      <Menu
        actions={systemMenuActionsOf(actions, row)}
        onPick={(id) => {
          const action = actions.find((candidate) => candidate.id === id);
          if (action !== undefined) triggerWithConfirm(action, row, t, reportFailure);
        }}
      >
        {dots}
      </Menu>
    );
  }
  return (
    <>
      {dots}
      <Modal transparent visible={open} animationType="none" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <View
            role="menu"
            style={[
              styles.sheet,
              android && styles.sheetAndroid,
              android && { paddingBottom: 8 + bottomInset },
            ]}
          >
            <AndroidSheetHandle />
            <Text role="heading" style={styles.menuTitle}>
              {title}
            </Text>
            {actions.map((action) => (
              <Pressable
                key={action.id}
                role="menuitem"
                accessibilityLabel={action.label}
                accessibilityState={{ disabled: action.isDisabled?.(row) === true }}
                disabled={action.isDisabled?.(row) === true}
                testID={`${testId}-action-${action.id}`}
                style={[styles.menuItem, anySymbol && styles.menuItemWithSymbol]}
                onPress={() => {
                  setOpen(false);
                  triggerWithConfirm(action, row, t, reportFailure);
                }}
              >
                {anySymbol && (
                  <View style={styles.symbolSlot}>
                    {action.icon !== undefined && (
                      <ControlSymbol name={action.icon} size={24} color={theme.mutedForeground} />
                    )}
                  </View>
                )}
                <Text style={[styles.menuItemText, action.style === "danger" && styles.danger]}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
            {!android && (
              <Pressable
                role="menuitem"
                testID={`${testId}-cancel`}
                style={styles.menuCancel}
                onPress={() => setOpen(false)}
              >
                <Text style={styles.menuItemText}>{t("kumiko.actions.cancel")}</Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}
