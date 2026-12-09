import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fontFamilyStyle } from "./palette.ts";
import type { SelectionBarModel } from "./row-selection.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const toolbarStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-around",
      minHeight: 49,
      paddingHorizontal: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderStrong,
      backgroundColor: colors.card,
    },
    action: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12 },
    label: { fontSize: 17, color: colors.primary, ...fontFamilyStyle(colors.fontFamily) },
    labelDanger: { color: colors.destructive },
    dim: { opacity: 0.4 },
  }),
);

/** iPhone select mode: the actions for the chosen rows in a toolbar at the foot of the list, destructive ones red. */
export function SelectionToolbar({ bar }: { readonly bar: SelectionBarModel }): ReactNode {
  const styles = useThemedStyles(toolbarStyles);
  if (bar.toolbar.length === 0) return null;
  return (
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
  );
}
