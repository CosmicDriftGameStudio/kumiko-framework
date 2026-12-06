import { type ReactNode, useContext } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { FieldLabelContext } from "./field-context.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const MIN_TAP_SIZE = 44;
const MIN_FONT_SIZE = 16;

const choiceFieldStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: MIN_TAP_SIZE,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radiusScale(colors.radius).md,
      backgroundColor: colors.card,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
    },
    rowError: { borderColor: colors.destructive },
    rowDim: { opacity: 0.5 },
    text: { flex: 1, fontSize: MIN_FONT_SIZE, color: colors.foreground, ...font },
    placeholder: { color: colors.mutedForeground },
    chevron: { fontSize: MIN_FONT_SIZE, color: colors.mutedForeground, ...font },
  });
});

export type ChoiceFieldProps = {
  readonly id: string;
  readonly testId?: string | undefined;
  readonly text: string;
  readonly showsPlaceholder: boolean;
  readonly disabled?: boolean | undefined;
  readonly hasError?: boolean | undefined;
  readonly open: boolean;
  readonly onPress: () => void;
};

/** The tappable row that looks like a text input and opens the option sheet. */
export function ChoiceField({
  id,
  testId,
  text,
  showsPlaceholder,
  disabled,
  hasError,
  open,
  onPress,
}: ChoiceFieldProps): ReactNode {
  const styles = useThemedStyles(choiceFieldStyles);
  const fieldLabel = useContext(FieldLabelContext);
  const blocked = disabled === true;
  return (
    <Pressable
      role="combobox"
      nativeID={id}
      testID={testId}
      accessibilityLabel={fieldLabel}
      accessibilityValue={{ text }}
      accessibilityState={{ disabled: blocked, expanded: open }}
      disabled={blocked}
      onPress={onPress}
      style={[
        styles.row,
        hasError === true ? styles.rowError : undefined,
        blocked ? styles.rowDim : undefined,
      ]}
    >
      <Text style={[styles.text, showsPlaceholder ? styles.placeholder : undefined]}>{text}</Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}
