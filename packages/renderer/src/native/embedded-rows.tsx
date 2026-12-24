import { type ReactNode, useContext } from "react";
import { StyleSheet, View } from "react-native";
import { useArrange } from "../app/arrange-context.tsx";
import { useTranslation } from "../i18n.tsx";
import type { DataTableProps } from "../primitives.tsx";
import { ArrangeOrder } from "./arrange-board.tsx";
import { ArrangeItem } from "./arrange-rows.tsx";
import { RelatedCardContext } from "./embedded-rows-context.ts";
import { asText, isRenderedNode } from "./layout-helpers.tsx";
import { ListRow } from "./list-row.tsx";
import { ListSectionHeader, ListSectionMore, sectionsOf } from "./list-sections.tsx";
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
    emptyBox: { padding: 16, gap: 4 },
    empty: { fontSize: 15, color: colors.mutedForeground, ...font },
  });
});

/** The rows of a list inside a plain ScrollView: one card, no virtualization. Server groups get a card each, letters are not drawn. */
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
  const inCard = useContext(RelatedCardContext);
  const cardStyle = inCard ? undefined : styles.card;
  const rootStyle = inCard ? undefined : styles.root;
  const arranged = useArrange() !== undefined;
  const empty = (
    <View style={styles.emptyBox}>
      {asText(
        props.emptyState === undefined ? t("kumiko.list.no-entries") : props.emptyState,
        styles.empty,
      )}
    </View>
  );
  const { serverGroups, bodyOverride } = props;
  const drawRows = (shown: DataTableProps["rows"]): ReactNode =>
    shown.map((row, index) => (
      <ArrangeItem key={row.id} rowId={row.id}>
        <ListRow props={props} row={row} first={index === 0} last={index === shown.length - 1} />
      </ArrangeItem>
    ));
  if (bodyOverride !== undefined) {
    return (
      <View testID={props.testId} style={rootStyle}>
        {isRenderedNode(toolbar) && <View style={cardStyle}>{toolbar}</View>}
        {bodyOverride}
      </View>
    );
  }
  if (serverGroups !== undefined && serverGroups.groups.length > 0) {
    const column = props.columns.find((candidate) => candidate.field === serverGroups.field);
    return (
      <RowHidingContext value={hiding}>
        <View testID={props.testId} style={rootStyle}>
          {isRenderedNode(toolbar) && <View style={cardStyle}>{toolbar}</View>}
          {sectionsOf(props.rows, serverGroups, rows).map(({ group, data }) => (
            <View key={group.key}>
              <ListSectionHeader group={group} owner={serverGroups} column={column} />
              {data.length > 0 && <View style={cardStyle}>{drawRows(data)}</View>}
              <ListSectionMore group={group} owner={serverGroups} />
            </View>
          ))}
          {footer}
        </View>
      </RowHidingContext>
    );
  }
  return (
    <RowHidingContext value={hiding}>
      <View testID={props.testId} style={rootStyle}>
        <View style={cardStyle}>
          {toolbar}
          {arranged && <ArrangeOrder columns={props.columns} rows={rows} />}
          {rows.length === 0 ? empty : drawRows(rows)}
        </View>
        {footer}
      </View>
    </RowHidingContext>
  );
}
