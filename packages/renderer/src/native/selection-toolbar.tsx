import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fontFamilyStyle } from "./palette.ts";
import type { SelectionBarModel } from "./row-selection.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const BAR_HEIGHT = 48;
const SIDE_MARGIN = 28;
const MAX_WIDTH = 480;
const MIN_BOTTOM = 16;

/** What a list keeps free below its last row so the floating toolbar never covers it. */
export const SELECTION_TOOLBAR_SPACE = BAR_HEIGHT + 2 * MIN_BOTTOM;

const toolbarStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    float: {
      position: "absolute",
      left: SIDE_MARGIN,
      right: SIDE_MARGIN,
      alignItems: "center",
    },
    bar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-around",
      width: "100%",
      maxWidth: MAX_WIDTH,
      minHeight: BAR_HEIGHT,
      paddingHorizontal: 8,
      borderRadius: BAR_HEIGHT / 2,
      backgroundColor: colors.card,
      boxShadow: "0px 8px 32px rgba(0, 0, 0, 0.16)",
    },
    action: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12 },
    label: { fontSize: 17, color: colors.primary, ...fontFamilyStyle(colors.fontFamily) },
    labelDanger: { color: colors.destructive },
    dim: { opacity: 0.4 },
  }),
);

/** iOS select mode: the actions for the chosen rows in a toolbar floating over the foot of the list, destructive ones red. */
export function SelectionToolbar({ bar }: { readonly bar: SelectionBarModel }): ReactNode {
  const styles = useThemedStyles(toolbarStyles);
  const insets = useSafeAreaInsets();
  if (bar.toolbar.length === 0) return null;
  // The bar sits 6 points into the zone of the home indicator, like the system toolbars.
  const bottom = Math.max(insets.bottom - 6, MIN_BOTTOM);
  return (
    <View pointerEvents="box-none" style={[styles.float, { bottom }]}>
      <View testID="selection-toolbar" style={styles.bar}>
        {bar.toolbar.map((action) => (
          <Pressable
            key={action.id}
            role="button"
            testID={`selection-action-${action.id}`}
            accessibilityLabel={action.label}
            accessibilityState={{ disabled: action.disabled }}
            disabled={action.disabled}
            onPress={action.onPress}
            style={[styles.action, action.disabled ? styles.dim : undefined]}
          >
            <Text style={[styles.label, action.destructive ? styles.labelDanger : undefined]}>
              {action.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
