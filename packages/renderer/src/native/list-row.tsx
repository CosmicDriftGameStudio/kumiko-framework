import { type ReactNode, useContext, useMemo } from "react";
import { Platform, Pressable, type StyleProp, View, type ViewStyle } from "react-native";
import { useArrange } from "../app/arrange-context.tsx";
import { resolveRowActions, resolveRowExpansion } from "../app/data-table-model.ts";
import { useOptionalNav } from "../app/nav.tsx";
import type { ListRowViewModel } from "../headless/index.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { DataTableProps, DataTableRowAction } from "../primitives.tsx";
import { useArrangeBoard, useArrangeRowRef } from "./arrange-board.tsx";
import {
  ArrangeHandle,
  ArrangeModeContext,
  ArrangeSlotUnder,
  INNER_RULE_INSET,
} from "./arrange-rows.tsx";
import { rowTitleText } from "./data-table-text.ts";
import { useInsetList } from "./detail-section-context.ts";
import {
  EmbeddedRowsContext,
  InlineRowsContext,
  RelatedCardContext,
  useEmbeddedRows,
} from "./embedded-rows-context.ts";
import {
  CompactRowContent,
  RowContent,
  type RowLook,
  rowLookOf,
  useRowTile,
} from "./list-row-content.tsx";
import {
  AVATAR_SIZE,
  CIRCLE_SIZE,
  DOT_SIZE,
  ROW_INSET,
  rowStyles,
  TEXT_GAP,
  TILE_SIZE,
} from "./list-row-styles.ts";
import { offeredActions } from "./row-actions.ts";
import { RowButton, rowButtonOf, useSingleFlightRowActions } from "./row-button.tsx";
import { cellEditorsOf, RowCellEditors } from "./row-cell-editor.tsx";
import { detailEntriesOf, rowDetailOf, rowPreviewOf } from "./row-detail-content.ts";
import {
  ExpandedParentContext,
  RowDetailContext,
  RowsOpenOwnPageContext,
} from "./row-detail-store.ts";
import { RowMenu } from "./row-menu.tsx";
import { RowOpener } from "./row-opener.tsx";
import { RowSelectionContext } from "./row-selection.ts";
import { RowSwipe } from "./row-swipe.tsx";
import { type SystemMenuPreview, useSystemControls } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { useSheetStack } from "./system-sheet.tsx";
import { ControlSymbol } from "./system-symbol.tsx";
import { useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneColors } from "./tone-colors.ts";

/** False where the row says it has no sub-rows; without a count every row may have some. */
export function hasSubRows(row: ListRowViewModel, phoneRow: DataTableProps["phoneRow"]): boolean {
  const count = phoneRow?.countField === undefined ? undefined : row.values[phoneRow.countField];
  return Number(count ?? Number.NaN) !== 0;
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
  const sorting = useContext(ArrangeModeContext);
  const inline = useContext(InlineRowsContext);
  // Undefined outside a navigation: the row keeps its menu there.
  const openDetailPage =
    openDetail &&
    (() =>
      openDetail(
        rowDetailOf({
          props,
          row,
          title,
          text: { locale, t },
          origin: { nav, sheets },
          menuActions: menuActions ?? [],
          opener,
          subRows: expandsOnPage
            ? { content: () => expansion.renderExpandedRow(row), openDetail, arrange }
            : undefined,
          // Only in the card is the parent's page the one underneath.
          parent: { title: expandedParent, isBelow: inCard && !inline },
        }),
      ));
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
    sorting,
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
  fits,
  aboveButton,
  children,
}: {
  readonly fits: boolean;
  readonly aboveButton: boolean;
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
  const openerStyle = [styles.opener, (embedded || !opens) && styles.openerEmbedded];
  const lineStyle = [fits && styles.fitsContent, aboveButton && styles.aboveButton];
  if (!opens) {
    return <View style={[openerStyle, lineStyle]}>{children}</View>;
  }
  return (
    <RowOpener
      testID={testID}
      style={openerStyle}
      lineStyle={lineStyle}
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

function textInsetOf(tileDrawn: boolean, system: boolean): number {
  return ROW_INSET + (tileDrawn ? (system ? AVATAR_SIZE : TILE_SIZE) + TEXT_GAP : 0);
}

/** A button under or beside a row starts where the row's text starts. */
function buttonInsetOf(
  tile: ReturnType<typeof useRowTile>,
  { inCard, inline, system }: { inCard: boolean; inline: boolean; system: boolean },
): number {
  if (!inCard) return textInsetOf(tile.holdsTileColumn, system);
  return ROW_INSET + (tile.tone === undefined || inline ? 0 : DOT_SIZE + 8);
}

function RowButtonSlot({
  button,
  row,
  rowTestId,
  below,
  inset,
}: {
  readonly button: DataTableRowAction;
  readonly row: ListRowViewModel;
  readonly rowTestId: string;
  readonly below: boolean;
  readonly inset: number;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  return (
    <View
      style={[
        below ? styles.buttonBelow : styles.buttonFits,
        // The button brings 8 of its own left padding.
        { paddingLeft: inset - 8 },
      ]}
    >
      <RowButton
        key={button.id}
        action={button}
        row={row}
        testId={`${rowTestId}-button-${button.id}`}
      />
    </View>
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
        { left: textInsetOf(tileDrawn, system) + circleSpace },
        inCard && (Platform.OS === "android" ? { left: 0 } : { right: ROW_INSET }),
        left !== undefined && { left },
      ]}
    />
  );
}

type RowExpansion = NonNullable<ReturnType<typeof useListRowParts>["expansion"]>;

/** Which of a row's controls, lines and opened content it draws. */
function rowLayoutOf({
  props,
  row,
  parts,
  selecting,
  first,
  last,
}: {
  readonly props: DataTableProps;
  readonly row: ListRowViewModel;
  readonly parts: ReturnType<typeof useListRowParts>;
  readonly selecting: boolean;
  readonly first: boolean;
  readonly last: boolean;
}) {
  const { actions, detailOpener, expansion, expandsOnPage, inCard, inline, arranged, sorting } =
    parts;
  const android = Platform.OS === "android";
  // Android has no hold menu (a long press starts the selection), so its "⋮" also sits on rows that open a detail page; it hides while selecting.
  const expandable = !arranged || hasSubRows(row, props.phoneRow);
  const toggledExpansion = expandable ? expansion : undefined;
  // While sorting the handle needs the room, and the button would shorten the state beside the name.
  const offeredButton = rowButtonOf(actions, selecting || sorting);
  const buttonIsOnlyAction = offeredButton !== undefined && actions.length === 1;
  // An arranged row has its handle and its toggle already, the actions wait on its page.
  const showsRowMenu =
    android && !inCard && !arranged
      ? !selecting && !buttonIsOnlyAction
      : detailOpener === undefined;
  // A row that opens something already gives up width for its toggle, so its button waits below the opened content.
  const button = toggledExpansion === undefined && !expandsOnPage ? offeredButton : undefined;
  const openedExpansion = props.expandedRowIds?.has(row.id) === true ? toggledExpansion : undefined;
  const opensInline = arranged && openedExpansion !== undefined;
  // Android draws the line at the top of every row but the first: a line at the bottom of an early row can land under the next row's background and vanish.
  const ruled = android ? inline || !first : !last || opensInline;
  const ruleLeft = inline ? INNER_RULE_INSET : arranged && !inCard ? ROW_INSET : undefined;
  return {
    offeredButton,
    button,
    // Sub-rows in a card wrap the button only when it does not fit; every other row always puts it below.
    buttonFits: button !== undefined && inCard,
    buttonBelow: button !== undefined && !inCard,
    showsRowMenu,
    toggledExpansion,
    openedExpansion,
    endsWithToggle: arranged && toggledExpansion !== undefined,
    ruled,
    ruleLeft,
  };
}

function rowLineStyle(
  styles: ReturnType<(typeof rowStyles)["create"]>,
  theme: ReturnType<typeof useNativeTheme>,
  state: {
    readonly chevronInLine: boolean;
    readonly onPageGround: boolean;
    readonly fillTone: RowLook["fillTone"];
    readonly checked: boolean;
  },
): StyleProp<ViewStyle> {
  return [
    styles.row,
    state.chevronInLine && styles.chevronInLine,
    state.onPageGround ? { backgroundColor: theme.card } : undefined,
    state.fillTone !== undefined && {
      backgroundColor: toneColors(theme, state.fillTone).surface,
    },
    state.checked && styles.rowSelected,
    state.checked && Platform.OS === "android" && { backgroundColor: theme.secondaryContainer },
  ];
}

/** What an expanded row opens under itself. */
function ExpandedRowContent({
  row,
  rowTestId,
  title,
  arranged,
  inCard,
  expansion,
  offeredButton,
}: {
  readonly row: ListRowViewModel;
  readonly rowTestId: string;
  readonly title: string;
  readonly arranged: boolean;
  readonly inCard: boolean;
  readonly expansion: RowExpansion;
  readonly offeredButton: DataTableRowAction | undefined;
}): ReactNode {
  const styles = useThemedStyles(rowStyles);
  return (
    <View
      testID={`${rowTestId}-expansion`}
      style={arranged ? styles.expansionArranged : styles.expansion}
    >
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
  const rowTestId = `row-${row.id}`;
  const parts = useListRowParts(props, row);
  const { locale, actions, title, detailOpener, open, preview, inCard, inline, arranged } = parts;
  const lineRef = useArrangeRowRef(row.id);
  const expanded = props.expandedRowIds?.has(row.id) === true;
  const { selecting, checked, toggle } = useRowSelectionState(row, actions.length);
  const tile = useRowTile(props, row, checked, title, locale);
  const system = isSystemLook(theme);
  const inset = useInsetList();
  const embedded = useEmbeddedRows();
  // A plain list on the page ground reads as Mail's: each row is a white cell across the full width.
  const onPageGround = system && !inset && !embedded;
  const hasCircle = selecting && Platform.OS === "ios" && toggle !== undefined;
  const look = rowLookOf(props, row);
  const editors = cellEditorsOf(props, row);
  const {
    offeredButton,
    button,
    buttonFits,
    buttonBelow,
    showsRowMenu,
    toggledExpansion,
    openedExpansion,
    endsWithToggle,
    ruled,
    ruleLeft,
  } = rowLayoutOf({ props, row, parts, selecting, first, last });
  const contentOf = (floating: boolean): ReactNode =>
    inCard ? (
      <CompactRowContent
        props={props}
        row={row}
        locale={locale}
        tone={tile.tone}
        look={look}
        opens={open !== undefined && !selecting && !floating && button === undefined}
        fits={buttonFits && !floating}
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
        hasEndControl={endsWithToggle || floating}
      />
    );
  const toggleNode = toggledExpansion !== undefined && (
    <ExpansionToggle
      title={title}
      expanded={expanded}
      testId={`${rowTestId}-toggle`}
      atEnd={arranged}
      onToggle={() => toggledExpansion.onToggleRowExpanded(row.id)}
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
            rowLineStyle(styles, theme, {
              chevronInLine: arranged && (!inCard || inline) && !endsWithToggle,
              onPageGround,
              fillTone: look.fillTone,
              checked,
            }),
            button !== undefined && styles.rowWraps,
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
            fits={buttonFits}
            aboveButton={buttonBelow}
          >
            {contentOf(false)}
          </RowBody>
          {arranged && toggleNode}
          <RowCellEditors editors={editors} locked={selecting} rowTestId={rowTestId} />
          {actions.length > 0 && showsRowMenu && (
            <RowMenu title={title} row={row} actions={actions} testId={rowTestId} />
          )}
          {button !== undefined && (
            <RowButtonSlot
              button={button}
              row={row}
              rowTestId={rowTestId}
              below={buttonBelow}
              inset={buttonInsetOf(tile, { inCard, inline, system })}
            />
          )}
          {ruled && (
            <RowRule
              tileDrawn={tile.holdsTileColumn && !inCard}
              hasCircle={hasCircle}
              inCard={inCard}
              left={ruleLeft}
            />
          )}
        </View>
      </RowSwipe>
      {arranged && <ArrangeSlotUnder rowId={row.id} />}
      {openedExpansion !== undefined && (
        <ExpandedRowContent
          row={row}
          rowTestId={rowTestId}
          title={title}
          arranged={arranged}
          inCard={inCard}
          expansion={openedExpansion}
          offeredButton={offeredButton}
        />
      )}
    </View>
  );
}
