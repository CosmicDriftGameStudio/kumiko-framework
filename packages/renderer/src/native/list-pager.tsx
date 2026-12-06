import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { pagerRange } from "../headless/pager-range.ts";
import type { DataTableProps } from "../primitives.tsx";
import type { Translate } from "./data-table-text.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const pagerStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      padding: 12,
    },
    status: { fontSize: 13, color: colors.mutedForeground, ...font },
    buttons: { flexDirection: "row", gap: 4 },
    button: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    glyph: { fontSize: 24, color: colors.primary, ...font },
    dim: { opacity: 0.4 },
  });
});

type Pager = NonNullable<DataTableProps["pager"]>;

/** True when the entries do not fit on one page. */
export function needsPager(pager: Pager): boolean {
  return pagerRange(pager).totalPages > 1;
}

// ponytail: load more while scrolling once the list offers it
export function PagerFooter({
  pager,
  t,
  locale,
}: {
  readonly pager: Pager;
  readonly t: Translate;
  readonly locale: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(pagerStyles);
  const { page, limit, total, onPageChange } = pager;
  const { totalPages, safePage, from, to } = pagerRange({ page, limit, total });
  const button = (
    label: string,
    glyph: string,
    disabled: boolean,
    target: number,
    testID: string,
  ): ReactNode => (
    <Pressable
      role="button"
      accessibilityLabel={label}
      testID={testID}
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={[styles.button, disabled && styles.dim]}
      onPress={() => onPageChange(target)}
    >
      <Text style={styles.glyph}>{glyph}</Text>
    </Pressable>
  );
  // No page-size select
  return (
    <View style={styles.footer}>
      <Text style={styles.status}>
        {total === 0
          ? t("kumiko.pager.statusEmpty")
          : t("kumiko.pager.status", {
              from: from.toLocaleString(locale),
              to: to.toLocaleString(locale),
              total: total.toLocaleString(locale),
            })}
      </Text>
      <View style={styles.buttons}>
        {button(t("kumiko.pager.previousPage"), "‹", safePage <= 1, safePage - 1, "pager-prev")}
        {button(
          t("kumiko.pager.nextPage"),
          "›",
          safePage >= totalPages,
          safePage + 1,
          "pager-next",
        )}
      </View>
    </View>
  );
}
