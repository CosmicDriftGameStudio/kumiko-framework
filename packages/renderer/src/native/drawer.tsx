import type { ReactNode } from "react";
import { StyleSheet, Text } from "react-native";
import { DrawerOmitsFormCancelProvider } from "../inside-drawer.ts";
import type { DrawerProps } from "../primitives-drawer-types.ts";
import { fontFamilyStyle } from "./palette.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { NativeSheet } from "./sheet.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const drawerStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    subtitle: {
      fontSize: 14,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

/** The side panel becomes a page sheet; width and the escape key have no phone counterpart. */
export function NativeDrawer({
  open,
  onOpenChange,
  onDiscard,
  title,
  subtitle,
  back,
  children,
  testId,
}: DrawerProps): ReactNode {
  const styles = useThemedStyles(drawerStyles);
  return (
    <NativeSheet
      visible={open}
      title={title ?? ""}
      onClose={() => onOpenChange(false)}
      onDiscard={onDiscard}
      testID={testId}
      dismiss={back === true ? "back" : "close"}
    >
      <ScreenTitleContext value={title}>
        {subtitle === undefined ? null : <Text style={styles.subtitle}>{subtitle}</Text>}
        <DrawerOmitsFormCancelProvider value={true}>{children}</DrawerOmitsFormCancelProvider>
      </ScreenTitleContext>
    </NativeSheet>
  );
}
