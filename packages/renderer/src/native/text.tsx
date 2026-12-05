import type { ReactNode } from "react";
import { StyleSheet, Text } from "react-native";
import type { HeadingProps, TextProps } from "../primitives.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const textStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    body: { fontSize: 14, color: colors.foreground },
    small: { fontSize: 12, color: colors.mutedForeground },
    muted: { fontSize: 14, color: colors.mutedForeground },
    code: {
      fontFamily: "monospace",
      fontSize: 13,
      color: colors.foreground,
      backgroundColor: colors.secondary,
    },
    requiredMark: { fontSize: 14, color: colors.destructive },
    page: { fontSize: 22, fontWeight: "600", color: colors.foreground },
    section: {
      fontSize: 12,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: colors.mutedForeground,
    },
    group: { fontSize: 16, fontWeight: "600", color: colors.foreground },
  }),
);

const HEADING_LEVEL = { page: 1, section: 2, group: 2 } as const;

export function NativeText({
  variant = "body",
  decorative,
  concealed,
  narrow,
  announce,
  children,
  testId,
}: TextProps): ReactNode {
  const styles = useThemedStyles(textStyles);
  const variantStyle = {
    body: styles.body,
    small: styles.small,
    muted: styles.muted,
    code: styles.code,
    "required-mark": styles.requiredMark,
  } satisfies Record<NonNullable<TextProps["variant"]>, object>;
  return (
    <Text
      testID={testId}
      style={concealed === true ? styles.muted : variantStyle[variant]}
      aria-hidden={decorative === true ? true : undefined}
      aria-live={announce === true ? "polite" : undefined}
    >
      {/* A native app is always the phone layout, so the narrow wording always applies. */}
      {narrow ?? children}
    </Text>
  );
}

export function NativeHeading({ variant = "page", children, testId }: HeadingProps): ReactNode {
  const styles = useThemedStyles(textStyles);
  return (
    <Text
      role="heading"
      aria-level={HEADING_LEVEL[variant]}
      testID={testId}
      style={styles[variant]}
    >
      {children}
    </Text>
  );
}
