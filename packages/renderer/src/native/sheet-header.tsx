import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { fontFamilyStyle } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const capsuleStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    capsule: {
      minHeight: FIELD_MIN_HEIGHT,
      minWidth: FIELD_MIN_HEIGHT,
      paddingHorizontal: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    // iOS 26 already draws a glass capsule around each header item.
    label: { fontSize: 17, color: colors.foreground, ...font },
    back: { fontSize: 30, lineHeight: 34, color: colors.foreground, ...font },
  });
});

type CapsuleProps = {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
  readonly glyph?: boolean;
};

function HeaderCapsule({
  label,
  onPress,
  testID,
  accessibilityLabel,
  glyph,
}: CapsuleProps): ReactNode {
  const styles = useThemedStyles(capsuleStyles);
  return (
    <Pressable
      role="button"
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={styles.capsule}
    >
      <Text numberOfLines={1} style={glyph === true ? styles.back : styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

/** The round arrow of a sheet that was opened from another one. */
export function SheetBackButton({ onPress }: { readonly onPress: () => void }): ReactNode {
  const t = useTranslation();
  return (
    <HeaderCapsule
      glyph
      label="‹"
      accessibilityLabel={t("kumiko.actions.back")}
      onPress={onPress}
    />
  );
}

/** The cross on the left of a drawn sheet whose right side holds the form's main action. */
export function SheetCrossButton({ onPress }: { readonly onPress: () => void }): ReactNode {
  const t = useTranslation();
  const theme = useNativeTheme();
  const styles = useThemedStyles(capsuleStyles);
  return (
    <Pressable
      role="button"
      accessibilityLabel={t("kumiko.dialog.close")}
      onPress={onPress}
      style={styles.capsule}
    >
      <ControlSymbol name="x" size={24} color={theme.foreground} />
    </Pressable>
  );
}

/** A text capsule on the right of a sheet header. */
export function SheetCloseButton({
  label,
  onPress,
}: {
  readonly label: string;
  readonly onPress: () => void;
}): ReactNode {
  return <HeaderCapsule label={label} onPress={onPress} />;
}

function closeItemOf(cancelLabel: string, onPress: () => void): NativeStackHeaderItem {
  return {
    type: "button",
    label: cancelLabel,
    accessibilityLabel: cancelLabel,
    icon: { type: "sfSymbol", name: "xmark" },
    onPress,
  };
}

/** A modal page fills an upright iPad edge to edge; the system's own tasks rise there as a narrow sheet in the middle. */
export function risingSheetPresentation(): "formSheet" | "modal" {
  return Platform.OS === "ios" && Platform.isPad ? "formSheet" : "modal";
}

/** The header of a sheet: the system's own cancel on the left, nothing on a sheet that was opened from another one. */
export function stackEntryOptions(args: {
  readonly title: string;
  readonly asSheet: boolean;
  readonly cancelLabel: string;
  readonly onCancel: () => void;
}): NativeStackNavigationOptions {
  return {
    title: args.title,
    // Back is an arrow only, so the title stays centred whatever the previous title is.
    headerBackButtonDisplayMode: "minimal",
    ...(args.asSheet && {
      presentation: risingSheetPresentation(),
      // ponytail: swipe-to-dismiss off until the form can ask about unsaved input
      gestureEnabled: false,
      // A sheet has no back arrow and no swipe, so without its own cancel there is no way out.
      unstable_headerLeftItems: () => [closeItemOf(args.cancelLabel, args.onCancel)],
    }),
  };
}

/** The system's own left button: an arrow for a sheet opened from another one, a cross otherwise. */
export function sheetLeftItemOptions(args: {
  readonly dismiss: "close" | "back";
  readonly cancelLabel: string;
  readonly backLabel: string;
  readonly onClose: () => void;
  /**
   * Edits are open: the cross opens a menu from the button itself, with one destructive entry, instead of a
   * sheet at the screen's bottom. Dismissing the menu keeps editing.
   */
  readonly discard?: { readonly label: string; readonly run: () => void };
}): NativeStackNavigationOptions {
  if (args.dismiss === "close" && args.discard !== undefined) {
    const { label, run } = args.discard;
    const menuItem: NativeStackHeaderItem = {
      type: "menu",
      label: args.cancelLabel,
      accessibilityLabel: args.cancelLabel,
      icon: { type: "sfSymbol", name: "xmark" },
      menu: { items: [{ type: "action", label, destructive: true, onPress: run }] },
    };
    return { unstable_headerLeftItems: () => [menuItem] };
  }
  const item =
    args.dismiss === "back"
      ? {
          type: "button" as const,
          label: args.backLabel,
          accessibilityLabel: args.backLabel,
          icon: { type: "sfSymbol" as const, name: "chevron.left" as const },
          onPress: args.onClose,
        }
      : closeItemOf(args.cancelLabel, args.onClose);
  return { unstable_headerLeftItems: () => [item] };
}
