import { isValidElement, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ButtonProps } from "../primitives.tsx";
import { flattenChildren } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

export type FormActionRow = {
  readonly key: string;
  readonly label: string;
  readonly destructive: boolean;
  readonly disabled: boolean;
  readonly testId: string | undefined;
  readonly onPress: () => void;
};

/** The rows of a set of plain text buttons; undefined as soon as one node is anything else, so it stays in the footer. */
export function formActionRowsOf(actions: ReactNode): readonly FormActionRow[] | undefined {
  const rows: FormActionRow[] = [];
  for (const [index, node] of flattenChildren(actions).entries()) {
    if (!isValidElement<ButtonProps>(node)) return undefined;
    const { children, variant, disabled, loading, onClick, testId } = node.props;
    if (typeof children !== "string") return undefined;
    rows.push({
      key: testId ?? String(index),
      label: children,
      destructive: variant === "danger" || variant === "danger-ghost",
      disabled: disabled === true || loading === true,
      testId,
      onPress: () => void onClick?.(),
    });
  }
  return rows;
}

const rowStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    card: {
      marginTop: 16,
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      borderWidth: 1,
      borderColor: colors.borderRow,
      overflow: "hidden",
    },
    row: { minHeight: 44, alignItems: "center", justifyContent: "center", paddingVertical: 12 },
    separated: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderRow },
    label: { fontSize: 17, color: colors.primary, ...font },
    destructiveLabel: { color: colors.destructive },
    dim: { opacity: 0.5 },
  });
});

/** Side actions as a grouped card at the end of the form, like "Delete Contact" in the system apps. */
export function FormActionRows({ rows }: { readonly rows: readonly FormActionRow[] }): ReactNode {
  const styles = useThemedStyles(rowStyles);
  if (rows.length === 0) return null;
  return (
    <View testID="form-action-rows" style={styles.card}>
      {rows.map((row, index) => (
        <Pressable
          key={row.key}
          role="button"
          testID={row.testId}
          disabled={row.disabled}
          onPress={row.onPress}
          style={[styles.row, index > 0 && styles.separated, row.disabled && styles.dim]}
        >
          <Text style={[styles.label, row.destructive && styles.destructiveLabel]}>
            {row.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
