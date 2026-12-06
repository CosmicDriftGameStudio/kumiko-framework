import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const cancelStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    button: {
      minHeight: FIELD_MIN_HEIGHT,
      minWidth: FIELD_MIN_HEIGHT,
      justifyContent: "center",
    },
    label: {
      fontSize: FIELD_FONT_SIZE,
      color: colors.primary,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

export function SheetCancelButton({ onPress }: { readonly onPress: () => void }): ReactNode {
  const t = useTranslation();
  const styles = useThemedStyles(cancelStyles);
  return (
    <Pressable role="button" testID="sheet-cancel" onPress={onPress} style={styles.button}>
      <Text style={styles.label}>{t("kumiko.actions.cancel")}</Text>
    </Pressable>
  );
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
