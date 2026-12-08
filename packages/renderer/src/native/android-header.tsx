import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { HeaderButtonSpec, HeaderSpec } from "./header-bridge.ts";
import { fontFamilyStyle } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const MAIN_KEY = "main";
const EDIT_KEY = "edit";
const ICON_SIZE = 24;
const TARGET_SIZE = 48;

const barStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    filled: {
      minHeight: 40,
      paddingHorizontal: 20,
      borderRadius: 20,
      marginRight: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primary,
    },
    filledLabel: {
      fontSize: 14,
      fontWeight: "500",
      color: colors.primaryForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    icon: {
      width: TARGET_SIZE,
      height: TARGET_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
    dim: { opacity: 0.4 },
  }),
);

/** The form's main action as a filled text button at the right of the bar. */
function SaveButton({
  button,
  onPress,
}: {
  readonly button: HeaderButtonSpec;
  readonly onPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  return (
    <Pressable
      role="button"
      testID="bar-main"
      accessibilityLabel={button.label}
      accessibilityState={{ disabled: button.disabled === true }}
      disabled={button.disabled === true}
      onPress={onPress}
      style={[styles.filled, button.disabled === true && styles.dim]}
    >
      <Text style={styles.filledLabel}>{button.label}</Text>
    </Pressable>
  );
}

/** The record's edit action as a pencil at the right of the bar. */
function EditButton({
  button,
  onPress,
}: {
  readonly button: HeaderButtonSpec;
  readonly onPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      role="button"
      testID="bar-edit"
      accessibilityLabel={button.label}
      accessibilityState={{ disabled: button.disabled === true }}
      disabled={button.disabled === true}
      onPress={onPress}
      style={[styles.icon, button.disabled === true && styles.dim]}
    >
      <ControlSymbol name="pencil" size={ICON_SIZE} color={theme.foreground} />
    </Pressable>
  );
}

/** The cross at the left of a form's bar; leaving goes through the form's discard question. */
function CloseButton({ onPress }: { readonly onPress: () => void }): ReactNode {
  const styles = useThemedStyles(barStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  return (
    <Pressable
      role="button"
      testID="bar-close"
      accessibilityLabel={t("kumiko.actions.cancel")}
      onPress={onPress}
      style={styles.icon}
    >
      <ControlSymbol name="x" size={ICON_SIZE} color={theme.foreground} />
    </Pressable>
  );
}

/**
 * Android draws two bar items itself: a form's main action (cross at the left, filled text button at the
 * right) and a record's edit pencil. Every other button keeps the system items.
 */
export function androidBarOptionsOf(
  spec: HeaderSpec,
  latest: {
    readonly pressLatest: (key: string) => void;
    readonly closeLatest: () => void;
  },
): NativeStackNavigationOptions {
  const buttons = spec.buttons ?? [];
  const main = buttons.find((button) => button.key === MAIN_KEY);
  const edit = buttons.find((button) => button.key === EDIT_KEY);
  return {
    headerLeft: main === undefined ? undefined : () => <CloseButton onPress={latest.closeLatest} />,
    headerRight:
      main !== undefined
        ? () => <SaveButton button={main} onPress={() => latest.pressLatest(MAIN_KEY)} />
        : edit !== undefined
          ? () => <EditButton button={edit} onPress={() => latest.pressLatest(EDIT_KEY)} />
          : undefined,
  };
}
