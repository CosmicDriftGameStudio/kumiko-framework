import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  SectionList,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { pluralKey } from "../headless/plural-key.ts";
import { useViewColumns } from "../hooks/use-view-columns.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { DataTableProps } from "../primitives.tsx";
import { useCollapsingTitle } from "./collapsing-title.tsx";
import type { Translate } from "./data-table-text.ts";
import { useInsetList } from "./detail-section-context.ts";
import { EmbeddedRows } from "./embedded-rows.tsx";
import { useEmbeddedRows } from "./embedded-rows-context.ts";
import { EmptyStateLayout } from "./empty-state.tsx";
import { FAB_CLEARANCE } from "./fab.tsx";
import type { HeaderButtonSpec, HeaderSelectionSpec } from "./header-bridge.ts";
import { useKeptLargeTitle } from "./kept-large-title.ts";
import { isRenderedNode } from "./layout-helpers.tsx";
import { CardSlice, rowEdgeOf } from "./list-card.tsx";
import { hasListControls, ListChipFacets, ListControlButtons } from "./list-controls.tsx";
import { hasParamFilters, pageFacetsOf } from "./list-controls-model.ts";
import { FilterSheet } from "./list-filter-sheet.tsx";
import { ListFrame } from "./list-frame.tsx";
import {
  type CreateAction,
  createButtonSpec,
  searchSpecOf,
  searchTextOf,
  splitCreateAction,
  splitMenuActions,
} from "./list-header.tsx";
import { listHeaderButtonsOf } from "./list-header-menus.ts";
import { ListLetterHeader } from "./list-letter-header.tsx";
import {
  isSortedAscendingByTitle,
  type LetterSection,
  letterSectionsOf,
  MIN_ROWS_FOR_LETTER_SECTIONS,
} from "./list-letter-sections.ts";
import { needsPager, PagerFooter } from "./list-pager.tsx";
import { ListRow } from "./list-row.tsx";
import { ListSectionHeader, ListSectionMore, sectionsOf } from "./list-sections.tsx";
import { cardEdgeStyle, fontFamilyStyle, radiusScale } from "./palette.ts";
import { useReportRowFailure } from "./row-actions.ts";
import { RowHidingContext, useRowHiding } from "./row-hiding.ts";
import { headerSelectionOf, type SelectionBarModel, useListSelection } from "./row-selection.ts";
import { ScreenHeaderContext, type ScreenHeaderControl } from "./screen-header.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { useSearchCapsuleInset } from "./search-capsule-inset.ts";
import { SELECTION_TOOLBAR_SPACE } from "./selection-toolbar.tsx";
import { useSystemControls } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const tableStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    list: { flex: 1, backgroundColor: colors.background },
    inset: {
      marginHorizontal: 16,
      marginTop: 20,
      marginBottom: 32,
      backgroundColor: colors.card,
      borderRadius: radiusScale(colors.radius).xl + 6,
      ...cardEdgeStyle(colors),
      overflow: "hidden",
    },
    // The slices carry the side margins and the card colour, so the large title above them stays on the page.
    // Padding, not margin: a scroll view leaves the content's bottom margin out of its scroll range.
    sliced: { paddingBottom: 32 },
    belowFab: { paddingBottom: FAB_CLEARANCE },
    aboveToolbar: { paddingBottom: SELECTION_TOOLBAR_SPACE },
    headerSlot: { marginHorizontal: 16, marginTop: 12, marginBottom: 12, gap: 12 },
    toolbar: { padding: 12, gap: 8 },
    toolbarHead: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    toolbarEnd: {
      marginLeft: "auto",
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 8,
    },
    toolbarTitle: { fontSize: 15, fontWeight: "600", color: colors.foreground, ...font },
    note: { fontSize: 13, color: colors.mutedForeground, textAlign: "center", ...font },
  });
});

function ListToolbar({
  title,
  start,
  end,
}: {
  readonly title: ReactNode;
  readonly start: ReactNode;
  readonly end: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(tableStyles);
  return (
    <View style={styles.toolbar}>
      <View style={styles.toolbarHead}>
        {typeof title === "string" ? <Text style={styles.toolbarTitle}>{title}</Text> : title}
        <View style={styles.toolbarEnd}>{end}</View>
      </View>
      {/* Its own full-width line: a search field inside a row would collapse to its padding. */}
      {start === undefined ? null : <View>{start}</View>}
    </View>
  );
}

function ListFooter({ props }: { readonly props: DataTableProps }): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  const locale = useOptionalLocale();
  const { pager, onReachEnd, loadingMore, hasMore } = props;
  return (
    <>
      {loadingMore === true && <ActivityIndicator />}
      {onReachEnd !== undefined && hasMore === false && (
        <Text style={styles.note}>{t("kumiko.list.end-of-list")}</Text>
      )}
      {pager !== undefined && needsPager(pager) && (
        <PagerFooter pager={pager} t={t} locale={locale} />
      )}
    </>
  );
}

function useSelectionHeaderTitle(
  screenHeader: ScreenHeaderControl | undefined,
  iosSelectBar: SelectionBarModel | undefined,
  headerTitle: string | undefined,
): void {
  const t = useTranslation();
  const selectingTitle =
    iosSelectBar === undefined
      ? undefined
      : t(pluralKey("kumiko.list.selection.count", iosSelectBar.count), {
          count: iosSelectBar.count,
        });
  useEffect(() => {
    if (screenHeader?.setTitle === undefined || selectingTitle === undefined) return;
    screenHeader.setTitle(selectingTitle, "small");
    return () => {
      if (headerTitle !== undefined) screenHeader.setTitle?.(headerTitle);
    };
  }, [screenHeader, selectingTitle, headerTitle]);
}

// Android reaches the create action through its floating button, and the selection replaces the bar.
function headerButtonsOf({
  iosSelectBar,
  create,
  listButtons,
  t,
  reportFailure,
}: {
  readonly iosSelectBar: SelectionBarModel | undefined;
  readonly create: CreateAction | undefined;
  readonly listButtons: readonly HeaderButtonSpec[];
  readonly t: Translate;
  readonly reportFailure: (error: unknown) => void;
}): readonly HeaderButtonSpec[] {
  if (iosSelectBar !== undefined) {
    return [
      {
        key: "done",
        label: t("kumiko.actions.done"),
        symbol: "checkmark",
        emphasis: "prominent",
        onPress: iosSelectBar.onEnd,
      },
    ];
  }
  const createButton =
    create === undefined || Platform.OS === "android"
      ? []
      : [createButtonSpec(create, reportFailure)];
  return [...createButton, ...listButtons];
}

function hasListToolbarControls(
  props: DataTableProps,
  menuActions: ReturnType<typeof splitMenuActions>["menuActions"],
  ownsHeader: boolean,
): boolean {
  return ownsHeader
    ? pageFacetsOf(props).length > 0 || hasParamFilters(props)
    : hasListControls(props, menuActions);
}

function hasOwnToolbarChrome(args: {
  readonly title: DataTableProps["toolbarTitle"];
  readonly hasSearch: boolean;
  readonly toolbarStart: ReactNode;
  readonly hasEnd: boolean;
}): boolean {
  return (
    args.title !== undefined || (!args.hasSearch && args.toolbarStart !== undefined) || args.hasEnd
  );
}

function useHeaderFilterSheet(
  props: DataTableProps,
  ownsHeader: boolean,
): { readonly sheet: ReactNode; readonly openSheet: () => void } {
  const [open, setOpen] = useState(false);
  return {
    sheet: open && ownsHeader ? <FilterSheet props={props} onClose={() => setOpen(false)} /> : null,
    openSheet: () => setOpen(true),
  };
}

// Only the list that is the screen itself takes over the navigation header; a list inside a form keeps its toolbar.
// The menu label titles the bar, the list's own title comes from another key and often differs; a list that is the screen body owns the header on the iPhone system look regardless.
function useNamesScreen(props: DataTableProps, headerTitle: string | undefined): boolean {
  const isScreenBody = isSystemLook(useNativeTheme()) && props.screenPadding === true;
  return headerTitle !== undefined && (props.toolbarTitle === headerTitle || isScreenBody);
}

function useScreenListHeader(
  props: DataTableProps,
  selection: {
    readonly spec: HeaderSelectionSpec | undefined;
    /** iPhone select mode: the bar whose count titles the page and whose end is the "Done" button. */
    readonly bar: SelectionBarModel | undefined;
    readonly start: (() => void) | undefined;
  },
): {
  readonly toolbarTitle: DataTableProps["toolbarTitle"];
  readonly end: ReactNode;
  readonly hasToolbar: boolean;
  /** Whether anything but the chip facets wants the toolbar card. */
  readonly hasToolbarBesidesChips: boolean;
  readonly startInList: ReactNode;
  readonly searchText: string;
  /** The header carries a search, which on the iPhone floats over the bottom of the list. */
  readonly hasSearch: boolean;
  readonly create: CreateAction | undefined;
  /** The toolbar's other actions, moved into the "more" menu while the list owns the header. */
  readonly menuActions: ReturnType<typeof splitMenuActions>["menuActions"];
  /** The navigation header is this list's: it holds the selection bar and the create action. */
  readonly ownsHeader: boolean;
  /** The filter sheet the header's filter button opens; null while closed or when the toolbar has its own button. */
  readonly filterSheet: ReactNode;
} {
  const t = useTranslation();
  const { sfSymbolFor } = useSystemControls();
  const { spec: selecting, bar, start: startSelect } = selection;
  const headerTitle = useContext(ScreenTitleContext);
  const header = useContext(ScreenHeaderContext);
  const { toolbarStart, toolbarEnd } = props;
  const namesScreen = useNamesScreen(props, headerTitle);
  const screenHeader = namesScreen ? header : undefined;
  // The header already names the screen.
  const toolbarTitle = namesScreen ? undefined : props.toolbarTitle;
  const { create, rest: afterCreate } =
    screenHeader === undefined
      ? { create: undefined, rest: [toolbarEnd] }
      : splitCreateAction(toolbarEnd);
  const { menuActions, rest } =
    screenHeader === undefined
      ? { menuActions: [], rest: afterCreate }
      : splitMenuActions(afterCreate);
  const hasEnd = rest.some((node) => node !== undefined && node !== null && node !== false);
  useEffect(() => screenHeader?.enableLargeTitle(), [screenHeader]);
  const reportFailure = useReportRowFailure();
  const ownsHeader = screenHeader !== undefined;
  const { sheet: filterSheet, openSheet: openFilterSheet } = useHeaderFilterSheet(
    props,
    ownsHeader,
  );
  const search = screenHeader === undefined ? undefined : searchSpecOf(toolbarStart);
  // Runs every render like the form's header action: the bridge only touches the navigator when the look changes.
  const listButtons = listHeaderButtonsOf({
    props,
    menuActions,
    t,
    reportFailure,
    sfSymbolFor,
    startSelect,
    openFilterSheet,
  });
  const iosSelectBar = Platform.OS === "ios" ? bar : undefined;
  useSelectionHeaderTitle(screenHeader, iosSelectBar, headerTitle);
  useEffect(() => {
    screenHeader?.setSpec({
      // Android reaches the create action through its floating button, and the selection replaces the bar.
      buttons: headerButtonsOf({ iosSelectBar, create, listButtons, t, reportFailure }),
      // The selection owns the bar: no search beside its actions.
      ...(search !== undefined && selecting === undefined && { search }),
      ...(selecting !== undefined && { selection: selecting }),
    });
  });
  useEffect(() => {
    if (screenHeader === undefined) return;
    return () => screenHeader.setSpec({});
  }, [screenHeader]);
  const hasOwnChrome = hasOwnToolbarChrome({
    title: toolbarTitle,
    hasSearch: search !== undefined,
    toolbarStart,
    hasEnd,
  });
  return {
    toolbarTitle,
    end: screenHeader === undefined ? toolbarEnd : rest,
    hasToolbar: hasOwnChrome || hasListToolbarControls(props, menuActions, ownsHeader),
    hasToolbarBesidesChips: hasOwnChrome || (!ownsHeader && hasListControls(props, menuActions)),
    startInList: search === undefined ? toolbarStart : undefined,
    searchText: searchTextOf(toolbarStart),
    hasSearch: search !== undefined && selecting === undefined,
    create,
    menuActions,
    ownsHeader,
    filterSheet,
  };
}

// A create action is lifted out of the list only into the bar (plus or floating button), so the empty state does not repeat it.
function ListEmpty({
  props,
  searchText,
}: {
  readonly props: DataTableProps;
  readonly searchText: string;
}): ReactNode {
  const t = useTranslation();
  if (searchText !== "") {
    return (
      <EmptyStateLayout
        symbol="search"
        title={t("kumiko.list.no-results", { query: searchText })}
        description={Platform.OS === "android" ? t("kumiko.list.no-results.hint") : undefined}
      />
    );
  }
  return (
    <EmptyStateLayout
      symbol="inbox"
      title={props.emptyState === undefined ? t("kumiko.list.no-entries") : undefined}
    >
      {props.emptyState}
    </EmptyStateLayout>
  );
}

const NOTICE_INSET = { bottom: FAB_CLEARANCE } as const;

function contentStyleOf(
  styles: {
    readonly inset: object;
    readonly sliced: object;
    readonly belowFab: object;
    readonly aboveToolbar: object;
  },
  inset: boolean,
  sliced: boolean,
  selecting: boolean,
  hasNotice: boolean,
): StyleProp<ViewStyle> {
  const foot = selecting && Platform.OS === "ios" && styles.aboveToolbar;
  // react-native-web has neither contentInset nor selection, so a floating notice needs padding there too.
  const floating =
    (Platform.OS === "android" || (Platform.OS === "web" && hasNotice)) && styles.belowFab;
  if (!inset) return [foot, floating];
  if (sliced) return [styles.sliced, foot, floating];
  return [styles.inset, foot, floating];
}

type CollapsingTitle = ReturnType<typeof useCollapsingTitle>;
type ListHeader = ReturnType<typeof useScreenListHeader>;

function bottomInsetOf(
  selecting: boolean,
  hasNotice: boolean,
  searchInset: number,
): { readonly bottom: number } | undefined {
  const bottom = Math.max(!selecting && hasNotice ? NOTICE_INSET.bottom : 0, searchInset);
  return bottom > 0 ? { bottom } : undefined;
}

function sharedListPropsOf(args: {
  readonly props: DataTableProps;
  readonly styles: {
    readonly list: object;
    readonly inset: object;
    readonly sliced: object;
    readonly belowFab: object;
    readonly aboveToolbar: object;
    readonly headerSlot: object;
  };
  readonly collapsingTitle: CollapsingTitle;
  readonly toolbar: ReactNode;
  readonly pageChips: ReactNode;
  readonly searchText: ListHeader["searchText"];
  readonly searchInset: number;
  readonly inset: boolean;
  readonly sliced: boolean;
  readonly selecting: boolean;
  readonly emptyOnPage: boolean;
}) {
  const { props, styles, collapsingTitle, toolbar, pageChips, sliced } = args;
  const empty = <ListEmpty props={props} searchText={args.searchText} />;
  return {
    testID: props.testId,
    style: styles.list,
    onScroll: collapsingTitle.onScroll,
    scrollEventThrottle: collapsingTitle.onScroll === undefined ? undefined : 16,
    contentInsetAdjustmentBehavior: "automatic",
    contentContainerStyle: contentStyleOf(
      styles,
      args.inset,
      sliced,
      args.selecting,
      isRenderedNode(props.toolbarNotice),
    ),
    // iOS only: an ungrouped list is one card there, which padding would stretch below its last row.
    contentInset: bottomInsetOf(
      args.selecting,
      isRenderedNode(props.toolbarNotice),
      args.searchInset,
    ),
    keyboardShouldPersistTaps: "handled",
    ListHeaderComponent: (
      <>
        {collapsingTitle.largeTitle}
        {props.headerSlot === undefined ? null : (
          <View style={styles.headerSlot}>{props.headerSlot}</View>
        )}
        {pageChips}
        {toolbar}
      </>
    ),
    ListEmptyComponent:
      sliced && !args.emptyOnPage ? (
        <CardSlice edge={toolbar === undefined ? "both" : "bottom"}>{empty}</CardSlice>
      ) : (
        empty
      ),
    ListFooterComponent: <ListFooter props={props} />,
    onEndReached: reachesEndOf(props) ? props.onReachEnd : undefined,
  } as const;
}

function reachesEndOf({ onReachEnd, hasMore, loadingMore }: DataTableProps): boolean {
  return onReachEnd !== undefined && hasMore !== false && loadingMore !== true;
}

// Android's empty state stands on the page, not on a card, so a toolbar with no rows closes its own card.
function toolbarOf(args: {
  readonly title: ListHeader["toolbarTitle"];
  readonly start: ListHeader["startInList"];
  readonly end: ListHeader["end"];
  readonly sliced: boolean;
  readonly emptyOnPage: boolean;
  readonly sectionCount: number;
  readonly rows: DataTableProps["rows"];
}): ReactNode {
  const content = <ListToolbar title={args.title} start={args.start} end={args.end} />;
  if (!args.sliced) return content;
  const closesItsCard = args.sectionCount > 0 || (args.emptyOnPage && args.rows.length === 0);
  // A section heading follows the toolbar, so the toolbar's card ends there.
  return <CardSlice edge={closesItsCard ? "both" : "top"}>{content}</CardSlice>;
}

type SharedListProps = ReturnType<typeof sharedListPropsOf>;
type RowGroups = {
  readonly owner: NonNullable<DataTableProps["serverGroups"]>;
  readonly sections: ReturnType<typeof sectionsOf>;
};

function useListSections(props: DataTableProps, rows: DataTableProps["rows"]) {
  const locale = useOptionalLocale();
  const t = useTranslation();
  const { serverGroups, columns, sort } = props;
  const grouped = useMemo(
    () =>
      serverGroups === undefined
        ? undefined
        : { owner: serverGroups, sections: sectionsOf(props.rows, serverGroups, rows) },
    [serverGroups, props.rows, rows],
  );
  const letterSections = useMemo(
    () =>
      serverGroups === undefined &&
      rows.length >= MIN_ROWS_FOR_LETTER_SECTIONS &&
      isSortedAscendingByTitle(columns, sort)
        ? letterSectionsOf(rows, columns, locale, t)
        : undefined,
    [serverGroups, columns, sort, rows, locale, t],
  );
  return { grouped, letterSections };
}

/** One stretch of rows, whatever the list groups by; a plain list is a single one without a heading. */
type RowSection = {
  readonly key: string;
  // Mutable because SectionList's section type is.
  data: DataTableProps["rows"][number][];
  readonly heading: ReactNode;
  readonly footing: ReactNode;
  /** Its first row continues the toolbar's card. */
  readonly joinsToolbar: boolean;
};

function rowSectionsOf(args: {
  readonly props: DataTableProps;
  readonly grouped: RowGroups | undefined;
  readonly letterSections: LetterSection[] | undefined;
  readonly rows: DataTableProps["rows"];
  readonly hasToolbar: boolean;
}): RowSection[] {
  const { props, grouped, letterSections, rows } = args;
  if (props.bodyOverride !== undefined) return [];
  if (grouped !== undefined) {
    const { owner, sections } = grouped;
    const column = props.columns.find((candidate) => candidate.field === owner.field);
    return sections.map(({ group, data }) => ({
      key: group.key,
      data,
      heading: <ListSectionHeader group={group} owner={owner} column={column} />,
      footing: <ListSectionMore group={group} owner={owner} />,
      joinsToolbar: false,
    }));
  }
  if (letterSections !== undefined) {
    return letterSections.map(({ letter, data }) => ({
      key: letter,
      data,
      heading: <ListLetterHeader letter={letter} />,
      footing: null,
      joinsToolbar: false,
    }));
  }
  if (rows.length === 0) return [];
  return [
    { key: "rows", data: [...rows], heading: null, footing: null, joinsToolbar: args.hasToolbar },
  ];
}

// One list for every shape, so the scroll view stays the same while groups or rows still load: iOS ties the
// large title to the scroll view it finds when the page appears, and a new one starts with the title folded away.
function RowListBody({
  props,
  shared,
  grouped,
  letterSections,
  rows,
  sliced,
  hasToolbar,
}: {
  readonly props: DataTableProps;
  readonly shared: SharedListProps;
  readonly grouped: RowGroups | undefined;
  readonly letterSections: LetterSection[] | undefined;
  readonly rows: DataTableProps["rows"];
  readonly sliced: boolean;
  readonly hasToolbar: boolean;
}): ReactNode {
  const sections = rowSectionsOf({ props, grouped, letterSections, rows, hasToolbar });
  const hasHeadings = grouped !== undefined || letterSections !== undefined;
  const listRef =
    useRef<SectionList<DataTableProps["rows"][number], (typeof sections)[number]>>(null);
  const rememberOffset = useKeptLargeTitle(listRef);
  return (
    <SectionList
      {...shared}
      ref={listRef}
      // Lets the list scroll to where its large title shows, which lies before the first row.
      scrollToOverflowEnabled
      scrollEventThrottle={16}
      onScroll={(event) => {
        shared.onScroll?.(event);
        rememberOffset(event);
      }}
      {...(props.bodyOverride !== undefined && {
        ListEmptyComponent: <View>{props.bodyOverride}</View>,
        ListFooterComponent: undefined,
        onEndReached: undefined,
      })}
      sections={sections}
      stickySectionHeadersEnabled={Platform.OS === "ios" && hasHeadings}
      keyExtractor={(row) => row.id}
      renderSectionHeader={({ section }) => <>{section.heading}</>}
      renderSectionFooter={({ section }) => <>{section.footing}</>}
      renderItem={({ item, index, section }) => {
        const last = index === section.data.length - 1;
        const row = <ListRow props={props} row={item} first={index === 0} last={last} />;
        return sliced ? (
          <CardSlice edge={rowEdgeOf(index, section.data.length, section.joinsToolbar)}>
            {row}
          </CardSlice>
        ) : (
          row
        );
      }}
    />
  );
}

function toolbarStartOf(props: DataTableProps, startInList: ReactNode): ReactNode {
  const hasChipFacets = pageFacetsOf(props).length > 0 || hasParamFilters(props);
  if (!hasChipFacets && startInList === undefined) return undefined;
  return (
    <>
      {startInList}
      <ListChipFacets props={props} />
    </>
  );
}

// Material filter chips stand on the page background, not inside the list card.
function toolbarPlanOf(args: {
  readonly props: DataTableProps;
  readonly sliced: boolean;
  readonly startInList: ReactNode;
  readonly hasToolbar: boolean;
  readonly hasToolbarBesidesChips: boolean;
}): { readonly chipsOnPage: boolean; readonly wantsCard: boolean; readonly start: ReactNode } {
  const { props, sliced, startInList } = args;
  const chipsOnPage = Platform.OS === "android" && sliced && pageFacetsOf(props).length > 0;
  return {
    chipsOnPage,
    wantsCard: chipsOnPage ? args.hasToolbarBesidesChips : args.hasToolbar,
    start: chipsOnPage ? startInList : toolbarStartOf(props, startInList),
  };
}

export function NativeDataTable(allColumnsProps: DataTableProps): ReactNode {
  // The phone has no column picker, so a column that starts hidden never shows; the web card does the same.
  const columns = useViewColumns(allColumnsProps.columns, allColumnsProps.view, true);
  const props = useMemo(
    () => (columns === allColumnsProps.columns ? allColumnsProps : { ...allColumnsProps, columns }),
    [allColumnsProps, columns],
  );
  const { noticeAnnouncement } = props;
  useEffect(() => {
    if (noticeAnnouncement) AccessibilityInfo.announceForAccessibility(noticeAnnouncement);
  }, [noticeAnnouncement]);
  return useEmbeddedRows() ? (
    <EmbeddedDataTable props={props} />
  ) : (
    <StandaloneDataTable {...props} />
  );
}

function EmbeddedDataTable({ props }: { readonly props: DataTableProps }): ReactNode {
  const { toolbarTitle, toolbarStart, toolbarEnd, headerSlot, toolbarNotice } = props;
  const controls = hasListControls(props, []);
  const hasToolbar =
    controls ||
    [toolbarTitle, toolbarStart, toolbarEnd, headerSlot, toolbarNotice].some((node) =>
      isRenderedNode(node),
    );
  const toolbar = hasToolbar ? (
    <ListToolbar
      title={toolbarTitle}
      start={toolbarStart}
      end={
        <>
          {toolbarNotice}
          {headerSlot}
          {toolbarEnd}
          <ListControlButtons props={props} menuActions={[]} />
        </>
      }
    />
  ) : undefined;
  return <EmbeddedRows props={props} toolbar={toolbar} footer={<ListFooter props={props} />} />;
}

function StandaloneDataTable(props: DataTableProps): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  // A swiped row is gone from the list at once, so a list left with none shows its empty state while the delete waits.
  const { hiding, visibleRows: rows } = useRowHiding(props.rows);
  const inset = useInsetList();
  const { selection, bar, start } = useListSelection(props);
  const {
    toolbarTitle,
    end,
    startInList,
    hasToolbar,
    hasToolbarBesidesChips,
    searchText,
    hasSearch,
    create,
    menuActions,
    ownsHeader,
    filterSheet,
  } = useScreenListHeader(props, {
    spec: bar === undefined ? undefined : headerSelectionOf(bar, t),
    bar,
    start,
  });
  const collapsingTitle = useCollapsingTitle(ownsHeader);
  const searchInset = useSearchCapsuleInset(hasSearch);
  const { grouped, letterSections } = useListSections(props, rows);
  const hasSections = grouped !== undefined || letterSections !== undefined;
  // Android always draws the inset list from slices; on iOS only a sectioned list does, one card per section.
  const sliced = inset && (Platform.OS === "android" || hasSections);
  const emptyOnPage = Platform.OS === "android";
  const plan = toolbarPlanOf({
    props,
    sliced,
    startInList,
    hasToolbar,
    hasToolbarBesidesChips,
  });
  const toolbar = plan.wantsCard
    ? toolbarOf({
        title: toolbarTitle,
        start: plan.start,
        end: (
          <>
            {end}
            {ownsHeader ? null : <ListControlButtons props={props} menuActions={menuActions} />}
          </>
        ),
        sliced,
        emptyOnPage,
        sectionCount: grouped?.sections.length ?? letterSections?.length ?? 0,
        rows,
      })
    : undefined;
  const sharedListProps = sharedListPropsOf({
    props,
    styles,
    collapsingTitle,
    toolbar,
    pageChips: plan.chipsOnPage ? <ListChipFacets props={props} onPage /> : undefined,
    searchText,
    searchInset,
    inset,
    sliced,
    selecting: bar !== undefined,
    emptyOnPage,
  });
  const list = (
    <RowListBody
      props={props}
      shared={sharedListProps}
      grouped={grouped}
      letterSections={letterSections}
      rows={rows}
      sliced={sliced}
      hasToolbar={toolbar !== undefined}
    />
  );
  return (
    <RowHidingContext value={hiding}>
      <ListFrame
        selection={selection}
        inListBar={ownsHeader || Platform.OS !== "android" ? undefined : bar}
        toolbar={Platform.OS === "ios" ? bar : undefined}
        selecting={bar !== undefined}
        create={ownsHeader ? create : undefined}
        notice={props.toolbarNotice}
      >
        {list}
        {filterSheet}
      </ListFrame>
    </RowHidingContext>
  );
}
