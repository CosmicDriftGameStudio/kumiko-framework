import { Platform, StyleSheet } from "react-native";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { isSystemLook } from "./system-look.ts";
import { createThemedStyles } from "./theme.tsx";

export const TILE_SIZE = 44;
export const AVATAR_SIZE = 40;
export const SYMBOL_SIZE = 28;
export const DOT_SIZE = 10;
export const CIRCLE_SIZE = 24;
export const ROW_INSET = 16;
export const TEXT_GAP = 12;

export const rowStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center" },
    rowWraps: { flexWrap: "wrap" },
    // A labelled button takes its own line, so the row's text keeps the whole width.
    buttonBelow: { width: "100%", alignItems: "flex-start", paddingBottom: 10 },
    // The opener's basis of zero would leave room for the full-width button on the same line, and the text none.
    aboveButton: { minWidth: "60%" },
    // In a card's sub-row the button stays beside name and state for as long as both fit in full.
    buttonFits: { paddingVertical: 6 },
    // Yoga reads a basis of zero from the opener's `flex: 1` even with `flexBasis: "auto"`, so nothing would wrap.
    fitsContent: { flex: 0, flexGrow: 1, flexShrink: 1, flexBasis: "auto" },
    besideButton: { paddingRight: 0 },
    selectCircle: {
      width: CIRCLE_SIZE,
      height: CIRCLE_SIZE,
      marginLeft: ROW_INSET,
      borderRadius: CIRCLE_SIZE / 2,
      borderWidth: 1.5,
      borderColor: colors.borderStrong,
      alignItems: "center",
      justifyContent: "center",
    },
    selectCircleOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    rowSelected: { backgroundColor: colors.statusActiveSurface },
    tileRound: { borderRadius: (isSystemLook(colors) ? AVATAR_SIZE : TILE_SIZE) / 2 },
    statusDot: { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2 },
    opener: { flex: 1, flexDirection: "row", alignItems: "center", paddingVertical: 10 },
    // Several lines of text: the tile stays at the first line, not beside the middle.
    openerEmbedded: { alignItems: "flex-start" },
    tile: {
      width: isSystemLook(colors) ? AVATAR_SIZE : TILE_SIZE,
      height: isSystemLook(colors) ? AVATAR_SIZE : TILE_SIZE,
      marginLeft: ROW_INSET,
      borderRadius: radiusScale(colors.radius).xl + 4,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarText: { fontSize: 17, fontWeight: "600", color: "#ffffff", ...font },
    symbol: {
      width: AVATAR_SIZE,
      height: AVATAR_SIZE,
      marginLeft: ROW_INSET,
      alignItems: "center",
      justifyContent: "center",
    },
    tileSlot: { width: TILE_SIZE, marginLeft: ROW_INSET },
    tileDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: "#ffffff" },
    body: { flex: 1, paddingLeft: TEXT_GAP, gap: 2 },
    bodyBare: { paddingLeft: ROW_INSET },
    title: { fontSize: 17, fontWeight: "600", color: colors.foreground, ...font },
    titleRegular: { fontWeight: "400" },
    textMuted: { color: colors.mutedForeground },
    textStruck: { textDecorationLine: "line-through" },
    tileMuted: { opacity: 0.45 },
    titleLine: { flexDirection: "row", alignItems: "baseline", gap: 8 },
    titleText: { flexShrink: 1 },
    meta: { fontSize: 14, color: colors.mutedForeground, ...font },
    metaStrong: { color: colors.foreground },
    lead: { fontSize: 14, color: colors.foreground, ...font },
    trailing: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "center",
      gap: 6,
      paddingHorizontal: 8,
    },
    paragraph: { fontSize: 15, color: colors.foreground, paddingTop: 4, ...font },
    time: { fontSize: 13, marginLeft: "auto", color: colors.mutedForeground, ...font },
    // Rows end before the edge of the card; a row that opens something ends with its chevron on iOS.
    bodyAtEdge: { paddingRight: ROW_INSET },
    toggle: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    toggleRound: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.secondary,
    },
    toggleAtEdge: { marginRight: 12 },
    // Between rows with a round toggle, the chevron of a row without sub-rows stands in line with them.
    chevronInLine: { paddingRight: 18 },
    // What stands beside a name gives way before the name does.
    count: { fontSize: 15, flexShrink: 1000, color: colors.mutedForeground, ...font },
    rule: {
      position: "absolute",
      right: Platform.OS === "ios" ? ROW_INSET : 0,
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.borderStrong,
    },
    ruleAtBottom: { bottom: 0 },
    ruleAtTop: { top: 0 },
    compactFill: { flex: 1 },
    compact: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: ROW_INSET,
    },
    compactTitle: { flexGrow: 1, flexShrink: 1 },
    compactStatus: { fontSize: 15, flexShrink: 1000, color: colors.mutedForeground, ...font },
    summary: { fontSize: 15, color: colors.mutedForeground, ...font },
    // Takes back the button's own gap to the row text, so it lines up with the card above.
    expansionAction: { alignItems: "flex-start", marginLeft: -8 },
    // Sub-rows sorted in place start further right than the row they belong to.
    expansionArranged: { paddingLeft: 28 },
    expansion: {
      backgroundColor: colors.secondary,
      padding: 12,
      marginHorizontal: ROW_INSET,
      borderRadius: radiusScale(colors.radius).lg,
      marginBottom: 8,
    },
  });
});
