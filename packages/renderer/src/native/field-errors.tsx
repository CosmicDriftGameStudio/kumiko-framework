import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const fieldErrorStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    errors: { gap: 2, paddingHorizontal: 16 },
    error: { fontSize: 13, color: colors.destructive, ...fontFamilyStyle(colors.fontFamily) },
  }),
);

export function FieldErrors({
  id,
  testId,
  texts,
  indent,
}: {
  readonly id: string;
  readonly testId: string | undefined;
  readonly texts: readonly string[];
  /** Left inset in points, for errors inside a card whose body already has its own padding. */
  readonly indent?: number;
}): ReactNode {
  const styles = useThemedStyles(fieldErrorStyles);
  return (
    <View
      nativeID={`${id}-error`}
      testID={testId !== undefined ? `${testId}-errors` : undefined}
      role="alert"
      style={[styles.errors, indent !== undefined && { paddingHorizontal: 0, paddingLeft: indent }]}
    >
      {texts.map((text) => (
        <Text key={text} style={styles.error}>
          {text}
        </Text>
      ))}
    </View>
  );
}
