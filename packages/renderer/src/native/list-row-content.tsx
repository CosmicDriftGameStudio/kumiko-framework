import { cardColumnRoles, cardMetaLines } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useContext } from "react";
import { Platform, Text, View } from "react-native";
import { useArrange } from "../app/arrange-context.tsx";
import type { ListColumnViewModel, ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { DataTableProps } from "../primitives.tsx";
import { statusToneForOptionTone } from "../status-tone.ts";
import {
  cellText,
  isBareBoolean,
  rowStatusTone,
  statusToneOf,
  timeText,
} from "./data-table-text.ts";
import { InlineRowsContext, useEmbeddedRows } from "./embedded-rows-context.ts";
import { rowStyles, SYMBOL_SIZE } from "./list-row-styles.ts";
import { shownValueOf, stringValueOf } from "./row-detail-content.ts";
import { initialsOf } from "./row-initials.ts";
import { ScreenIconContext } from "./screen-icon-context.ts";
import { useSystemControls } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { ControlSymbol, DisclosureChevron } from "./system-symbol.tsx";
import { useNativeTheme, useThemedStyles } from "./theme.tsx";
import { breakableTitle, isEmailText, titleLines } from "./title-lines.ts";
import {
  isExceptionTone,
  isSettledTone,
  type NativeToneName,
  toneColors,
  toneNameOf,
} from "./tone-colors.ts";
import { toneFill } from "./tone-fill.ts";

/** How a row reads: done rows step back, cancelled ones are struck through, filled ones carry their tone. */
export function rowLookOf(props: DataTableProps, row: ListRowViewModel) {
  const struck = props.rowStruck?.(row) === true;
  const declared = props.rowFill?.(row) === true ? props.rowTone?.(row) : undefined;
  return {
    struck,
    note: props.rowNote?.(row),
    muted: struck || props.rowMuted?.(row) === true,
    fillTone: declared === undefined ? undefined : statusToneForOptionTone(declared),
  };
}

export type RowLook = ReturnType<typeof rowLookOf>;

// A tone on a line that only restates the title is noise: the row's dot already marks the exception.
function repeatsTitle(lead: string, title: string): boolean {
  const normalizedTitle = title.trim().toLowerCase();
  return normalizedTitle !== "" && lead.trim().toLowerCase().startsWith(normalizedTitle);
}

const WORD_BREAK = /[\s.,;:!?()\-/"']+/;

/** "House" is not said by "Warehouse": only whole words count. */
function containsWords(title: string, value: string): boolean {
  const wordsOf = (text: string): string => ` ${text.split(WORD_BREAK).filter(Boolean).join(" ")} `;
  return wordsOf(title).includes(wordsOf(value));
}

// An address takes a line of its own: wrapped, it would break at a dot and push the rest to a different place in every row.
function separatorAfter(text: string): string {
  return isEmailText(text) ? "\n" : " · ";
}

// Two lines cut the last value off, and in a failing row that is the reason.
const META_LINES = 3;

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
    <Text numberOfLines={META_LINES} style={[styles.meta, struck && styles.textStruck]}>
      {shown.map((part, index) => (
        <Text key={part.key}>
          {index === 0 ? "" : separatorAfter(shown[index - 1]?.text ?? "")}
          <Text style={part.strong === true && !muted ? styles.metaStrong : undefined}>
            {part.text}
          </Text>
        </Text>
      ))}
    </Text>
  );
}

// Only a status tone or a person gives a row a tile: the screen's symbol alone would be the same on every row.
// The system look draws no tile at all: the status is a dot before the title.
export function useRowTile(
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
  const drawnByStatus = !system && tone !== undefined;
  // The symbol is the system look's alone: other looks keep their tile or initials.
  const symbolValue = system && roles.symbol ? row.values[roles.symbol.field] : undefined;
  const symbol =
    typeof symbolValue === "string" ? roles.symbol?.cardSymbol?.[symbolValue] : undefined;
  const person = roles.avatar ? cellText(row, roles.avatar, locale, t) : "";
  let initials = "";
  if (Platform.OS === "android") {
    initials = initialsOf(person);
  } else if (Platform.OS === "ios" && !drawnByStatus && symbol === undefined) {
    if (system) initials = initialsOf(person);
    else if (icon === undefined) initials = initialsOf(title);
  }
  // iPhone marks a chosen row with the circle at its left, Android with the check tile.
  const checkedTile = checked && Platform.OS === "android";
  const drawn = drawnByStatus || checkedTile || initials !== "" || symbol !== undefined;
  // A row without a state keeps the tile's room, so all titles of the list start at one edge.
  const holdsTileColumn =
    drawn ||
    (!system &&
      props.rows.some(
        (other) => rowStatusTone(props.columns, other, roles.status, props.rowTone) !== undefined,
      ));
  return {
    tone,
    symbol,
    initials,
    checked: checkedTile,
    drawn,
    holdsTileColumn,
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
  if (!tile.drawn) {
    return tile.holdsTileColumn ? (
      <View key="slot" testID="row-tile-slot" style={styles.tileSlot} />
    ) : null;
  }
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
  const t = useTranslation();
  // The card's leading image is not drawn.
  const lead = roleLead !== undefined && editedFields.has(roleLead.field) ? undefined : roleLead;
  // The phone card shows the hint's short sentence when the column has one.
  const leadText = shownValueOf(t, row, lead?.hint?.narrowField) || text(lead).trim();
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

// One subtitle like the system apps: every meta line is folded into it, cut off after two lines.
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

function RowTitleLine({
  title,
  regular,
  dotTone,
  countLabel,
  time,
  look,
}: {
  readonly title: string;
  readonly regular: boolean;
  readonly dotTone: NativeToneName | undefined;
  readonly countLabel: string;
  readonly time: string;
  readonly look: RowLook;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  return (
    <View style={styles.titleLine}>
      {dotTone === undefined ? null : (
        <View
          testID="row-status-dot"
          style={[styles.statusDot, { backgroundColor: toneFill(theme, dotTone) }]}
        />
      )}
      <Text
        numberOfLines={titleLines(title)}
        style={[
          styles.title,
          regular ? styles.titleRegular : undefined,
          styles.titleText,
          look.muted ? styles.textMuted : undefined,
          look.struck ? styles.textStruck : undefined,
        ]}
      >
        {breakableTitle(title)}
      </Text>
      {countLabel === "" ? null : (
        <Text numberOfLines={1} style={styles.count}>
          {countLabel}
        </Text>
      )}
      {time === "" ? null : <Text style={styles.time}>{time}</Text>}
    </View>
  );
}

/** A row inside a card of its parent: dot, name, status word, chevron. */
export function CompactRowContent({
  props,
  row,
  locale,
  tone,
  look,
  opens,
  fits,
}: {
  readonly props: DataTableProps;
  readonly row: ListRowViewModel;
  readonly locale: string | undefined;
  readonly tone: NativeToneName | undefined;
  readonly look: RowLook;
  readonly opens: boolean;
  /** Takes the width of its content, so what stands beside it can give way to the next line. */
  readonly fits: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const { title, status } = cardColumnRoles(props.columns);
  const inline = useContext(InlineRowsContext);
  const summary = shownValueOf(t, row, props.phoneRow?.summaryField);
  const statusText =
    summary !== "" || status === undefined ? summary : cellText(row, status, locale, t);
  const name = title === undefined ? "" : cellText(row, title, locale, t);
  // Between the rows of the list only a disturbance is worth a word; the dot says the rest.
  const statusWord = inline && !(tone !== undefined && isExceptionTone(tone)) ? "" : statusText;
  return (
    <View
      style={[
        styles.compact,
        ...(fits ? [styles.fitsContent, styles.besideButton] : [styles.compactFill]),
      ]}
    >
      {tone === undefined ? null : (
        <View
          testID="row-status-dot"
          style={[styles.statusDot, { backgroundColor: toneFill(theme, tone) }]}
        />
      )}
      <Text
        numberOfLines={titleLines(name)}
        style={[
          styles.title,
          inline && styles.titleRegular,
          styles.compactTitle,
          look.muted && styles.textMuted,
          look.struck && styles.textStruck,
        ]}
      >
        {name}
      </Text>
      {statusWord === "" ? null : (
        <Text
          numberOfLines={1}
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

export function RowContent({
  props,
  row,
  locale,
  opens,
  selecting,
  tile,
  look,
  editedFields,
  hasEndControl,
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
  /** A control beside the text takes the place of the chevron. */
  readonly hasEndControl: boolean;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  const theme = useNativeTheme();
  const system = isSystemLook(theme);
  const t = useTranslation();
  const arranged = useArrange() !== undefined;
  const embeddedRows = useEmbeddedRows();
  const tileNode = useTileNode(tile);
  const roles = cardColumnRoles(props.columns);
  const text = (col: ListColumnViewModel | undefined): string =>
    col === undefined ? "" : cellText(row, col, locale, t);
  const trailingTime = trailingTimeOf(roles);
  const time = trailingTime === undefined ? "" : timeText(row, trailingTime, locale, t, Date.now());
  // A tap in select mode chooses the row and opens nothing.
  // Android's rows have none, except where the rows beside it end with a toggle.
  const hasChevron =
    opens && !selecting && !hasEndControl && (Platform.OS !== "android" || arranged);
  const dotTone = system && isExceptionTone(tile.tone) ? tile.tone : undefined;
  const { parts, paragraphs } = subtitleOf({
    row,
    meta: roles.meta.filter(
      (col) =>
        col !== trailingTime &&
        !editedFields.has(col.field) &&
        // The symbol column is the row's icon, or the title already says it: its text would repeat.
        !(
          col === roles.symbol &&
          (tile.symbol !== undefined || containsWords(text(roles.title), text(col)))
        ),
    ),
    status: shownStatusOf(row, roles.status, system, editedFields),
    statusDetail: shownValueOf(t, row, roles.status?.badgeDetailField),
    note: look.note,
    keepsParagraphs: embeddedRows || !opens,
    text,
  });
  const summaryField = props.phoneRow?.summaryField;
  const summary = shownValueOf(t, row, summaryField);
  const countLabel = shownValueOf(t, row, props.phoneRow?.countLabelField);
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
          tile.holdsTileColumn ? undefined : styles.bodyBare,
          !hasChevron && !hasEndControl ? styles.bodyAtEdge : undefined,
        ]}
      >
        <RowTitleLine
          title={text(roles.title)}
          regular={regularTitle}
          dotTone={dotTone}
          countLabel={countLabel}
          time={time}
          look={look}
        />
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
            numberOfLines={2}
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
