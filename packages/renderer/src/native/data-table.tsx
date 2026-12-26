import {
  type ContextType,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import { useArrange } from "../app/arrange-context.tsx";
import { pluralKey } from "../headless/plural-key.ts";
import { useViewColumns } from "../hooks/use-view-columns.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { DataTableProps } from "../primitives.tsx";
import { ArrangeBoard, ArrangeOrder, useArrangeScroll } from "./arrange-board.tsx";
import {
  ArrangeCard,
  ArrangeFloat,
  ArrangeHint,
  ArrangeModeContext,
  ArrangeSpacer,
} from "./arrange-rows.tsx";
import { NativeButton } from "./button.tsx";
import { useCollapsingTitle } from "./collapsing-title.tsx";
import { useInsetList } from "./detail-section-context.ts";
import { EmbeddedRows } from "./embedded-rows.tsx";
import { InlineRowsContext, useEmbeddedRows } from "./embedded-rows-context.ts";
import { EmptyStateLayout } from "./empty-state.tsx";
import { FAB_CLEARANCE, isScrolledAway } from "./fab.tsx";
import { doneButtonSpec, type HeaderButtonSpec } from "./header-spec.ts";
import { useKeptLargeTitle } from "./kept-large-title.ts";
import { isRenderedNode, useIsWideLayout } from "./layout-helpers.tsx";
import { CardSlice, rowEdgeOf } from "./list-card.tsx";
import { hasListControls, ListChipFacets, ListControlButtons } from "./list-controls.tsx";
import {
  activeFilterCount,
  hasNamedFilterFacet,
  hasParamFilters,
  pageFacetsOf,
} from "./list-controls-model.ts";
import { FilterSheet } from "./list-filter-sheet.tsx";
import { ListFrame } from "./list-frame.tsx";
import {
  createButtonSpec,
  searchSpecOf,
  searchTextOf,
  splitCreateAction,
  splitCreateActions,
  splitMenuActions,
} from "./list-header.tsx";
import { listHeaderButtonsOf } from "./list-header-menus.ts";
import { ListLetterHeader } from "./list-letter-header.tsx";
import {
  isSortedAscendingByTitle,
  letterSectionsOf,
  MIN_ROWS_FOR_LETTER_SECTIONS,
} from "./list-letter-sections.ts";
import { needsPager, PagerFooter } from "./list-pager.tsx";
import { hasSubRows, ListRow } from "./list-row.tsx";
import { ListSectionHeader, ListSectionMore, sectionsOf } from "./list-sections.tsx";
import { cardEdgeStyle, fontFamilyStyle, radiusScale } from "./palette.ts";
import { useReportRowFailure } from "./row-actions.ts";
import { RowHidingContext, useRowHiding } from "./row-hiding.ts";
import { headerSelectionOf, type SelectionBarModel, useListSelection } from "./row-selection.ts";
import { ScreenHeaderContext, useLargeTitle } from "./screen-header.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { useSearchCapsuleInset } from "./search-capsule-inset.ts";
import { SELECTION_TOOLBAR_SPACE } from "./selection-toolbar.tsx";
import { useSystemControls } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { useToastClearance } from "./toast.tsx";

const ARRANGED_BOTTOM_PADDING = 32;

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
    // The notice rides above the labelled button, so the last row needs room for both.
    belowFabAndNotice: { paddingBottom: FAB_CLEARANCE * 2 },
    aboveToolbar: { paddingBottom: SELECTION_TOOLBAR_SPACE },
    headerSlot: { marginHorizontal: 16 },
    headerSlotFilled: { marginVertical: 12 },
    headerSlotContent: { gap: 12 },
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

function hasChipFacets(props: DataTableProps): boolean {
  return pageFacetsOf(props).length > 0 || hasParamFilters(props);
}

// Only the list that is the screen itself takes over the navigation header; a list inside a form keeps its toolbar.
// The menu label titles the bar, the list's own title comes from another key and often differs; a list that is the screen body owns the header on the iPhone system look regardless.
function useNamesScreen(props: DataTableProps, headerTitle: string | undefined): boolean {
  const isScreenBody = isSystemLook(useNativeTheme()) && props.screenPadding === true;
  return headerTitle !== undefined && (props.toolbarTitle === headerTitle || isScreenBody);
}

function useSelectionHeaderTitle(
  screenHeader: ContextType<typeof ScreenHeaderContext>,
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

/** What the navigation header takes out of the toolbar's end; a list without that header keeps it all. */
function splitToolbarEnd(toolbarEnd: ReactNode, headerTakesActions: boolean) {
  if (!headerTakesActions) return { create: undefined, menuActions: [], rest: [toolbarEnd] };
  // The bar of the iPhone has one plus, which runs at once; its other create actions stay in the menu.
  const { create, rest } =
    Platform.OS === "android" ? splitCreateActions(toolbarEnd) : splitCreateAction(toolbarEnd);
  const split = splitMenuActions(rest);
  // A lone action is the list's main one: behind "..." nobody finds it.
  if (create === undefined && split.menuActions.length === 1) {
    return { create, menuActions: [], rest };
  }
  return { create, ...split };
}

// ponytail: rows are counted, not measured; measure the viewport if eight two-line rows turn out too many.
const SHORT_LIST_ROWS = 8;

/** A list that fits the screen and is not narrowed down needs neither filter nor search. */
function useNeedsListControls(props: DataTableProps, searchText: string): boolean {
  const needed =
    props.rows.length > SHORT_LIST_ROWS ||
    props.hasMore === true ||
    (props.pager !== undefined && needsPager(props.pager)) ||
    searchText !== "" ||
    activeFilterCount(props) > 0 ||
    hasParamFilters(props);
  // Once shown they stay: clearing the search must not take the field away from under the keyboard.
  const [latched, setLatched] = useState(needed);
  if (needed && !latched) setLatched(true);
  return needed || latched;
}

type SortMode = {
  readonly active: boolean;
  readonly set: (active: boolean) => void;
};

function withSortToggle(
  menuActions: ReturnType<typeof splitToolbarEnd>["menuActions"],
  sortMode: SortMode | undefined,
  t: ReturnType<typeof useTranslation>,
): ReturnType<typeof splitToolbarEnd>["menuActions"] {
  if (sortMode === undefined) return menuActions;
  return [
    ...menuActions,
    {
      id: "sort-rows",
      label: t(sortMode.active ? "kumiko.actions.done" : "kumiko.list.arrange.start"),
      onTrigger: () => sortMode.set(!sortMode.active),
    },
  ];
}

function useListHeaderSpec(
  screenHeader: ContextType<typeof ScreenHeaderContext>,
  spec: {
    readonly create: ReturnType<typeof splitToolbarEnd>["create"];
    readonly namesCreate: boolean;
    readonly reportFailure: ReturnType<typeof useReportRowFailure>;
    readonly listButtons: ReturnType<typeof listHeaderButtonsOf>;
    readonly expandAll: HeaderButtonSpec | undefined;
    readonly search: ReturnType<typeof searchSpecOf>;
    readonly selecting: ReturnType<typeof headerSelectionOf> | undefined;
    readonly hasSelectionBar: boolean;
    /** Selecting and sorting both turn the bar into the way out of that mode. */
    readonly iosSelectBar: SelectionBarModel | undefined;
    readonly sortMode: SortMode | undefined;
  },
): void {
  const t = useTranslation();
  useEffect(() => {
    const { create, namesCreate, reportFailure, listButtons, expandAll, search, selecting } = spec;
    const android = Platform.OS === "android";
    const { sortMode } = spec;
    const onDone =
      spec.iosSelectBar?.onEnd ?? (sortMode?.active ? () => sortMode.set(false) : undefined);
    // The selection replaces the bar.
    const createButtons =
      create === undefined || android ? [] : [createButtonSpec(create, reportFailure, namesCreate)];
    screenHeader?.setSpec({
      ...(!android && expandAll !== undefined && !spec.hasSelectionBar && { leading: expandAll }),
      buttons:
        onDone === undefined
          ? [...createButtons, ...listButtons]
          : [doneButtonSpec(t("kumiko.actions.done"), onDone)],
      // The selection owns the bar: no search beside its actions.
      ...(search !== undefined && selecting === undefined && { search }),
      ...(selecting !== undefined && { selection: selecting }),
    });
  });
  useEffect(() => {
    if (screenHeader === undefined) return;
    return () => screenHeader.setSpec({});
  }, [screenHeader]);
}

function useListSearch(
  props: DataTableProps,
  screenHeader: ContextType<typeof ScreenHeaderContext>,
  sorting: boolean,
) {
  const headerSearch = screenHeader === undefined ? undefined : searchSpecOf(props.toolbarStart);
  const needsControls = useNeedsListControls(props, searchTextOf(props.toolbarStart));
  const quiet = screenHeader !== undefined && !needsControls;
  return {
    headerSearch,
    quiet,
    search: quiet || sorting ? undefined : headerSearch,
    // Named filters choose what the list shows at all, so a short list keeps them too.
    showsChips: hasChipFacets(props) && (!quiet || hasNamedFilterFacet(props)),
  };
}

function useScreenListHeader(
  props: DataTableProps,
  bar: SelectionBarModel | undefined,
  startSelect: (() => void) | undefined,
  expandAll: HeaderButtonSpec | undefined,
  /** Absent unless the list's rows can be arranged. */
  sortMode: SortMode | undefined,
) {
  const t = useTranslation();
  const { sfSymbolFor } = useSystemControls();
  const selecting = bar === undefined ? undefined : headerSelectionOf(bar, t);
  const headerTitle = useContext(ScreenTitleContext);
  const header = useContext(ScreenHeaderContext);
  const { toolbarStart, toolbarEnd } = props;
  const namesScreen = useNamesScreen(props, headerTitle);
  const screenHeader = namesScreen ? header : undefined;
  // The header already names the screen.
  const toolbarTitle = namesScreen ? undefined : props.toolbarTitle;
  const split = splitToolbarEnd(toolbarEnd, screenHeader !== undefined);
  const { create, rest } = split;
  const sorting = sortMode?.active === true;
  const menuActions = withSortToggle(split.menuActions, sortMode, t);
  const hasEnd = rest.some((node) => node !== undefined && node !== null && node !== false);
  useLargeTitle(screenHeader);
  const reportFailure = useReportRowFailure();
  const wide = useIsWideLayout();
  // Beside the text button at the other end a bare plus would be the odd one out.
  const namesCreate = wide && expandAll !== undefined;
  const ownsHeader = screenHeader !== undefined;
  const android = Platform.OS === "android";
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { headerSearch, quiet, search, showsChips } = useListSearch(props, screenHeader, sorting);
  // Runs every render like the form's header action: the bridge only touches the navigator when the look changes.
  const listButtons = listHeaderButtonsOf({
    props,
    menuActions,
    t,
    reportFailure,
    sfSymbolFor,
    startSelect,
    openFilterSheet: () => setFiltersOpen(true),
    foldsFilter: Platform.OS === "ios" && !wide && expandAll !== undefined,
    expandAll: android ? expandAll : undefined,
    withoutFilter: quiet,
  });
  // iPhone select mode: the count titles the page and "Done" ends it.
  const iosSelectBar = Platform.OS === "ios" ? bar : undefined;
  useSelectionHeaderTitle(screenHeader, iosSelectBar, headerTitle);
  useListHeaderSpec(screenHeader, {
    create,
    namesCreate,
    reportFailure,
    listButtons,
    expandAll,
    search,
    selecting,
    hasSelectionBar: bar !== undefined,
    iosSelectBar,
    sortMode,
  });
  const hasOwnChrome =
    toolbarTitle !== undefined ||
    (headerSearch === undefined && toolbarStart !== undefined) ||
    hasEnd;
  const hasControlsInList = !ownsHeader && hasListControls(props, menuActions);
  return {
    toolbarTitle,
    end: ownsHeader ? rest : toolbarEnd,
    hasToolbar: hasOwnChrome || hasControlsInList || (ownsHeader && showsChips),
    /** Whether anything but the chip facets wants the toolbar card. */
    hasToolbarBesidesChips: hasOwnChrome || hasControlsInList,
    startInList: headerSearch === undefined ? toolbarStart : undefined,
    showsChips,
    searchText: searchTextOf(toolbarStart),
    /** The header carries a search, which on the iPhone floats over the bottom of the list. */
    hasSearch: search !== undefined && selecting === undefined,
    floatingCreate: android && !sorting ? create : undefined,
    /** The toolbar's other actions, moved into the "more" menu while the list owns the header. */
    menuActions,
    /** The navigation header is this list's: it holds the selection bar and the create action. */
    ownsHeader,
    /** Null while closed or when the toolbar has its own filter button. */
    filterSheet:
      filtersOpen && ownsHeader ? (
        <FilterSheet props={props} onClose={() => setFiltersOpen(false)} />
      ) : null,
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

/** A mounted header may draw nothing, e.g. a usage bar far below its limit: its margins count only once it has a height. */
function HeaderSlot({ children }: { readonly children: ReactNode }): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const [filled, setFilled] = useState(false);
  return (
    <View style={[styles.headerSlot, filled && styles.headerSlotFilled]}>
      <View
        style={styles.headerSlotContent}
        onLayout={(event) => setFilled(event.nativeEvent.layout.height > 0)}
      >
        {children}
      </View>
    </View>
  );
}

function contentStyleOf(
  styles: ReturnType<(typeof tableStyles)["create"]>,
  state: {
    readonly inset: boolean;
    readonly sliced: boolean;
    readonly selecting: boolean;
    readonly hasNotice: boolean;
    readonly noticeAboveFab: boolean;
  },
): StyleProp<ViewStyle> {
  return [
    state.inset && (state.sliced ? styles.sliced : styles.inset),
    state.selecting && Platform.OS === "ios" && styles.aboveToolbar,
    // react-native-web has neither contentInset nor selection, so a floating notice needs padding there too.
    (Platform.OS === "android" || (Platform.OS === "web" && state.hasNotice)) && styles.belowFab,
    state.noticeAboveFab && styles.belowFabAndNotice,
  ];
}

function reachesEndOf({ onReachEnd, hasMore, loadingMore }: DataTableProps): boolean {
  return onReachEnd !== undefined && hasMore !== false && loadingMore !== true;
}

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

function rowSectionsOf(
  props: DataTableProps,
  { grouped, letterSections }: ReturnType<typeof useListSections>,
  rows: DataTableProps["rows"],
  joinsToolbar: boolean,
): RowSection[] {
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
  return [{ key: "rows", data: [...rows], heading: null, footing: null, joinsToolbar }];
}

function toolbarStartOf(
  props: DataTableProps,
  startInList: ReactNode,
  showsChips: boolean,
): ReactNode {
  if (!showsChips && startInList === undefined) return undefined;
  return (
    <>
      {startInList}
      {showsChips && <ListChipFacets props={props} />}
    </>
  );
}

function toolbarOf(
  props: DataTableProps,
  header: ReturnType<typeof useScreenListHeader>,
  card: { readonly sliced: boolean; readonly closesBelow: boolean },
): { readonly toolbar: ReactNode; readonly pageChips: ReactNode } {
  const { startInList } = header;
  // Material filter chips stand on the page background, not inside the list card.
  const chipsOnPage =
    Platform.OS === "android" && card.sliced && header.showsChips && pageFacetsOf(props).length > 0;
  const pageChips = chipsOnPage ? <ListChipFacets props={props} onPage /> : undefined;
  const wantsToolbar = chipsOnPage ? header.hasToolbarBesidesChips : header.hasToolbar;
  if (!wantsToolbar) return { toolbar: undefined, pageChips };
  const content = (
    <ListToolbar
      title={header.toolbarTitle}
      start={chipsOnPage ? startInList : toolbarStartOf(props, startInList, header.showsChips)}
      end={
        <>
          {header.end}
          {header.ownsHeader ? null : (
            <ListControlButtons props={props} menuActions={header.menuActions} />
          )}
        </>
      }
    />
  );
  const toolbar = card.sliced ? (
    <CardSlice edge={card.closesBelow ? "both" : "top"}>{content}</CardSlice>
  ) : (
    content
  );
  return { toolbar, pageChips };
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
  const t = useTranslation();
  const { toolbarTitle, toolbarStart, toolbarEnd, headerSlot, toolbarNotice } = props;
  const controls = hasListControls(props, []);
  const inlineRows = useContext(InlineRowsContext);
  const hasToolbar =
    !inlineRows &&
    (controls ||
      [toolbarTitle, toolbarStart, toolbarEnd, headerSlot, toolbarNotice].some((node) =>
        isRenderedNode(node),
      ));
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
  // Nothing scrolls here that could reach an end, so the next page needs a button.
  const footer = (
    <>
      {reachesEndOf(props) && (
        <NativeButton size="sm" variant="secondary" onClick={() => props.onReachEnd?.()}>
          {t("kumiko.list.group.load-more")}
        </NativeButton>
      )}
      <ListFooter props={props} />
    </>
  );
  return <EmbeddedRows props={props} toolbar={toolbar} footer={footer} />;
}

/** Opening and closing all rows of a list whose rows can be arranged; a wide window starts with all of them open. */
function useExpandAll(
  { rows, expandedRowIds, onExpandedRowsChange, phoneRow }: DataTableProps,
  arranged: boolean,
): { readonly anyOpen: boolean; readonly button: HeaderButtonSpec | undefined } {
  const t = useTranslation();
  const wide = useIsWideLayout();
  const rowIds = rows.filter((row) => hasSubRows(row, phoneRow)).map((row) => row.id);
  const opensAtStart = arranged && wide && rowIds.length > 0 && onExpandedRowsChange !== undefined;
  const opened = useRef(false);
  useEffect(() => {
    if (!opensAtStart || opened.current) return;
    opened.current = true;
    onExpandedRowsChange?.(new Set(rowIds));
  });
  if (!arranged) return { anyOpen: false, button: undefined };
  const isOpen = (rowId: string): boolean => expandedRowIds?.has(rowId) === true;
  const allOpen = rowIds.every(isOpen);
  return {
    anyOpen: rowIds.some(isOpen),
    button:
      rowIds.length === 0 || onExpandedRowsChange === undefined
        ? undefined
        : {
            key: "expand-all",
            label: t(allOpen ? "kumiko.list.row.collapse-all" : "kumiko.list.row.expand-all"),
            onPress: () => onExpandedRowsChange(new Set(allOpen ? [] : rowIds)),
          },
  };
}

function tableShapeOf({
  arranged,
  inset,
  sections: { grouped, letterSections },
  splitsIntoCards,
  rowCount,
}: {
  readonly arranged: boolean;
  readonly inset: boolean;
  readonly sections: ReturnType<typeof useListSections>;
  readonly splitsIntoCards: boolean;
  readonly rowCount: number;
}) {
  const onAndroid = Platform.OS === "android";
  const hasSections = grouped !== undefined || letterSections !== undefined;
  const sectionCount = grouped?.sections.length ?? letterSections?.length ?? 0;
  return {
    hasSections,
    // Android always draws the inset list from slices; on iOS only a sectioned list does, one card per section.
    sliced: arranged || (inset && (onAndroid || hasSections)),
    // A section heading ends the toolbar's card, and Android's empty state stands on the page, not on a card.
    closesBelow: sectionCount > 0 || splitsIntoCards || (onAndroid && rowCount === 0),
  };
}

/** What keeps the end of the list clear of whatever floats over it. */
function scrollClearanceOf(
  styles: ReturnType<(typeof tableStyles)["create"]>,
  state: Parameters<typeof contentStyleOf>[1] & {
    readonly arranged: boolean;
    readonly searchInset: number;
    readonly toastClearance: number;
  },
) {
  const { arranged, selecting, hasNotice, noticeAboveFab, searchInset, toastClearance } = state;
  const androidClearance = noticeAboveFab ? FAB_CLEARANCE * 2 : FAB_CLEARANCE;
  const bottomInset = Math.max(!selecting && hasNotice ? FAB_CLEARANCE : 0, searchInset);
  return {
    contentContainerStyle: [
      contentStyleOf(styles, state),
      arranged && {
        paddingBottom: Math.max(
          Platform.OS === "android" ? androidClearance : ARRANGED_BOTTOM_PADDING,
          selecting ? SELECTION_TOOLBAR_SPACE : 0,
          toastClearance,
        ),
      },
    ],
    // iOS only: an ungrouped list is one card there, which padding would stretch below its last row.
    contentInset: bottomInset > 0 ? { bottom: bottomInset } : undefined,
  };
}

function StandaloneDataTable(props: DataTableProps): ReactNode {
  const styles = useThemedStyles(tableStyles);
  // A swiped row is gone from the list at once, so a list left with none shows its empty state while the delete waits.
  const { hiding, visibleRows: rows } = useRowHiding(props.rows);
  const inset = useInsetList();
  const { selection, bar, start } = useListSelection(props);
  const arranged = useArrange() !== undefined;
  const expandAll = useExpandAll(props, arranged);
  const [sorting, setSorting] = useState(false);
  const sortMode = arranged && rows.length > 0 ? { active: sorting, set: setSorting } : undefined;
  const header = useScreenListHeader(props, bar, start, expandAll.button, sortMode);
  const { ownsHeader } = header;
  const collapsingTitle = useCollapsingTitle(ownsHeader);
  const searchInset = useSearchCapsuleInset(header.hasSearch);
  const allSections = useListSections(props, rows);
  // Letters follow the title, an arranged list its stored order.
  const listSections = arranged ? { ...allSections, letterSections: undefined } : allSections;
  const listRef = useRef<SectionList<DataTableProps["rows"][number], RowSection>>(null);
  const rememberOffset = useKeptLargeTitle(listRef);
  const arrangeScroll = useArrangeScroll((y) =>
    listRef.current?.getScrollResponder()?.scrollTo({ y, animated: false }),
  );
  const toastClearance = useToastClearance() ?? 0;
  const [scrolled, setScrolled] = useState(false);

  const onAndroid = Platform.OS === "android";
  const selecting = bar !== undefined;
  const hasNotice = isRenderedNode(props.toolbarNotice);
  // Material keeps the list one card while rows open; elsewhere an open list splits into a card per row.
  const splitsIntoCards = !onAndroid && expandAll.anyOpen;
  const { hasSections, sliced, closesBelow } = tableShapeOf({
    arranged,
    inset,
    sections: listSections,
    splitsIntoCards,
    rowCount: rows.length,
  });
  const { toolbar, pageChips } = toolbarOf(props, header, { sliced, closesBelow });
  const empty = <ListEmpty props={props} searchText={header.searchText} />;
  // One list for every shape, so the scroll view stays the same while groups or rows still load: iOS ties the
  // large title to the scroll view it finds when the page appears, and a new one starts with the title folded away.
  const list = (
    <SectionList
      ref={listRef}
      testID={props.testId}
      style={styles.list}
      contentInsetAdjustmentBehavior="automatic"
      {...scrollClearanceOf(styles, {
        inset,
        sliced,
        selecting,
        hasNotice,
        noticeAboveFab: hasNotice && !selecting && header.floatingCreate !== undefined,
        arranged,
        searchInset,
        toastClearance,
      })}
      {...(arranged && { removeClippedSubviews: false })}
      keyboardShouldPersistTaps="handled"
      // Lets the list scroll to where its large title shows, which lies before the first row.
      scrollToOverflowEnabled
      scrollEventThrottle={16}
      onScroll={(event) => {
        collapsingTitle.onScroll?.(event);
        rememberOffset(event);
        arrangeScroll.track(event);
        setScrolled(isScrolledAway(event));
      }}
      ListHeaderComponent={
        <>
          {collapsingTitle.largeTitle}
          {arranged && <ArrangeSpacer />}
          {props.headerSlot === undefined ? null : <HeaderSlot>{props.headerSlot}</HeaderSlot>}
          {pageChips}
          {arranged && <ArrangeHint />}
          {toolbar}
        </>
      }
      ListEmptyComponent={
        sliced && !onAndroid ? (
          <CardSlice edge={toolbar === undefined ? "both" : "bottom"}>{empty}</CardSlice>
        ) : (
          empty
        )
      }
      ListFooterComponent={<ListFooter props={props} />}
      onEndReached={reachesEndOf(props) ? props.onReachEnd : undefined}
      {...(props.bodyOverride !== undefined && {
        ListEmptyComponent: <View>{props.bodyOverride}</View>,
        ListFooterComponent: undefined,
        onEndReached: undefined,
      })}
      sections={rowSectionsOf(props, listSections, rows, toolbar !== undefined)}
      stickySectionHeadersEnabled={Platform.OS === "ios" && hasSections}
      keyExtractor={(row) => row.id}
      renderSectionHeader={({ section }) => <>{section.heading}</>}
      renderSectionFooter={({ section }) => <>{section.footing}</>}
      renderItem={({ item, index, section }) => {
        const last = index === section.data.length - 1;
        if (arranged) {
          const alone = splitsIntoCards;
          return (
            <ArrangeCard
              rowId={item.id}
              rowIds={section.data.map((entry) => entry.id)}
              joinsToolbar={section.joinsToolbar}
              alone={alone}
            >
              <ListRow props={props} row={item} first={alone || index === 0} last={alone || last} />
            </ArrangeCard>
          );
        }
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
  return (
    <ArrangeModeContext value={sortMode?.active === true}>
      <RowHidingContext value={hiding}>
        <ListFrame
          selection={selection}
          inListBar={ownsHeader || !onAndroid ? undefined : bar}
          toolbar={Platform.OS === "ios" ? bar : undefined}
          selecting={selecting}
          create={ownsHeader ? header.floatingCreate : undefined}
          scrolled={scrolled}
          notice={props.toolbarNotice}
        >
          {/* Always drawn: adding the board later would mount the list anew. */}
          <ArrangeBoard
            fill
            scroll={arrangeScroll}
            expandedRowIds={props.expandedRowIds}
            onExpandedRowsChange={props.onExpandedRowsChange}
            float={<ArrangeFloat />}
          >
            {arranged && <ArrangeOrder columns={props.columns} rows={rows} />}
            {list}
          </ArrangeBoard>
          {header.filterSheet}
        </ListFrame>
      </RowHidingContext>
    </ArrangeModeContext>
  );
}
