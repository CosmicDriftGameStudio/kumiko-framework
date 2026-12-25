import type { ReactNode } from "react";
import { StyleSheet, Text } from "react-native";
import type { HeadingProps, TextProps } from "../primitives.tsx";
import { fontFamilyStyle } from "./palette.ts";
import {
  androidSectionHeading,
  iosSectionHeading,
  sectionHeadingStyle,
} from "./section-heading.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const textStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const headingFont = fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily);
  return StyleSheet.create({
    body: { fontSize: 14, color: colors.foreground, ...font },
    small: { fontSize: 12, color: colors.mutedForeground, ...font },
    muted: { fontSize: 14, color: colors.mutedForeground, ...font },
    code: {
      fontFamily: "monospace",
      fontSize: 13,
      color: colors.foreground,
      backgroundColor: colors.secondary,
    },
    requiredMark: { fontSize: 14, color: colors.destructive, ...font },
    page: { fontSize: 22, fontWeight: "600", color: colors.foreground, ...headingFont },
    section: {
      ...iosSectionHeading(colors),
      ...headingFont,
    },
    sectionAndroid: androidSectionHeading(colors),
    caption: { fontSize: 14, fontWeight: "600", color: colors.mutedForeground, ...headingFont },
    group: { fontSize: 16, fontWeight: "600", color: colors.foreground, ...headingFont },
  });
});

const HEADING_LEVEL = { page: 1, section: 2, group: 2, caption: 2 } as const;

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
    error: styles.requiredMark,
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
      style={
        variant === "section"
          ? sectionHeadingStyle(styles.section, styles.sectionAndroid)
          : styles[variant]
      }
    >
      {children}
    </Text>
  );
}
