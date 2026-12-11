import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { DataTableProps } from "../primitives.tsx";
import { asText } from "./layout-helpers.tsx";
import { ListGaps } from "./list-controls.tsx";
import { ListRow } from "./list-row.tsx";
import { cardEdgeStyle, fontFamilyStyle, radiusScale } from "./palette.ts";
import { RowHidingContext, useRowHiding } from "./row-hiding.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const embeddedStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    // The floating label of an outlined field below reaches over its top edge.
    root: { gap: 8, marginBottom: 8 },
    card: {
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      ...cardEdgeStyle(colors),
      overflow: "hidden",
    },
    empty: { padding: 16, fontSize: 15, color: colors.mutedForeground, ...font },
  });
});

/** The rows of a list inside a plain ScrollView: one card, no virtualization; sections and letters are not drawn. */
export function EmbeddedRows({
  props,
  toolbar,
  footer,
}: {
  readonly props: DataTableProps;
  readonly toolbar: ReactNode;
  readonly footer: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(embeddedStyles);
  const t = useTranslation();
  const { hiding, visibleRows: rows } = useRowHiding(props.rows);
  const empty = asText(
    props.emptyState === undefined ? t("kumiko.list.no-entries") : props.emptyState,
    styles.empty,
  );
  return (
    <RowHidingContext value={hiding}>
      <View testID={props.testId} style={styles.root}>
        <View style={styles.card}>
          {toolbar}
          {rows.length === 0
            ? empty
            : rows.map((row, index) => (
                <ListRow
                  key={row.id}
                  props={props}
                  row={row}
                  first={index === 0}
                  last={index === rows.length - 1}
                />
              ))}
        </View>
        {footer}
        <ListGaps props={props} />
      </View>
    </RowHidingContext>
  );
}
