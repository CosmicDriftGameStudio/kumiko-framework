import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { fontFamilyStyle } from "./palette.ts";
import { isSameName } from "./redundant-titles.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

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
      <Text style={glyph === true ? styles.back : styles.label}>{label}</Text>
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
      presentation: "modal" as const,
      // ponytail: swipe-to-dismiss off until the form can ask about unsaved input
      gestureEnabled: false,
      // A sheet has no back arrow and no swipe, so without its own cancel there is no way out.
      unstable_headerLeftItems: () => [
        { type: "button" as const, label: args.cancelLabel, onPress: args.onCancel },
      ],
    }),
  };
}

// ponytail: the system header ellipsizes a title that has to share the bar; ~32 characters is what fits
// beside two capsules on a phone. Measure the real widths once the bar can be asked.
const SHEET_BAR_MAX_CHARS = 32;

/** The title shown in a sheet's bar: dropped when it repeats the main action or would not fit beside both capsules. */
export function sheetTitleOf(
  title: string,
  cancelLabel: string,
  mainLabel: string | undefined,
): string {
  if (mainLabel === undefined) return title;
  if (isSameName(title, mainLabel)) return "";
  return cancelLabel.length + title.length + mainLabel.length > SHEET_BAR_MAX_CHARS ? "" : title;
}

/** The system's own left button: an arrow for a sheet opened from another one, "Cancel" otherwise. */
export function sheetLeftItemOptions(args: {
  readonly dismiss: "close" | "back";
  readonly cancelLabel: string;
  readonly backLabel: string;
  readonly onClose: () => void;
}): NativeStackNavigationOptions {
  const item =
    args.dismiss === "back"
      ? {
          type: "button" as const,
          label: args.backLabel,
          accessibilityLabel: args.backLabel,
          icon: { type: "sfSymbol" as const, name: "chevron.left" as const },
          onPress: args.onClose,
        }
      : { type: "button" as const, label: args.cancelLabel, onPress: args.onClose };
  return { unstable_headerLeftItems: () => [item] };
}
