import { Children, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { FillContainerProps, StickyActionBarProps } from "../primitives.tsx";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const containerStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    grow: { flex: 1 },
    content: { flexShrink: 1 },
    text: { color: colors.foreground },
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 12,
      backgroundColor: colors.card,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderStrong,
    },
    forward: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
    back: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
    },
  }),
);

/** Claims the remaining height with `grow`; the web-only extras (class names, focus restore, data attributes) have no phone meaning. */
export function NativeFillContainer({
  children,
  testId,
  grow,
  className,
}: FillContainerProps): ReactNode {
  const styles = useThemedStyles(containerStyles);
  // Of the web classes only the spacing between stacked children carries over.
  const step = /(?:^| )gap-(\d+)(?: |$)/.exec(className ?? "")?.[1];
  return (
    <View
      testID={testId}
      style={[
        grow === true ? styles.grow : styles.content,
        step !== undefined && { gap: Number(step) * 4 },
      ]}
    >
      {Children.map(children, (child) =>
        isBareText(child) ? <Text style={styles.text}>{child}</Text> : child,
      )}
    </View>
  );
}

// The app layer hands record titles in as plain strings; React Native only renders text inside <Text>.
function isBareText(child: ReactNode): child is string | number {
  return typeof child === "string" || typeof child === "number";
}

function BackGlyph(): ReactNode {
  const theme = useNativeTheme();
  return <ControlSymbol name="chevron-left" size={20} color={theme.foreground} />;
}

/** Pinned action row at the bottom edge, padded above the home indicator. */
export function NativeStickyActionBar({ children, back, testId }: StickyActionBarProps): ReactNode {
  const styles = useThemedStyles(containerStyles);
  const insets = useSafeAreaInsets();
  return (
    <View testID={testId} style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      {back === undefined ? null : (
        <Pressable
          role="button"
          accessibilityLabel={back.label}
          onPress={back.onBack}
          style={styles.back}
        >
          <BackGlyph />
        </Pressable>
      )}
      <View style={styles.forward}>{children}</View>
    </View>
  );
}
