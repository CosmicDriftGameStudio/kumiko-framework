import { cardColumnRoles, cardMetaLines } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useContext, useMemo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useArrange } from "../app/arrange-context.tsx";
import { resolveRowActions, resolveRowExpansion } from "../app/data-table-model.ts";
import { type NavApi, useOptionalNav } from "../app/nav.tsx";
import { fileIdsOf } from "../file-ids-of.ts";
import {
  EMPTY_VALUE_PLACEHOLDER,
  type ListColumnViewModel,
  type ListRowViewModel,
} from "../headless/index.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { DataTableProps, DataTableRowAction } from "../primitives.tsx";
import { statusToneForOptionTone } from "../status-tone.ts";
import { useArrangeBoard, useArrangeRowRef } from "./arrange-board.tsx";
import { ArrangeHandle, ArrangeSlotUnder, INNER_RULE_INSET } from "./arrange-rows.tsx";
import { formattedPhoneHref } from "./contact-link.ts";
import {
  cellText,
  detailText,
  fileDisplayOf,
  isBareBoolean,
  isUndrawableCell,
  rowStatusTone,
  rowTitleText,
  statusToneOf,
  timeText,
} from "./data-table-text.ts";
import { useInsetList } from "./detail-section-context.ts";
import {
  EmbeddedRowsContext,
  InlineRowsContext,
  RelatedCardContext,
  useEmbeddedRows,
} from "./embedded-rows-context.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { offeredActions } from "./row-actions.ts";
import { RowButton, rowButtonOf, useSingleFlightRowActions } from "./row-button.tsx";
import { cellEditorsOf, RowCellEditors } from "./row-cell-editor.tsx";
import {
  ExpandedParentContext,
  type RowDetail,
  RowDetailContext,
  type RowDetailEntry,
  RowsOpenOwnPageContext,
} from "./row-detail-store.ts";
import { initialsOf } from "./row-initials.ts";
import { RowMenu } from "./row-menu.tsx";
import { RowOpener } from "./row-opener.tsx";
import { RowSelectionContext } from "./row-selection.ts";
import { RowSwipe } from "./row-swipe.tsx";
import { ScreenIconContext } from "./screen-icon-context.ts";
import { type SystemMenuPreview, useSystemControls } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { useSheetStack } from "./system-sheet.tsx";
import { ControlSymbol, DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import {
  isExceptionTone,
  isSettledTone,
  type NativeToneName,
  toneColors,
  toneNameOf,
} from "./tone-colors.ts";
import { toneFill } from "./tone-fill.ts";

const TILE_SIZE = 44;
const AVATAR_SIZE = 40;
const SYMBOL_SIZE = 28;
const DOT_SIZE = 10;
const CIRCLE_SIZE = 24;
const ROW_INSET = 16;
const TEXT_GAP = 12;

const rowStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center" },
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
    count: { fontSize: 15, flexShrink: 0, color: colors.mutedForeground, ...font },
    rule: {
      position: "absolute",
      right: Platform.OS === "ios" ? ROW_INSET : 0,
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.borderStrong,
    },
    ruleAtBottom: { bottom: 0 },
    ruleAtTop: { top: 0 },
    compact: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: ROW_INSET,
    },
    compactTitle: { flex: 1 },
    compactStatus: { fontSize: 15, color: colors.mutedForeground, ...font },
    summary: { fontSize: 15, color: colors.mutedForeground, ...font },
    // Takes back the button's own gap to the row text, so it lines up with the card above.
    expansionAction: { alignItems: "flex-start", marginLeft: -8 },
    expansion: {
      backgroundColor: colors.secondary,
      padding: 12,
      marginHorizontal: ROW_INSET,
      borderRadius: radiusScale(colors.radius).lg,
      marginBottom: 8,
    },
  });
});

/** False where the row says it has no sub-rows; without a count every row may have some. */
export function hasSubRows(row: ListRowViewModel, phoneRow: DataTableProps["phoneRow"]): boolean {
  const count = phoneRow?.countField === undefined ? undefined : row.values[phoneRow.countField];
  return Number(count ?? Number.NaN) !== 0;
}

/** How a row reads: done rows step back, cancelled ones are struck through, filled ones carry their tone. */
function rowLookOf(props: DataTableProps, row: ListRowViewModel) {
  const struck = props.rowStruck?.(row) === true;
  const declared = props.rowFill?.(row) === true ? props.rowTone?.(row) : undefined;
  return {
    struck,
    note: props.rowNote?.(row),
    muted: struck || props.rowMuted?.(row) === true,
    fillTone: declared === undefined ? undefined : statusToneForOptionTone(declared),
  };
}

type RowLook = ReturnType<typeof rowLookOf>;

function stringValueOf(row: ListRowViewModel, field: string | undefined): string {
  const value = field === undefined ? undefined : row.values[field];
  return typeof value === "string" ? value : "";
}

// A tone on a line that only restates the title is noise: the row's dot already marks the exception.
function repeatsTitle(lead: string, title: string): boolean {
  const normalizedTitle = title.trim().toLowerCase();
  return normalizedTitle !== "" && lead.trim().toLowerCase().startsWith(normalizedTitle);
}

function MetaLine({
  parts,
  struck,
  muted,
}: {
  readonly parts: readonly SubtitlePart[];
  readonly struck: boolean;
  readonly muted: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const shown = parts.filter((part) => part.text !== "");
  if (shown.length === 0) return null;
  return (
    <Text
      // The status detail is what the row is read for, so it may wrap instead of being cut.
      numberOfLines={parts.some((part) => part.strong === true && part.text !== "") ? 2 : 1}
      style={[styles.meta, struck && styles.textStruck]}
    >
      {shown.map((part, index) => (
        <Text key={part.key}>
          {index > 0 ? " · " : ""}
          <Text style={part.strong === true && !muted ? styles.metaStrong : undefined}>
            {part.text}
          </Text>
        </Text>
      ))}
    </Text>
  );
}

// A row with neither a status tone nor a screen icon has nothing to put in a tile, so it draws none.
// The system look draws no tile at all: the status is a dot before the title, and the screen's symbol says nothing about the row.
function useRowTile(
  props: DataTableProps,
  row: ListRowViewModel,
  checked: boolean,
  title: string,
  locale: string | undefined,
) {
  const icon = useContext(ScreenIconContext);
  const system = isSystemLook(useNativeTheme());
  const t = useTranslation();
  const roles = cardColumnRoles(props.columns);
  const tone = rowStatusTone(props.columns, row, roles.status, props.rowTone);
  const drawnByStatus = !system && (tone !== undefined || icon !== undefined);
  // The symbol is the system look's alone: other looks keep their tile or initials.
  const symbolValue = system && roles.symbol ? row.values[roles.symbol.field] : undefined;
  const symbol =
    typeof symbolValue === "string" ? roles.symbol?.cardSymbol?.[symbolValue] : undefined;
  let initials = "";
  if (Platform.OS === "ios" && !drawnByStatus && symbol === undefined) {
    let avatarText = title;
    if (system) avatarText = roles.avatar ? cellText(row, roles.avatar, locale, t) : "";
    initials = initialsOf(avatarText);
  }
  // iPhone marks a chosen row with the circle at its left, Android with the check tile.
  const checkedTile = checked && Platform.OS === "android";
  return {
    tone,
    symbol,
    initials,
    checked: checkedTile,
    drawn: drawnByStatus || checkedTile || initials !== "" || symbol !== undefined,
  };
}

/** What sits in the filled tile: the check of a chosen row, else the screen's symbol or a plain dot. */
function TileMark({ checked }: { readonly checked: boolean }): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const { Symbol: SymbolControl } = useSystemControls();
  const icon = useContext(ScreenIconContext);
  if (checked) {
    const color = Platform.OS === "android" ? theme.secondaryContainer : theme.primaryForeground;
    return <ControlSymbol name="check" size={22} color={color} />;
  }
  if (icon === undefined || SymbolControl === undefined) return <View style={styles.tileDot} />;
  return <ControlSymbol name={icon} size={22} color="#ffffff" />;
}

function useTileNode(tile: ReturnType<typeof useRowTile>): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  // The keys keep the three kinds apart, so a row that turns chosen mounts its check tile anew.
  if (tile.symbol !== undefined) {
    return (
      <View key="symbol" testID="row-symbol" style={styles.symbol}>
        <ControlSymbol name={tile.symbol} size={SYMBOL_SIZE} color={theme.mutedForeground} />
      </View>
    );
  }
  if (tile.initials !== "" && !tile.checked) {
    return (
      <View
        key="avatar"
        testID="row-avatar"
        style={[styles.tile, styles.tileRound, { backgroundColor: toneFill(theme, "muted") }]}
      >
        <Text style={styles.avatarText}>{tile.initials}</Text>
      </View>
    );
  }
  if (!tile.drawn) return null;
  const android = Platform.OS === "android";
  const checkedFill = android ? theme.onSecondaryContainer : theme.primary;
  return (
    <View
      key="tile"
      testID={tile.checked ? "row-checked" : "row-tile"}
      style={[
        styles.tile,
        android && styles.tileRound,
        { backgroundColor: tile.checked ? checkedFill : toneFill(theme, tile.tone ?? "muted") },
      ]}
    >
      <TileMark checked={tile.checked} />
    </View>
  );
}

// A time column that carries its own label ("Last active: 18.12., 12:25") reads as a text line, not as the short trailing time.
function trailingTimeOf<C extends ListColumnViewModel>(roles: {
  readonly time?: C | undefined;
}): C | undefined {
  return roles.time?.cardLabel === true ? undefined : roles.time;
}

function RowLead({
  lead: roleLead,
  row,
  titleText,
  editedFields,
  text,
  look,
}: {
  readonly lead: ListColumnViewModel | undefined;
  readonly row: ListRowViewModel;
  readonly titleText: string;
  readonly editedFields: ReadonlySet<string>;
  readonly text: (col: ListColumnViewModel | undefined) => string;
  readonly look: RowLook;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  // The card's leading image is not drawn.
  const lead = roleLead !== undefined && editedFields.has(roleLead.field) ? undefined : roleLead;
  // The phone card shows the hint's short sentence when the column has one.
  const leadText = stringValueOf(row, lead?.hint?.narrowField).trim() || text(lead).trim();
  if (leadText === "") return null;
  const leadTone = toneNameOf(stringValueOf(row, lead?.hint?.toneField));
  const leadRepeatsTitle = isSystemLook(theme) && repeatsTitle(leadText, titleText);
  return (
    <Text
      testID="row-lead"
      numberOfLines={2}
      style={[
        styles.lead,
        leadRepeatsTitle ? styles.textMuted : undefined,
        leadTone === undefined || leadRepeatsTitle
          ? undefined
          : { color: toneColors(theme, leadTone).text },
        look.muted ? styles.textMuted : undefined,
        look.struck ? styles.textStruck : undefined,
      ]}
    >
      {leadText}
    </Text>
  );
}

export function detailEntriesOf(
  props: Pick<DataTableProps, "columns">,
  row: ListRowViewModel,
  locale: string | undefined,
  t: ReturnType<typeof useTranslation>,
  nowMs: number,
): readonly RowDetailEntry[] {
  const titleField = (cardColumnRoles(props.columns).title ?? props.columns[0])?.field;
  // The title is the page's large title, so it gets no line of its own.
  // A narrow-only column is the card's short form of a full column with the same label; the page has room for the full one.
  const fullLabels = new Set(
    props.columns
      .filter((col) => col.hideOnNarrow === true && !isUndrawableCell(row, col))
      .map((col) => col.label),
  );
  return props.columns
    .filter(
      (col) =>
        col.field !== titleField &&
        !(col.showOnNarrowOnly === true && fullLabels.has(col.label)) &&
        !isUndrawableCell(row, col),
    )
    .map((col) => {
      const fileIds = fileDisplayOf(col) === undefined ? [] : fileIdsOf(row.values[col.field]);
      const contactHref = formattedPhoneHref(col.renderer, row.values[col.field]);
      return {
        field: col.field,
        label: col.label,
        value:
          [detailText(row, col, locale, t, nowMs), stringValueOf(row, col.badgeDetailField).trim()]
            .filter((text) => text !== "")
            .join(" · ") || EMPTY_VALUE_PLACEHOLDER,
        tone:
          col.type === "select" || col.badgeToneField !== undefined
            ? statusToneOf(row, col)
            : undefined,
        ...(fileIds.length > 0 && { fileIds }),
        ...(contactHref !== undefined && { contactHref }),
      };
    });
}

const PREVIEW_ROWS = 5;
// Formats draw an empty value as one dash or another (placeholder, en dash, hyphen); none of them is worth a preview line.
const DASH_ONLY = /^[\s\u2014\u2013-]*$/;

/** The card above the row's hold menu: its title and the first filled columns, which the row itself cuts off. */
export function rowPreviewOf(
  title: string,
  entries: readonly RowDetailEntry[],
): SystemMenuPreview | undefined {
  const rows = entries
    .filter((entry) => entry.fileIds === undefined && !DASH_ONLY.test(entry.value))
    .slice(0, PREVIEW_ROWS)
    .map(({ label, value }) => ({ label, value }));
  return rows.length === 0 ? undefined : { title, rows };
}

function ExpansionToggle({
  title,
  expanded,
  testId,
  atEnd,
  onToggle,
}: {
  readonly title: string;
  readonly expanded: boolean;
  /** Round and at the right, where the row starts with a handle. */
  readonly atEnd: boolean;
  readonly testId: string;
  readonly onToggle: () => void;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const t = useTranslation();
  return (
    <Pressable
      role="button"
      accessibilityLabel={t(expanded ? "kumiko.list.row.collapse" : "kumiko.list.row.expand", {
        title,
      })}
      accessibilityState={{ expanded }}
      testID={testId}
      style={[styles.toggle, atEnd && styles.toggleAtEdge]}
      onPress={onToggle}
    >
      {atEnd ? (
        <View style={styles.toggleRound}>
          <ControlSymbol name={expanded ? "chevron-up" : "chevron-down"} size={16} />
        </View>
      ) : (
        <ControlSymbol name={expanded ? "chevron-down" : "chevron-right"} size={20} />
      )}
    </Pressable>
  );
}

// The system look states no normal state: "Active" on every row says nothing.
function shownStatusOf(
  row: ListRowViewModel,
  status: ListColumnViewModel | undefined,
  system: boolean,
  editedFields: ReadonlySet<string>,
): ListColumnViewModel | undefined {
  if (status === undefined || editedFields.has(status.field)) return undefined;
  return system && isSettledTone(statusToneOf(row, status)) ? undefined : status;
}

type SubtitlePart = {
  readonly key: string;
  readonly text: string;
  /** Drawn in the text color instead of muted. */
  readonly strong?: boolean;
};

// One subtitle line like the system apps: every meta line is folded into it and cut off at the edge.
function subtitleOf({
  row,
  meta,
  status,
  statusDetail,
  note,
  keepsParagraphs,
  text,
}: {
  readonly row: ListRowViewModel;
  readonly meta: readonly ListColumnViewModel[];
  readonly status: ListColumnViewModel | undefined;
  /** The status column's `badgeDetailField` text; stands on its own where a settled status is not drawn. */
  readonly statusDetail: string;
  readonly note: string | undefined;
  /** A row that opens nothing has no other place for its long text, so its multiline columns stay paragraphs. */
  readonly keepsParagraphs: boolean;
  readonly text: (col: ListColumnViewModel | undefined) => string;
}): { readonly parts: readonly SubtitlePart[]; readonly paragraphs: readonly SubtitlePart[] } {
  const columns = cardMetaLines(meta).flat();
  const isParagraph = (col: ListColumnViewModel): boolean =>
    keepsParagraphs && col.multiline === true;
  const metaPart = (col: ListColumnViewModel): SubtitlePart => {
    const value = text(col);
    const labelled = col.cardLabel === true && !isBareBoolean(row, col) && value !== "";
    return { key: col.field, text: labelled ? `${col.label}: ${value}` : value };
  };
  return {
    parts: [
      ...(note === undefined ? [] : [{ key: "row-note", text: note }]),
      ...(status === undefined ? [] : [{ key: status.field, text: text(status) }]),
      { key: "row-status-detail", text: statusDetail, strong: true },
      ...columns.filter((col) => !isParagraph(col)).map(metaPart),
    ],
    paragraphs: columns
      .filter(isParagraph)
      .map((col) => ({ key: col.field, text: text(col) }))
      .filter((paragraph) => paragraph.text !== ""),
  };
}

/** A row inside a card of its parent: dot, name, status word, chevron. */
function CompactRowContent({
  props,
  row,
  locale,
  tone,
  opens,
}: {
  readonly props: DataTableProps;
  readonly row: ListRowViewModel;
  readonly locale: string | undefined;
  readonly tone: NativeToneName | undefined;
  readonly opens: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const { title, status } = cardColumnRoles(props.columns);
  const inline = useContext(InlineRowsContext);
  const summary = stringValueOf(row, props.phoneRow?.summaryField).trim();
  const statusText =
    summary !== "" || status === undefined ? summary : cellText(row, status, locale, t);
  // Between the rows of the list only a disturbance is worth a word; the dot says the rest.
  const statusWord = inline && !(tone !== undefined && isExceptionTone(tone)) ? "" : statusText;
  return (
    <View style={styles.compact}>
      {tone === undefined ? null : (
        <View
          testID="row-status-dot"
          style={[styles.statusDot, { backgroundColor: toneFill(theme, tone) }]}
        />
      )}
      <Text
        numberOfLines={1}
        style={[styles.title, inline && styles.titleRegular, styles.compactTitle]}
      >
        {title === undefined ? "" : cellText(row, title, locale, t)}
      </Text>
      {statusWord === "" ? null : (
        <Text
          style={[
            styles.compactStatus,
            tone !== undefined && isExceptionTone(tone) && { color: toneColors(theme, tone).text },
          ]}
        >
          {statusWord}
        </Text>
      )}
      {opens ? <DisclosureChevron /> : null}
    </View>
  );
}

function RowContent({
  props,
  row,
  locale,
  opens,
  selecting,
  tile,
  look,
  editedFields,
  hasButton,
}: {
  readonly props: DataTableProps;
  readonly row: ListRowViewModel;
  readonly locale: string | undefined;
  readonly opens: boolean;
  readonly selecting: boolean;
  readonly tile: ReturnType<typeof useRowTile>;
  readonly look: RowLook;
  /** Columns the row edits in place; their value stands at the right edge, not in the subtitle. */
  readonly editedFields: ReadonlySet<string>;
  /** The row ends with a button, which takes the place of the chevron. */
  readonly hasButton: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const system = isSystemLook(theme);
  const t = useTranslation();
  const embeddedRows = useEmbeddedRows();
  const tileNode = useTileNode(tile);
  const roles = cardColumnRoles(props.columns);
  const text = (col: ListColumnViewModel | undefined): string =>
    col === undefined ? "" : cellText(row, col, locale, t);
  const trailingTime = trailingTimeOf(roles);
  const time = trailingTime === undefined ? "" : timeText(row, trailingTime, locale, t, Date.now());
  // A tap in select mode chooses the row and opens nothing.
  const hasChevron = opens && !selecting && !hasButton && Platform.OS !== "android";
  const dotTone = system && isExceptionTone(tile.tone) ? tile.tone : undefined;
  const { parts, paragraphs } = subtitleOf({
    row,
    meta: roles.meta.filter(
      (col) =>
        col !== trailingTime &&
        !editedFields.has(col.field) &&
        // The row draws the symbol column as its icon, so its text would say it twice.
        !(tile.symbol !== undefined && col === roles.symbol),
    ),
    status: shownStatusOf(row, roles.status, system, editedFields),
    statusDetail: stringValueOf(row, roles.status?.badgeDetailField).trim(),
    note: look.note,
    keepsParagraphs: embeddedRows || !opens,
    text,
  });
  const summaryField = props.phoneRow?.summaryField;
  const summary = stringValueOf(row, summaryField).trim();
  const countLabel = stringValueOf(row, props.phoneRow?.countLabelField).trim();
  const dimmed = look.muted ? styles.textMuted : undefined;
  const struck = look.struck ? styles.textStruck : undefined;
  // Settings and Contacts set the title regular; bold marks an exception or a column the author emphasised.
  const regularTitle = system && dotTone === undefined && roles.title?.emphasis !== true;
  return (
    <>
      {look.muted && tileNode !== null ? (
        <View style={styles.tileMuted}>{tileNode}</View>
      ) : (
        tileNode
      )}
      <View
        style={[
          styles.body,
          tile.drawn ? undefined : styles.bodyBare,
          !hasChevron && !hasButton ? styles.bodyAtEdge : undefined,
        ]}
      >
        <View style={styles.titleLine}>
          {dotTone === undefined ? null : (
            <View
              testID="row-status-dot"
              style={[styles.statusDot, { backgroundColor: toneFill(theme, dotTone) }]}
            />
          )}
          <Text
            numberOfLines={roles.title?.multiline === true ? 2 : 1}
            style={[
              styles.title,
              regularTitle ? styles.titleRegular : undefined,
              styles.titleText,
              dimmed,
              struck,
            ]}
          >
            {text(roles.title)}
          </Text>
          {countLabel === "" ? null : (
            <Text numberOfLines={1} style={styles.count}>
              {countLabel}
            </Text>
          )}
          {time === "" ? null : <Text style={styles.time}>{time}</Text>}
        </View>
        {summary === "" ? (
          <>
            <RowLead
              lead={roles.lead}
              row={row}
              titleText={text(roles.title)}
              editedFields={editedFields}
              text={text}
              look={look}
            />
            <MetaLine parts={parts} struck={look.struck} muted={look.muted} />
            {paragraphs.map((paragraph) => (
              <Text key={paragraph.key} style={[styles.paragraph, dimmed, struck]}>
                {paragraph.text}
              </Text>
            ))}
          </>
        ) : (
          <Text
            numberOfLines={1}
            style={[
              styles.summary,
              tile.tone !== undefined &&
                isExceptionTone(tile.tone) && { color: toneColors(theme, tile.tone).text },
              dimmed,
              struck,
            ]}
          >
            {summary}
          </Text>
        )}
      </View>
      {hasChevron ? (
        <View style={styles.trailing}>
          <DisclosureChevron />
        </View>
      ) : null}
    </>
  );
}

// The row's own opener is no menu entry, so on the detail page it becomes the first action.
function openerActionOf(
  props: DataTableProps,
  menuActions: readonly DataTableRowAction[],
  opener: () => void,
  label: string,
): readonly DataTableRowAction[] {
  const rowClickAction = props.rowActions?.find((action) => action.rowClick === true);
  if (rowClickAction !== undefined)
    return menuActions.includes(rowClickAction) ? [] : [rowClickAction];
  // ponytail: the app-wide row click opens the entity's edit screen, so an "edit" action is the same target; compare real targets once actions expose them
  if (menuActions.some((action) => action.id === "edit")) return [];
  return [{ id: "open", label, onTrigger: opener }];
}

function detailLinkOf(
  props: DataTableProps,
  row: ListRowViewModel,
  nav: NavApi | undefined,
): RowDetail["link"] {
  const link = props.phoneRow?.link;
  if (link === undefined || nav === undefined) return undefined;
  const entityId = stringValueOf(row, link.entityIdField);
  if (entityId === "") return undefined;
  const status = cardColumnRoles(props.columns).status;
  return {
    title: stringValueOf(row, link.titleField),
    detail: stringValueOf(row, link.detailField),
    tone: rowStatusTone(props.columns, row, status, props.rowTone),
    icon: link.icon,
    open: () => nav.navigate({ screenId: link.screen, entityId }),
  };
}

function useListRowParts(props: DataTableProps, row: ListRowViewModel) {
  const t = useTranslation();
  const locale = useOptionalLocale();
  const { menuActions, rowOpener } = resolveRowActions(props);
  const actions = useSingleFlightRowActions(offeredActions(menuActions, row));
  const title = rowTitleText(props.columns, row, locale, t);
  const opener = rowOpener(row);
  const openDetail = useContext(RowDetailContext);
  const nav = useOptionalNav();
  const sheets = useSheetStack();
  const inCard = useContext(RelatedCardContext);
  const opensOwnPage = useContext(RowsOpenOwnPageContext);
  const expansion = resolveRowExpansion(props);
  // The sub-list moves from under the row to the row's detail page, where there is one.
  const expandsOnPage = expansion !== undefined && openDetail !== undefined && !opensOwnPage;
  const expandedParent = useContext(ExpandedParentContext);
  const arrange = useArrange();
  const arranged = useArrangeBoard() !== undefined && arrange !== undefined;
  const inline = useContext(InlineRowsContext);
  // Undefined outside a navigation: the row keeps its menu there.
  const openDetailPage =
    openDetail &&
    (() => {
      const entryActions = menuActions ?? [];
      const openerActions =
        opener === undefined
          ? []
          : openerActionOf(props, entryActions, opener, t("kumiko.dashboard.list.open-row"));
      const add = expandsOnPage ? rowButtonOf(offeredActions(entryActions, row), false) : undefined;
      const link = detailLinkOf(props, row, nav);
      const pageStatus = stringValueOf(row, props.phoneRow?.pageStatusField).trim();
      const { status } = cardColumnRoles(props.columns);
      const hidden = [
        ...(props.phoneRow?.hidesOnPage ?? []),
        ...(pageStatus === "" || status === undefined ? [] : [status.field]),
      ];
      openDetail({
        title,
        row,
        origin: { nav, sheets },
        ...(pageStatus !== "" && {
          status: {
            text: pageStatus,
            tone: rowStatusTone(props.columns, row, status, props.rowTone),
          },
        }),
        ...(link !== undefined && { link }),
        ...(expandsOnPage && {
          related: {
            title: props.expandedRowsTitle,
            content: () => expansion.renderExpandedRow(row),
            add,
            openDetail,
            arrange,
          },
        }),
        entries: [
          ...(expandedParent === undefined || expandedParent.trim() === ""
            ? []
            : [
                {
                  field: "row-parent",
                  label: t("kumiko.list.row.parent"),
                  value: expandedParent,
                  tone: undefined,
                  // Only in the card is the parent's page the one underneath.
                  leadsBack: inCard && !inline,
                },
              ]),
          ...detailEntriesOf(props, row, locale, t, Date.now()).filter(
            (entry) => !hidden.includes(entry.field),
          ),
        ],
        actions: [...openerActions, ...entryActions].filter((action) => action.id !== add?.id),
      });
    });
  // Actions behind a row are reached on its detail page; the menu is only for lists outside a navigation.
  const ownPage = opensOwnPage ? opener : undefined;
  const hasPage = actions.length > 0 || expandsOnPage || (inCard && opener === undefined);
  const detailOpener = hasPage ? (ownPage ?? openDetailPage) : undefined;
  const hasHoldMenu = useSystemControls().Menu !== undefined && Platform.OS === "ios";
  const { columns } = props;
  const wantsPreview = hasHoldMenu && detailOpener !== undefined;
  // Kept until the row's data changes; the relative times inside are as old as that render, which a
  // preview shown on a press does not need to beat. Without memo it was rebuilt on every list render.
  const preview = useMemo(
    () =>
      wantsPreview
        ? rowPreviewOf(title, detailEntriesOf({ columns }, row, locale, t, Date.now()))
        : undefined,
    [wantsPreview, title, columns, row, locale, t],
  );
  return {
    locale,
    actions,
    preview,
    title,
    detailOpener,
    open: detailOpener ?? opener,
    expansion: expandsOnPage && !arranged ? undefined : expansion,
    expandsOnPage,
    inCard,
    inline,
    arranged,
  };
}

const noop = (): void => {};

function useRowSelectionState(row: ListRowViewModel, actionCount: number) {
  const selection = useContext(RowSelectionContext);
  if (selection === undefined || actionCount === 0) {
    return { selecting: false, checked: false, toggle: undefined };
  }
  return {
    selecting: selection.selecting,
    checked: selection.selectedIds.has(row.id),
    // Absent when the row cannot join a selection. iPhone rows join one only while "Select" is on; a long press there is not a selection start.
    toggle:
      Platform.OS === "ios" && !selection.selecting ? undefined : () => selection.toggle(row.id),
  };
}

/** The empty or filled circle at the left of a row while an iPhone list is in select mode. */
function SelectCircle({ checked }: { readonly checked: boolean }): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  return (
    <View
      testID={checked ? "row-select-circle-on" : "row-select-circle"}
      style={[styles.selectCircle, checked ? styles.selectCircleOn : undefined]}
    >
      {checked ? <ControlSymbol name="check" size={14} color={theme.primaryForeground} /> : null}
    </View>
  );
}

function RowBody({
  testID,
  open,
  toggle,
  selecting,
  row,
  actions,
  preview,
  children,
}: {
  readonly testID: string;
  readonly open: (() => void) | undefined;
  readonly toggle: (() => void) | undefined;
  readonly selecting: boolean;
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
  readonly preview: SystemMenuPreview | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const embedded = useEmbeddedRows();
  const opens = open !== undefined || toggle !== undefined;
  const openerStyle = embedded || !opens ? [styles.opener, styles.openerEmbedded] : styles.opener;
  if (!opens) {
    return <View style={openerStyle}>{children}</View>;
  }
  return (
    <RowOpener
      testID={testID}
      style={openerStyle}
      onPress={(selecting ? toggle : open) ?? noop}
      onHold={toggle}
      row={row}
      actions={actions}
      {...(preview !== undefined && { preview })}
    >
      {children}
    </RowOpener>
  );
}

/** The separator starts where the row's text starts. */
function RowRule({
  tileDrawn,
  hasCircle,
  inCard,
  left,
}: {
  /** Overrides where the line starts. */
  readonly left: number | undefined;
  readonly inCard: boolean;
  readonly tileDrawn: boolean;
  readonly hasCircle: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const system = isSystemLook(useNativeTheme());
  const tileSpace = tileDrawn ? (system ? AVATAR_SIZE : TILE_SIZE) + TEXT_GAP : 0;
  const circleSpace = hasCircle ? CIRCLE_SIZE + ROW_INSET : 0;
  return (
    <View
      pointerEvents="none"
      testID="row-rule"
      style={[
        styles.rule,
        Platform.OS === "android" ? styles.ruleAtTop : styles.ruleAtBottom,
        // The system separator runs to the cell's edge, under the chevron.
        system && { right: 0 },
        { left: ROW_INSET + tileSpace + circleSpace },
        inCard && (Platform.OS === "android" ? { left: 0 } : { right: ROW_INSET }),
        left !== undefined && { left },
      ]}
    />
  );
}

export function ListRow({
  props,
  row,
  first = false,
  last = false,
}: {
  readonly props: DataTableProps;
  readonly row: ListRowViewModel;
  readonly first?: boolean;
  /** iOS lists draw no separator under their last row. */
  readonly last?: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const rowTestId = props.getRowTestId?.(row) ?? `row-${row.id}`;
  const {
    locale,
    actions,
    title,
    detailOpener,
    open,
    preview,
    expansion,
    expandsOnPage,
    inCard,
    inline,
    arranged,
  } = useListRowParts(props, row);
  const lineRef = useArrangeRowRef(row.id);
  const expanded = props.expandedRowIds?.has(row.id) === true;
  const { selecting, checked, toggle } = useRowSelectionState(row, actions.length);
  const tile = useRowTile(props, row, checked, title, locale);
  const system = isSystemLook(theme);
  const inset = useInsetList();
  const embedded = useEmbeddedRows();
  // A plain list on the page ground reads as Mail's: each row is a white cell across the full width.
  const cellBackground =
    system && !inset && !embedded ? { backgroundColor: theme.card } : undefined;
  const hasCircle = selecting && Platform.OS === "ios" && toggle !== undefined;
  const look = rowLookOf(props, row);
  const editors = cellEditorsOf(props, row);
  const offeredButton = rowButtonOf(actions, selecting);
  // An expandable row already gives up width for its toggle, so its button waits below the opened content.
  const button = expansion === undefined && !expandsOnPage ? offeredButton : undefined;
  const android = Platform.OS === "android";
  // Android has no hold menu (a long press starts the selection), so its "⋮" also sits on rows that open a detail page; it hides while selecting.
  // An arranged row has its handle and its toggle already, the actions wait on its page.
  const showsRowMenu = android && !inCard && !arranged ? !selecting : detailOpener === undefined;
  const expandable = !arranged || hasSubRows(row, props.phoneRow);
  const opened = expansion !== undefined && expanded && expandable;
  const endsWithToggle = arranged && expansion !== undefined && expandable;
  const opensInline = arranged && opened;
  // Android draws the line at the top of every row but the first: a line at the bottom of an early row can land under the next row's background and vanish.
  const ruled = android ? inline || !first : !last || opensInline;
  const ruleLeft = inline ? INNER_RULE_INSET : arranged && !inCard ? ROW_INSET : undefined;
  const contentOf = (floating: boolean): ReactNode =>
    inCard ? (
      <CompactRowContent
        props={props}
        row={row}
        locale={locale}
        tone={tile.tone}
        opens={open !== undefined && !selecting && !floating}
      />
    ) : (
      <RowContent
        props={props}
        row={row}
        locale={locale}
        opens={open !== undefined}
        selecting={selecting}
        tile={tile}
        look={look}
        editedFields={new Set(editors.map((entry) => entry.field))}
        hasButton={button !== undefined || endsWithToggle || floating}
      />
    );
  const toggleNode = expansion !== undefined && expandable && (
    <ExpansionToggle
      title={title}
      expanded={expanded}
      testId={`${rowTestId}-toggle`}
      atEnd={arranged}
      onToggle={() => expansion.onToggleRowExpanded(row.id)}
    />
  );
  // The menu, button and toggle sit beside the opener, not inside it, so their taps never reach onRowClick.
  return (
    <View>
      <RowSwipe row={row} actions={actions} suspended={selecting} rowTitle={title}>
        <View
          ref={lineRef}
          {...(arranged && { collapsable: false })}
          testID={rowTestId}
          style={[
            styles.row,
            cellBackground,
            look.fillTone !== undefined && {
              backgroundColor: toneColors(theme, look.fillTone).surface,
            },
            checked && styles.rowSelected,
            checked && android && { backgroundColor: theme.secondaryContainer },
          ]}
        >
          {hasCircle && <SelectCircle checked={checked} />}
          {arranged && !selecting && (
            <ArrangeHandle rowId={row.id} title={title} inner={inline} content={contentOf(true)} />
          )}
          {!arranged && toggleNode}
          <RowBody
            testID={`${rowTestId}-open`}
            open={open}
            toggle={toggle}
            selecting={selecting}
            row={row}
            actions={detailOpener === undefined ? [] : actions}
            preview={preview}
          >
            {contentOf(false)}
          </RowBody>
          {arranged && toggleNode}
          <RowCellEditors editors={editors} locked={selecting} rowTestId={rowTestId} />
          {button !== undefined && (
            <RowButton
              key={button.id}
              action={button}
              row={row}
              testId={`${rowTestId}-button-${button.id}`}
            />
          )}
          {actions.length > 0 && showsRowMenu && (
            <RowMenu title={title} row={row} actions={actions} testId={rowTestId} />
          )}
          {ruled && (
            <RowRule
              tileDrawn={tile.drawn && !inCard}
              hasCircle={hasCircle}
              inCard={inCard}
              left={ruleLeft}
            />
          )}
        </View>
      </RowSwipe>
      {arranged && <ArrangeSlotUnder rowId={row.id} />}
      {opened && (
        <View testID={`${rowTestId}-expansion`} style={arranged ? undefined : styles.expansion}>
          <ExpandedParentContext value={title}>
            {/* The inner rows are not part of the outer list's selection. */}
            <RowSelectionContext value={undefined}>
              <EmbeddedRowsContext value>
                <RelatedCardContext value={arranged || inCard}>
                  <InlineRowsContext value={arranged}>
                    {expansion.renderExpandedRow(row)}
                  </InlineRowsContext>
                </RelatedCardContext>
              </EmbeddedRowsContext>
            </RowSelectionContext>
          </ExpandedParentContext>
          {!arranged && offeredButton !== undefined && (
            <View style={styles.expansionAction}>
              <RowButton
                key={offeredButton.id}
                action={offeredButton}
                row={row}
                testId={`${rowTestId}-button-${offeredButton.id}`}
              />
            </View>
          )}
        </View>
      )}
    </View>
  );
}
