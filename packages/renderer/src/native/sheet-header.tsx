import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { type ReactNode, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { fontFamilyStyle } from "./palette.ts";
import { HeaderButtonContext, type SheetHeaderStore } from "./sheet-header-context.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const capsuleStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    capsule: {
      minHeight: FIELD_MIN_HEIGHT,
      minWidth: FIELD_MIN_HEIGHT,
      paddingHorizontal: 16,
      borderRadius: FIELD_MIN_HEIGHT / 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
    },
    label: { fontSize: FIELD_FONT_SIZE, color: colors.foreground, ...font },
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

export function SheetCancelButton({ onPress }: { readonly onPress: () => void }): ReactNode {
  const t = useTranslation();
  return (
    <HeaderCapsule testID="sheet-cancel" label={t("kumiko.actions.cancel")} onPress={onPress} />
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

export function SheetHeaderRight({ store }: { readonly store: SheetHeaderStore }): ReactNode {
  const node = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return <HeaderButtonContext value>{node}</HeaderButtonContext>;
}

// A sheet has no back arrow and no swipe, so without its own cancel there is no way out.
export function stackEntryOptions(args: {
  readonly title: string;
  readonly asSheet: boolean;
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
      headerLeft: () => <SheetCancelButton onPress={args.onCancel} />,
    }),
  };
}
