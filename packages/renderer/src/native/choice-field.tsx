import { type ReactNode, useContext } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { FIELD_FONT_SIZE, fieldBoxStyles } from "./field-box-styles.ts";
import { FieldLabelContext } from "./field-context.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const MIN_FONT_SIZE = FIELD_FONT_SIZE;

const choiceFieldStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
    },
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
  const box = useThemedStyles(fieldBoxStyles);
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
        box.box,
        styles.row,
        hasError === true ? box.boxError : undefined,
        blocked ? box.boxDim : undefined,
      ]}
    >
      <Text style={[styles.text, showsPlaceholder ? styles.placeholder : undefined]}>{text}</Text>
      {blocked ? null : <Text style={styles.chevron}>›</Text>}
    </Pressable>
  );
}
