import { type ReactNode, useState } from "react";
import * as ReactNative from "react-native";
import { Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableRowAction } from "../primitives.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import {
  type ActionSheetPresenter,
  actionAtSheetIndex,
  actionSheetOptions,
} from "./row-action-sheet.ts";
import { triggerWithConfirm, useReportRowFailure } from "./row-actions.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const menuStyles = createThemedStyles((colors) => {
  const radii = radiusScale(colors.radius);
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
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
    menuItem: { padding: 16 },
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
  presentSheet,
}: {
  readonly title: string;
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
  readonly testId: string;
  /** Replaces the system action sheet; tests only. */
  readonly presentSheet?: ActionSheetPresenter;
}): ReactNode {
  const styles = useThemedStyles(menuStyles);
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const reportFailure = useReportRowFailure();
  // iOS shows the system action sheet; the drawn menu stays for every other platform.
  const openMenu = (): void => {
    if (Platform.OS !== "ios") {
      setOpen(true);
      return;
    }
    const present =
      presentSheet ?? ((o, cb) => ReactNative.ActionSheetIOS.showActionSheetWithOptions(o, cb));
    present(actionSheetOptions(title, actions, row, t("kumiko.actions.cancel")), (index) => {
      const action = actionAtSheetIndex(actions, index);
      if (action !== undefined) triggerWithConfirm(action, row, t, reportFailure);
    });
  };
  return (
    <>
      <Pressable
        role="button"
        accessibilityLabel={t("kumiko.list.row-actions.more")}
        testID={`${testId}-menu`}
        style={styles.iconButton}
        onPress={openMenu}
      >
        <Text style={styles.dots}>•••</Text>
      </Pressable>
      <Modal transparent visible={open} animationType="none" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <View role="menu" style={styles.sheet}>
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
                style={styles.menuItem}
                onPress={() => {
                  setOpen(false);
                  triggerWithConfirm(action, row, t, reportFailure);
                }}
              >
                <Text style={[styles.menuItemText, action.style === "danger" && styles.danger]}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
            <Pressable
              role="menuitem"
              testID={`${testId}-cancel`}
              style={styles.menuCancel}
              onPress={() => setOpen(false)}
            >
              <Text style={styles.menuItemText}>{t("kumiko.actions.cancel")}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}
