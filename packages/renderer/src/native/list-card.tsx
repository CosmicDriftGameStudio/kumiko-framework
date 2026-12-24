import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { cardEdgeStyle, radiusScale } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

export type CardEdge = "top" | "bottom" | "both" | "middle";

const cardStyles = createThemedStyles((colors) => {
  const radius = radiusScale(colors.radius).xl + 6;
  const { borderWidth = 0, borderColor } = cardEdgeStyle(colors);
  return StyleSheet.create({
    slice: {
      marginHorizontal: 16,
      backgroundColor: colors.card,
      overflow: "hidden",
    },
    top: { borderTopLeftRadius: radius, borderTopRightRadius: radius },
    bottom: { borderBottomLeftRadius: radius, borderBottomRightRadius: radius },
    // Above the row: iOS draws a view's border behind its children, so a row's square corner would cover the arc.
    outline: {
      ...StyleSheet.absoluteFill,
      borderColor,
      borderLeftWidth: borderWidth,
      borderRightWidth: borderWidth,
    },
    outlineTop: { borderTopWidth: borderWidth },
    outlineBottom: { borderBottomWidth: borderWidth },
  });
});

export function edgeOf(startsCard: boolean, endsCard: boolean): CardEdge {
  if (startsCard && endsCard) return "both";
  if (startsCard) return "top";
  return endsCard ? "bottom" : "middle";
}

/** Where a row sits in the card its neighbours form; a toolbar above the first row already starts it. */
export function rowEdgeOf(index: number, count: number, hasToolbar: boolean): CardEdge {
  return edgeOf(index === 0 && !hasToolbar, index === count - 1);
}

/**
 * Android's inset list draws its card from slices (toolbar, rows, empty state) instead of one container,
 * so the large title above it can sit on the page background.
 */
export function CardSlice({
  edge,
  children,
}: {
  readonly edge: CardEdge;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(cardStyles);
  const startsCard = edge === "top" || edge === "both";
  const endsCard = edge === "bottom" || edge === "both";
  const shape = [startsCard && styles.top, endsCard && styles.bottom];
  return (
    <View style={[styles.slice, ...shape]}>
      {children}
      {styles.outline.borderColor === undefined ? null : (
        <View
          pointerEvents="none"
          style={[
            styles.outline,
            ...shape,
            startsCard && styles.outlineTop,
            endsCard && styles.outlineBottom,
          ]}
        />
      )}
    </View>
  );
}
