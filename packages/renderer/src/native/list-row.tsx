import { cardColumnRoles, cardMetaLines } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useContext, useMemo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { resolveRowActions, resolveRowExpansion } from "../app/data-table-model.ts";
import { fileIdsOf } from "../file-ids-of.ts";
import {
  EMPTY_VALUE_PLACEHOLDER,
  type ListColumnViewModel,
  type ListRowViewModel,
} from "../headless/index.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { DataTableProps, DataTableRowAction } from "../primitives.tsx";
import { statusToneForOptionTone } from "../status-tone.ts";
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
import { useEmbeddedRows } from "./embedded-rows-context.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { offeredActions } from "./row-actions.ts";
import { RowButton, rowButtonOf, useSingleFlightRowActions } from "./row-button.tsx";
import { cellEditorsOf, RowCellEditors } from "./row-cell-editor.tsx";
import {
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
    toggleText: { fontSize: 12, color: colors.mutedForeground, ...font },
    rule: {
      position: "absolute",
      right: Platform.OS === "ios" ? ROW_INSET : 0,
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.borderStrong,
    },
    ruleAtBottom: { bottom: 0 },
    ruleAtTop: { top: 0 },
    expansion: {
      backgroundColor: colors.secondary,
      padding: 12,
      marginHorizontal: ROW_INSET,
      borderRadius: radiusScale(colors.radius).lg,
      marginBottom: 8,
    },
  });
});

/** How a row reads: done rows step back, cancelled ones are struck through, filled ones carry their tone. */
type RowLook = {
  readonly muted: boolean;
  readonly struck: boolean;
  readonly note: string | undefined;
  readonly fillTone: ReturnType<typeof statusToneForOptionTone>;
};

function rowLookOf(props: DataTableProps, row: ListRowViewModel): RowLook {
  const struck = props.rowStruck?.(row) === true;
  const declared = props.rowFill?.(row) === true ? props.rowTone?.(row) : undefined;
  return {
    struck,
    note: props.rowNote?.(row),
    muted: struck || props.rowMuted?.(row) === true,
    fillTone: declared === undefined ? undefined : statusToneForOptionTone(declared),
  };
}

function stringValueOf(row: ListRowViewModel, field: string | undefined): string {
  const value = field === undefined ? undefined : row.values[field];
  return typeof value === "string" ? value : "";
}

// The phone card shows the hint's short sentence when the column has one.
function leadSentenceOf(
  lead: ListColumnViewModel | undefined,
  row: ListRowViewModel,
  text: (col: ListColumnViewModel | undefined) => string,
): string {
  const short = stringValueOf(row, lead?.hint?.narrowField).trim();
  return short === "" ? text(lead).trim() : short;
}

// A tone on a line that only restates the title is noise: the row's dot already marks the exception.
function repeatsTitle(lead: string, title: string): boolean {
  const normalizedTitle = title.trim().toLowerCase();
  return normalizedTitle !== "" && lead.trim().toLowerCase().startsWith(normalizedTitle);
}

function statusPartOf(
  status: ListColumnViewModel | undefined,
  row: ListRowViewModel,
  editedFields: ReadonlySet<string>,
  system: boolean,
  text: (col: ListColumnViewModel | undefined) => string,
): readonly { key: string; text: string }[] {
  if (status === undefined || editedFields.has(status.field)) return [];
  if (system && isSettledTone(statusToneOf(row, status))) return [];
  return [{ key: status.field, text: text(status) }];
}

function leadColorOf(
  theme: ReturnType<typeof useNativeTheme>,
  tone: NativeToneName | undefined,
  repeatsTitle: boolean,
): { color: string } | undefined {
  return tone === undefined || repeatsTitle ? undefined : { color: toneColors(theme, tone).text };
}

function MetaLine({
  parts,
  struck,
}: {
  readonly parts: readonly { key: string; text: string }[];
  readonly struck: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const shown = parts.filter((part) => part.text !== "");
  if (shown.length === 0) return null;
  return (
    <Text numberOfLines={1} style={[styles.meta, struck && styles.textStruck]}>
      {shown.map((part, index) => (
        <Text key={part.key}>
          {index > 0 ? " · " : ""}
          <Text>{part.text}</Text>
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
): { readonly tone: ReturnType<typeof statusToneOf>; readonly drawn: boolean } {
  const icon = useContext(ScreenIconContext);
  const system = isSystemLook(useNativeTheme());
  const roles = cardColumnRoles(props.columns);
  const tone = rowStatusTone(props.columns, row, roles.status, props.rowTone);
  return { tone, drawn: !system && (tone !== undefined || icon !== undefined) };
}

function StatusDot({ tone }: { readonly tone: NativeToneName }): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  return (
    <View
      testID="row-status-dot"
      style={[styles.statusDot, { backgroundColor: toneFill(theme, tone) }]}
    />
  );
}

function InitialsAvatar({ initials }: { readonly initials: string }): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  return (
    <View
      testID="row-avatar"
      style={[styles.tile, styles.tileRound, { backgroundColor: toneFill(theme, "muted") }]}
    >
      <Text style={styles.avatarText}>{initials}</Text>
    </View>
  );
}

function RowSymbol({ name }: { readonly name: string }): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  return (
    <View testID="row-symbol" style={styles.symbol}>
      <ControlSymbol name={name} size={SYMBOL_SIZE} color={theme.mutedForeground} />
    </View>
  );
}

function StatusTile({
  tone,
  checked,
}: {
  readonly tone: ReturnType<typeof statusToneOf>;
  readonly checked: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const { Symbol: SymbolControl } = useSystemControls();
  const icon = useContext(ScreenIconContext);
  const android = Platform.OS === "android";
  const fill = checked
    ? android
      ? theme.onSecondaryContainer
      : theme.primary
    : toneFill(theme, tone ?? "muted");
  return (
    <View
      testID={checked ? "row-checked" : "row-tile"}
      style={[
        styles.tile,
        Platform.OS === "android" && styles.tileRound,
        { backgroundColor: fill },
      ]}
    >
      {checked ? (
        <ControlSymbol
          name="check"
          size={22}
          color={android ? theme.secondaryContainer : theme.primaryForeground}
        />
      ) : icon !== undefined && SymbolControl !== undefined ? (
        <ControlSymbol name={icon} size={22} color="#ffffff" />
      ) : (
        <View style={styles.tileDot} />
      )}
    </View>
  );
}

// A time column that carries its own label ("Last active: 18.12., 12:25") reads as a text line, not as the short trailing time.
function trailingTimeOf<C extends ListColumnViewModel>(roles: {
  readonly time?: C | undefined;
}): C | undefined {
  return roles.time?.cardLabel === true ? undefined : roles.time;
}

function metaPartOf(
  row: ListRowViewModel,
  col: ListColumnViewModel,
  text: (col: ListColumnViewModel | undefined) => string,
): { key: string; text: string } {
  return {
    key: col.field,
    text:
      col.cardLabel === true && !isBareBoolean(row, col) && text(col) !== ""
        ? `${col.label}: ${text(col)}`
        : text(col),
  };
}

// A row that opens nothing has no other place for its long text, so its multiline columns stay paragraphs.
function splitMetaColumns<C extends ListColumnViewModel>({
  roles,
  editedFields,
  drawnSymbol,
  paragraphsAllowed,
  hasText,
}: {
  readonly roles: ReturnType<typeof cardColumnRoles<C>>;
  readonly editedFields: ReadonlySet<string>;
  /** The row draws the symbol column as its icon, so its text would say it twice. */
  readonly drawnSymbol: boolean;
  readonly paragraphsAllowed: boolean;
  readonly hasText: (col: C) => boolean;
}): { metaColumns: C[]; paragraphs: C[] } {
  const lineColumns = cardMetaLines(
    roles.meta.filter(
      (col) =>
        col !== trailingTimeOf(roles) &&
        !editedFields.has(col.field) &&
        !(drawnSymbol && col === roles.symbol),
    ),
  ).flat();
  const isParagraph = (col: C): boolean => paragraphsAllowed && col.multiline === true;
  return {
    metaColumns: lineColumns.filter((col) => !isParagraph(col)),
    paragraphs: lineColumns.filter(isParagraph).filter(hasText),
  };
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
  const leadText = leadSentenceOf(lead, row, text);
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
        leadColorOf(theme, leadTone, leadRepeatsTitle),
        look.muted ? styles.textMuted : undefined,
        look.struck ? styles.textStruck : undefined,
      ]}
    >
      {leadText}
    </Text>
  );
}

function RowText({
  columns,
  row,
  locale,
  hasTile,
  time,
  atEdge,
  opens,
  look,
  editedFields,
  dotTone,
  drawnSymbol,
}: {
  readonly dotTone: NativeToneName | undefined;
  readonly drawnSymbol: boolean;
  readonly columns: readonly ListColumnViewModel[];
  readonly row: ListRowViewModel;
  readonly locale: string | undefined;
  readonly hasTile: boolean;
  readonly time: string;
  readonly atEdge: boolean;
  readonly opens: boolean;
  readonly look: RowLook;
  /** Columns the row edits in place; their value stands at the right edge, not in the subtitle. */
  readonly editedFields: ReadonlySet<string>;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const system = isSystemLook(theme);
  const t = useTranslation();
  const roles = cardColumnRoles(columns);
  const text = (col: ListColumnViewModel | undefined): string =>
    col === undefined ? "" : cellText(row, col, locale, t);
  // One subtitle line like the system apps: every meta line is folded into it and cut off at the edge.
  // A row that opens nothing has no other place for its long text.
  const embeddedRows = useEmbeddedRows();
  const { metaColumns, paragraphs } = splitMetaColumns({
    roles,
    editedFields,
    drawnSymbol,
    paragraphsAllowed: embeddedRows || !opens,
    hasText: (col) => text(col) !== "",
  });
  const notePart = look.note === undefined ? [] : [{ key: "row-note", text: look.note }];
  // The system look states no normal state: "Active" on every row says nothing.
  const statusPart = statusPartOf(roles.status, row, editedFields, system, text);
  const dimmed = look.muted ? styles.textMuted : undefined;
  const struck = look.struck ? styles.textStruck : undefined;
  // Settings and Contacts set the title regular; bold marks an exception or a column the author emphasised.
  const regularTitle = system && dotTone === undefined && roles.title?.emphasis !== true;
  return (
    <View
      style={[
        styles.body,
        hasTile ? undefined : styles.bodyBare,
        atEdge ? styles.bodyAtEdge : undefined,
      ]}
    >
      <View style={styles.titleLine}>
        {dotTone === undefined ? null : <StatusDot tone={dotTone} />}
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
        {time === "" ? null : <Text style={styles.time}>{time}</Text>}
      </View>
      <RowLead
        lead={roles.lead}
        row={row}
        titleText={text(roles.title)}
        editedFields={editedFields}
        text={text}
        look={look}
      />
      <MetaLine
        parts={[
          ...notePart,
          ...statusPart,
          ...metaColumns.map((col) => metaPartOf(row, col, text)),
        ]}
        struck={look.struck}
      />
      {paragraphs.map((col) => (
        <Text key={col.field} style={[styles.paragraph, dimmed, struck]}>
          {text(col)}
        </Text>
      ))}
    </View>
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
        value: detailText(row, col, locale, t, nowMs) || EMPTY_VALUE_PLACEHOLDER,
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
  onToggle,
}: {
  readonly title: string;
  readonly expanded: boolean;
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
      style={styles.toggle}
      onPress={onToggle}
    >
      <Text style={styles.toggleText}>{expanded ? "▾" : "▸"}</Text>
    </Pressable>
  );
}

function leadingNodeOf(
  tile: ReturnType<typeof useRowTile> & {
    readonly initials: string;
    readonly symbol: string | undefined;
  },
  checked: boolean,
): ReactNode {
  if (tile.symbol !== undefined) return <RowSymbol name={tile.symbol} />;
  if (tile.initials !== "" && !checked) return <InitialsAvatar initials={tile.initials} />;
  return tile.drawn ? <StatusTile tone={tile.tone} checked={checked} /> : null;
}

function RowContent({
  props,
  row,
  locale,
  opens,
  selecting,
  tile,
  checked,
  look,
  editedFields,
  hasButton,
}: {
  readonly props: DataTableProps;
  readonly row: ListRowViewModel;
  readonly locale: string | undefined;
  readonly opens: boolean;
  readonly selecting: boolean;
  readonly tile: ReturnType<typeof useRowTile> & {
    readonly initials: string;
    readonly symbol: string | undefined;
  };
  readonly checked: boolean;
  readonly look: RowLook;
  readonly editedFields: ReadonlySet<string>;
  /** The row ends with a button, which takes the place of the chevron. */
  readonly hasButton: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const t = useTranslation();
  const roles = cardColumnRoles(props.columns);
  const trailingTime = trailingTimeOf(roles);
  const time = trailingTime === undefined ? "" : timeText(row, trailingTime, locale, t, Date.now());
  // A tap in select mode chooses the row and opens nothing.
  const hasChevron = opens && !selecting && !hasButton && Platform.OS !== "android";
  const dotTone =
    isSystemLook(useNativeTheme()) && isExceptionTone(tile.tone) ? tile.tone : undefined;
  const tileNode = leadingNodeOf(tile, checked);
  return (
    <>
      {look.muted && tileNode !== null ? (
        <View style={styles.tileMuted}>{tileNode}</View>
      ) : (
        tileNode
      )}
      <RowText
        columns={props.columns}
        row={row}
        locale={locale}
        hasTile={tile.drawn}
        time={time}
        atEdge={!hasChevron && !hasButton}
        opens={opens}
        look={look}
        editedFields={editedFields}
        dotTone={dotTone}
        drawnSymbol={tile.symbol !== undefined}
      />
      {hasChevron ? (
        <View style={styles.trailing}>
          <DisclosureChevron />
        </View>
      ) : null}
    </>
  );
}

// Undefined outside a navigation: the row keeps its menu there.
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

function useDetailPageOpener(
  props: DataTableProps,
  row: ListRowViewModel,
  title: string,
  opener: (() => void) | undefined,
): (() => void) | undefined {
  const t = useTranslation();
  const locale = useOptionalLocale();
  const openDetail = useContext(RowDetailContext);
  const menuActions = resolveRowActions(props).menuActions ?? [];
  if (openDetail === undefined) return undefined;
  return () =>
    openDetail({
      title,
      row,
      entries: detailEntriesOf(props, row, locale, t, Date.now()),
      actions: [
        ...(opener === undefined
          ? []
          : openerActionOf(props, menuActions, opener, t("kumiko.dashboard.list.open-row"))),
        ...menuActions,
      ],
    });
}

function useListRowParts(props: DataTableProps, row: ListRowViewModel) {
  const t = useTranslation();
  const locale = useOptionalLocale();
  const { menuActions, rowOpener } = resolveRowActions(props);
  const actions = useSingleFlightRowActions(offeredActions(menuActions, row));
  const title = rowTitleText(props.columns, row, locale, t);
  const opener = rowOpener(row);
  const openDetailPage = useDetailPageOpener(props, row, title, opener);
  const opensOwnPage = useContext(RowsOpenOwnPageContext);
  // Actions behind a row are reached on its detail page; the menu is only for lists outside a navigation.
  const detailOpener =
    actions.length > 0 ? ((opensOwnPage ? opener : undefined) ?? openDetailPage) : undefined;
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
  };
}

const noop = (): void => {};

function useRowSelectionState(
  row: ListRowViewModel,
  actionCount: number,
): {
  readonly selecting: boolean;
  readonly checked: boolean;
  /** Absent when the row cannot join a selection. */
  readonly toggle: (() => void) | undefined;
} {
  const selection = useContext(RowSelectionContext);
  if (selection === undefined || actionCount === 0) {
    return { selecting: false, checked: false, toggle: undefined };
  }
  return {
    selecting: selection.selecting,
    checked: selection.selectedIds.has(row.id),
    // iPhone rows join a selection only while "Select" is on; a long press there is not a selection start.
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

// Android has no hold menu (a long press starts the selection), so its "⋮" also sits on rows that open a detail page; it hides while selecting.
function showsRowMenu(hasDetailOpener: boolean, selecting: boolean): boolean {
  if (Platform.OS === "android") return !selecting;
  return !hasDetailOpener;
}

function RowTail({
  rowTestId,
  title,
  row,
  actions,
  button,
  hasDetailOpener,
  selecting,
  ruleAt,
  tileDrawn,
  hasCircle,
}: {
  readonly rowTestId: string;
  readonly title: string;
  readonly row: ListRowViewModel;
  readonly actions: readonly DataTableRowAction[];
  readonly button: DataTableRowAction | undefined;
  readonly hasDetailOpener: boolean;
  readonly selecting: boolean;
  readonly ruleAt: "top" | "bottom" | undefined;
  readonly tileDrawn: boolean;
  readonly hasCircle: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const system = isSystemLook(useNativeTheme());
  const tileWidth = system ? AVATAR_SIZE : TILE_SIZE;
  return (
    <>
      {button !== undefined && (
        <RowButton
          key={button.id}
          action={button}
          row={row}
          testId={`${rowTestId}-button-${button.id}`}
        />
      )}
      {actions.length > 0 && showsRowMenu(hasDetailOpener, selecting) && (
        <RowMenu title={title} row={row} actions={actions} testId={rowTestId} />
      )}
      {ruleAt === undefined ? null : (
        <View
          pointerEvents="none"
          testID="row-rule"
          style={[
            styles.rule,
            ruleAt === "top" ? styles.ruleAtTop : styles.ruleAtBottom,
            // The system separator runs to the cell's edge, under the chevron.
            system && { right: 0 },
            {
              left:
                ROW_INSET +
                (tileDrawn ? tileWidth + TEXT_GAP : 0) +
                (hasCircle ? CIRCLE_SIZE + ROW_INSET : 0),
            },
          ]}
        />
      )}
    </>
  );
}

// Android draws the line at the top of every row but the first: a line at the bottom of an early row can land under the next row's background and vanish.
function ruleSideOf(first: boolean, last: boolean): "top" | "bottom" | undefined {
  if (Platform.OS === "android") return first ? undefined : "top";
  return last ? undefined : "bottom";
}

function checkedRowTileOf(
  baseTile: ReturnType<typeof useRowTile>,
  avatarText: string | undefined,
  symbol: string | undefined,
  checked: boolean,
): {
  tile: ReturnType<typeof useRowTile> & { initials: string; symbol: string | undefined };
  checkedTile: boolean;
} {
  const initials =
    Platform.OS === "ios" && !baseTile.drawn && symbol === undefined
      ? initialsOf(avatarText ?? "")
      : "";
  // iPhone marks a chosen row with the circle at its left, Android with the check tile.
  const checkedTile = checked && Platform.OS === "android";
  const tile = {
    ...baseTile,
    initials,
    symbol,
    drawn: baseTile.drawn || checkedTile || initials !== "" || symbol !== undefined,
  };
  return { tile, checkedTile };
}

function avatarTextOf(
  columns: DataTableProps["columns"],
  row: ListRowViewModel,
  locale: string | undefined,
  t: Parameters<typeof cellText>[3],
): string | undefined {
  const column = cardColumnRoles(columns).avatar;
  return column === undefined ? undefined : cellText(row, column, locale, t);
}

// The symbol is the system look's alone: other looks keep their tile or initials.
function rowSymbolOf(
  columns: DataTableProps["columns"],
  row: ListRowViewModel,
  system: boolean,
): string | undefined {
  const column = cardColumnRoles(columns).symbol;
  if (!system || column === undefined) return undefined;
  const value = row.values[column.field];
  return typeof value === "string" ? column.cardSymbol?.[value] : undefined;
}

// A plain list on the page ground reads as Mail's: each row is a white cell across the full width.
function useWhiteCellBackground(): { backgroundColor: string } | undefined {
  const theme = useNativeTheme();
  const inset = useInsetList();
  const embedded = useEmbeddedRows();
  return isSystemLook(theme) && !inset && !embedded ? { backgroundColor: theme.card } : undefined;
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
  const t = useTranslation();
  const { locale, actions, title, detailOpener, open, preview } = useListRowParts(props, row);
  const expansion = resolveRowExpansion(props);
  const expanded = props.expandedRowIds?.has(row.id) === true;
  const baseTile = useRowTile(props, row);
  const { selecting, checked, toggle } = useRowSelectionState(row, actions.length);
  const system = isSystemLook(theme);
  const cellBackground = useWhiteCellBackground();
  const avatarText = system ? avatarTextOf(props.columns, row, locale, t) : title;
  const { tile, checkedTile } = checkedRowTileOf(
    baseTile,
    avatarText,
    rowSymbolOf(props.columns, row, system),
    checked,
  );
  const hasCircle = selecting && Platform.OS === "ios" && toggle !== undefined;
  const look = rowLookOf(props, row);
  const editors = cellEditorsOf(props, row);
  const editedFields = new Set(editors.map((entry) => entry.field));
  const button = rowButtonOf(actions, selecting);
  const content = (
    <RowContent
      props={props}
      row={row}
      locale={locale}
      opens={open !== undefined}
      selecting={selecting}
      tile={tile}
      checked={checkedTile}
      look={look}
      editedFields={editedFields}
      hasButton={button !== undefined}
    />
  );
  // The menu, button and toggle sit beside the opener, not inside it, so their taps never reach onRowClick.
  return (
    <View>
      <RowSwipe row={row} actions={actions} suspended={selecting} rowTitle={title}>
        <View
          testID={rowTestId}
          style={[
            styles.row,
            cellBackground,
            look.fillTone !== undefined && {
              backgroundColor: toneColors(theme, look.fillTone).surface,
            },
            checked && styles.rowSelected,
            checked && Platform.OS === "android" && { backgroundColor: theme.secondaryContainer },
          ]}
        >
          {hasCircle && <SelectCircle checked={checked} />}
          {expansion !== undefined && (
            <ExpansionToggle
              title={title}
              expanded={expanded}
              testId={`${rowTestId}-toggle`}
              onToggle={() => expansion.onToggleRowExpanded(row.id)}
            />
          )}
          <RowBody
            testID={`${rowTestId}-open`}
            open={open}
            toggle={toggle}
            selecting={selecting}
            row={row}
            actions={detailOpener === undefined ? [] : actions}
            preview={preview}
          >
            {content}
          </RowBody>
          <RowCellEditors editors={editors} locked={selecting} rowTestId={rowTestId} />
          <RowTail
            rowTestId={rowTestId}
            title={title}
            row={row}
            actions={actions}
            button={button}
            hasDetailOpener={detailOpener !== undefined}
            selecting={selecting}
            ruleAt={ruleSideOf(first, last)}
            tileDrawn={tile.drawn}
            hasCircle={hasCircle}
          />
        </View>
      </RowSwipe>
      {expansion !== undefined && expanded && (
        <View testID={`${rowTestId}-expansion`} style={styles.expansion}>
          {expansion.renderExpandedRow(row)}
        </View>
      )}
    </View>
  );
}
