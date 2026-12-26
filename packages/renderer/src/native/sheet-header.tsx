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
  });
});

type CapsuleProps = {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
};

function HeaderCapsule({ label, onPress, testID, accessibilityLabel }: CapsuleProps): ReactNode {
  const styles = useThemedStyles(capsuleStyles);
  return (
    <Pressable
      role="button"
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={styles.capsule}
    >
      <Text numberOfLines={1} style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

/** The arrow on the left of a drawn sheet; leaving goes through the owner's discard question. */
export function SheetBackButton({ onPress }: { readonly onPress: () => void }): ReactNode {
  const t = useTranslation();
  const theme = useNativeTheme();
  const styles = useThemedStyles(capsuleStyles);
  return (
    <Pressable
      role="button"
      accessibilityLabel={t("kumiko.actions.back")}
      onPress={onPress}
      style={styles.capsule}
    >
      <ControlSymbol name="arrow-left" size={24} color={theme.foreground} />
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

function leaveItemOf(label: string, onPress: () => void): NativeStackHeaderItem {
  return {
    type: "button",
    label,
    accessibilityLabel: label,
    icon: { type: "sfSymbol", name: "chevron.left" },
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
      // A sheet has no system arrow and no swipe, so without its own there is no way out.
      unstable_headerLeftItems: () => [leaveItemOf(args.cancelLabel, args.onCancel)],
    }),
  };
}

/** The system's own left button: always the arrow, spoken as "back" or "cancel" by where it leads. */
export function sheetLeftItemOptions(args: {
  readonly dismiss: "close" | "back";
  readonly cancelLabel: string;
  readonly backLabel: string;
  readonly onClose: () => void;
  /**
   * Edits are open: the arrow opens a menu from the button itself, with one destructive entry, instead of a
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
      icon: { type: "sfSymbol", name: "chevron.left" },
      menu: { items: [{ type: "action", label, destructive: true, onPress: run }] },
    };
    return { unstable_headerLeftItems: () => [menuItem] };
  }
  const label = args.dismiss === "back" ? args.backLabel : args.cancelLabel;
  const item = leaveItemOf(label, args.onClose);
  return { unstable_headerLeftItems: () => [item] };
}
