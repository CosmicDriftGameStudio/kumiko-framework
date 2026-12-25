import { createContext, type ReactNode, useContext } from "react";
import { StyleSheet, Text, View, type ViewProps } from "react-native";
import { useArrange, useArrangeParentId } from "../app/arrange-context.tsx";
import { useTranslation } from "../i18n.tsx";
import {
  type ArrangeDrag,
  useArrangeBoard,
  useArrangeDrag,
  useHasRowsToSort,
} from "./arrange-board.tsx";
import { InlineRowsContext } from "./embedded-rows-context.ts";
import { CardSlice, rowEdgeOf } from "./list-card.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { useSystemControls } from "./system-controls.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

/** Handles and the hint show only while the user is sorting; the list's menu starts that. */
export const ArrangeModeContext = createContext(false);

const CARD_GAP = 13;
const CARD_INSET = 16;
const HANDLE_SIZE = 44;
const GRIP_WIDTH = 18;
/** What the tile's own left margin would leave too wide between the grip and the tile. */
const HANDLE_OVERLAP = 12;
const INNER_ROW_INDENT = 14;
/** Where the text of an inner row starts; its separator starts there too. */
export const INNER_RULE_INSET = 58;

const arrangeStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const radii = radiusScale(colors.radius);
  return StyleSheet.create({
    handle: {
      width: HANDLE_SIZE,
      height: HANDLE_SIZE,
      paddingLeft: CARD_INSET,
      marginRight: -HANDLE_OVERLAP,
      // Lies over the start of the opener, so the whole target drags.
      zIndex: 1,
      justifyContent: "center",
    },
    handleInner: { marginLeft: INNER_ROW_INDENT },
    grip: { width: GRIP_WIDTH, gap: 4 },
    gripLine: { height: 2, borderRadius: 1, backgroundColor: colors.mutedForeground },
    gripLifted: {
      width: 36,
      height: 36,
      marginLeft: 8,
      marginRight: -8,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.secondary,
    },
    away: { height: 0, overflow: "hidden", opacity: 0 },
    gap: { backgroundColor: colors.card, paddingHorizontal: 8, paddingVertical: 4 },
    gapInner: { paddingLeft: INNER_ROW_INDENT + 8 },
    gapLanded: { flexDirection: "row", alignItems: "center", padding: 0 },
    gapFill: { flex: 1, borderRadius: radii.lg, backgroundColor: colors.primaryContainer },
    gapOfCard: {
      marginHorizontal: CARD_INSET,
      borderRadius: radii.xl + 6,
      backgroundColor: "transparent",
    },
    gapAlone: { marginBottom: CARD_GAP },
    alone: { marginBottom: CARD_GAP },
    target: {
      position: "absolute",
      top: 0,
      bottom: 0,
      left: CARD_INSET,
      right: CARD_INSET,
      borderWidth: 3,
      borderColor: colors.primary,
      borderRadius: radii.xl + 6,
    },
    float: {
      flexDirection: "row",
      alignItems: "center",
      marginHorizontal: CARD_INSET,
      borderRadius: radii.xl + 6,
      backgroundColor: colors.card,
      shadowColor: "#000000",
      shadowOpacity: 0.2,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    floatInner: { marginLeft: CARD_INSET + INNER_ROW_INDENT },
    destination: {
      flexShrink: 0,
      maxWidth: "50%",
      paddingRight: CARD_INSET,
      fontSize: 15,
      fontWeight: "600",
      color: colors.primary,
      ...font,
    },
    hint: {
      marginHorizontal: CARD_INSET + 4,
      marginVertical: 12,
      fontSize: 15,
      color: colors.mutedForeground,
      ...font,
    },
    noHint: { height: 12 },
  });
});

function Grip(): ReactNode {
  const styles = useThemedStyles(arrangeStyles);
  return (
    <View style={styles.grip}>
      <View style={styles.gripLine} />
      <View style={styles.gripLine} />
      <View style={styles.gripLine} />
    </View>
  );
}

/** What a handle offers to people who cannot drag. */
export function stepAccessibilityProps(
  t: ReturnType<typeof useTranslation>,
  onStep: (direction: "up" | "down") => void,
): Pick<ViewProps, "accessibilityActions" | "onAccessibilityAction"> {
  return {
    accessibilityActions: [
      { name: "up", label: t("kumiko.list.arrange.up") },
      { name: "down", label: t("kumiko.list.arrange.down") },
    ],
    onAccessibilityAction: ({ nativeEvent: { actionName } }) => {
      if (actionName === "up" || actionName === "down") onStep(actionName);
    },
  };
}

/** Three lines at the left of a row: dragging them moves the row, assistive technology steps it up and down. */
export function ArrangeHandle({
  rowId,
  title,
  inner,
  content,
}: {
  readonly rowId: string;
  readonly title: string;
  readonly inner: boolean;
  /** The row as it is drawn while it floats. */
  readonly content: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(arrangeStyles);
  const t = useTranslation();
  const { DragHandle } = useSystemControls();
  const arrange = useArrange();
  const board = useArrangeBoard();
  const parentId = useArrangeParentId();
  const sorting = useContext(ArrangeModeContext);
  if (!sorting || arrange === undefined || board === undefined) return null;
  const row = { id: rowId, parentId, label: title };
  const handle = (
    <View
      accessible
      collapsable={false}
      role="button"
      testID={`arrange-handle-${rowId}`}
      accessibilityLabel={t("kumiko.list.arrange.handle", { label: title })}
      {...stepAccessibilityProps(t, (direction) => board.step(row, direction, arrange.move))}
      style={[styles.handle, inner && styles.handleInner]}
    >
      <Grip />
    </View>
  );
  if (DragHandle === undefined) return handle;
  return (
    <DragHandle
      onStart={() =>
        board.start(
          { ...row, content: <InlineRowsContext value={inner}>{content}</InlineRowsContext> },
          arrange.move,
        )
      }
      onMove={(translation) => board.drag(rowId, translation)}
      onEnd={(cancelled) => board.end(rowId, cancelled)}
    >
      {handle}
    </DragHandle>
  );
}

function ArrangeGap({
  drag,
  alone,
  insideCard = false,
}: {
  readonly drag: ArrangeDrag;
  readonly alone: boolean;
  /** Between two outer rows of one card, whose outline goes on beside the gap. */
  readonly insideCard?: boolean;
}): ReactNode {
  const styles = useThemedStyles(arrangeStyles);
  const standsAlone = drag.parentId === null && !insideCard;
  const gap = (
    <View
      testID="arrange-gap"
      style={[
        styles.gap,
        { height: drag.height },
        drag.parentId !== null && !drag.landed && styles.gapInner,
        standsAlone && styles.gapOfCard,
        standsAlone && alone && styles.gapAlone,
        drag.landed && styles.gapLanded,
      ]}
    >
      {drag.landed ? <LiftedRow drag={drag} /> : <View style={styles.gapFill} />}
    </View>
  );
  return insideCard ? <CardSlice edge="middle">{gap}</CardSlice> : gap;
}

function LiftedRow({ drag }: { readonly drag: ArrangeDrag }): ReactNode {
  const styles = useThemedStyles(arrangeStyles);
  return (
    <>
      <View style={styles.gripLifted}>
        <Grip />
      </View>
      {drag.content}
    </>
  );
}

/** A row's place in its list: opens the gap beside it and folds the row away while it floats. */
export function ArrangeItem({
  rowId,
  alone = false,
  followsInCard = false,
  children,
}: {
  readonly rowId: string;
  /** Every outer row stands in a card of its own. */
  readonly alone?: boolean;
  /** An outer row with another one above it in the same card. */
  readonly followsInCard?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(arrangeStyles);
  const arranged = useArrange() !== undefined;
  const drag = useArrangeDrag();
  if (!arranged) return children;
  const side = drag?.slot?.rowId === rowId ? drag.slot.side : undefined;
  return (
    <>
      {drag !== undefined && side === "before" ? (
        <ArrangeGap drag={drag} alone={alone} insideCard={followsInCard} />
      ) : null}
      {/* Stays mounted, and never flattened: a new native parent would end the gesture of the handle in it. */}
      <View collapsable={false} style={drag?.id === rowId ? styles.away : undefined}>
        {children}
      </View>
      {drag !== undefined && side === "after" ? <ArrangeGap drag={drag} alone={alone} /> : null}
    </>
  );
}

/** The gap in a row without visible sub-rows, right below the row itself. */
export function ArrangeSlotUnder({ rowId }: { readonly rowId: string }): ReactNode {
  const drag = useArrangeDrag();
  return drag?.slot?.rowId === rowId && drag.slot.side === "under" ? (
    <ArrangeGap drag={drag} alone={false} />
  ) : null;
}

/** An outer row with its sub-rows in the card, marked while a sub-row is held over it. */
export function ArrangeCard({
  rowId,
  rowIds,
  joinsToolbar,
  alone,
  children,
}: {
  readonly rowId: string;
  readonly rowIds: readonly string[];
  readonly joinsToolbar: boolean;
  readonly alone: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(arrangeStyles);
  const drag = useArrangeDrag();
  const shownIds = drag?.parentId === null ? rowIds.filter((id) => id !== drag.id) : rowIds;
  const edge = alone ? "both" : rowEdgeOf(shownIds.indexOf(rowId), shownIds.length, joinsToolbar);
  const isTarget =
    drag !== undefined && drag.parentId !== null && !drag.landed && drag.target.parentId === rowId;
  return (
    <ArrangeItem rowId={rowId} alone={alone} followsInCard={!alone && shownIds.indexOf(rowId) > 0}>
      <View style={alone ? styles.alone : undefined}>
        <CardSlice edge={edge}>{children}</CardSlice>
        {isTarget ? (
          <View pointerEvents="none" testID={`arrange-target-${rowId}`} style={styles.target} />
        ) : null}
      </View>
    </ArrangeItem>
  );
}

/** The held row above the list; a sub-row names the row it would move to. */
export function ArrangeFloat(): ReactNode {
  const styles = useThemedStyles(arrangeStyles);
  const t = useTranslation();
  const board = useArrangeBoard();
  const drag = useArrangeDrag();
  if (drag === undefined) return null;
  const { parentId } = drag.target;
  const parent = parentId === drag.parentId ? undefined : board?.titleOf(parentId);
  const nested = board?.titleOf(drag.parentId) !== undefined;
  return (
    <View style={[styles.float, nested && styles.floatInner, { height: drag.height }]}>
      <LiftedRow drag={drag} />
      {parent === undefined ? null : (
        <Text numberOfLines={1} testID="arrange-destination" style={styles.destination}>
          {t("kumiko.list.arrange.target", { parent })}
        </Text>
      )}
    </View>
  );
}

/** Stands in for what folded above the held row. */
export function ArrangeSpacer(): ReactNode {
  const height = useArrangeDrag()?.spacer ?? 0;
  return height === 0 ? null : <View style={{ height }} />;
}

export function ArrangeHint(): ReactNode {
  const styles = useThemedStyles(arrangeStyles);
  const sorting = useContext(ArrangeModeContext);
  const hint = useArrange()?.hint;
  const hasRowsToSort = useHasRowsToSort() && sorting;
  return hint === undefined || !hasRowsToSort ? (
    <View style={styles.noHint} />
  ) : (
    <Text testID="arrange-hint" style={styles.hint}>
      {hint}
    </Text>
  );
}
