import { type ReactNode, useContext, useEffect, useMemo } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  SectionList,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { DataTableProps } from "../primitives.tsx";
import { useCollapsingTitle } from "./collapsing-title.tsx";
import { useInsetList } from "./detail-section-context.ts";
import { EmptyStateLayout } from "./empty-state.tsx";
import { FAB_CLEARANCE } from "./fab.tsx";
import type { HeaderSelectionSpec } from "./header-bridge.ts";
import { CardSlice, rowEdgeOf } from "./list-card.tsx";
import { ListFrame } from "./list-frame.tsx";
import {
  type CreateAction,
  createButtonSpec,
  runCreateAction,
  searchSpecOf,
  searchTextOf,
  splitCreateAction,
} from "./list-header.tsx";
import { ListLetterHeader } from "./list-letter-header.tsx";
import {
  isSortedAscendingByTitle,
  type LetterSection,
  letterSectionsOf,
} from "./list-letter-sections.ts";
import { needsPager, PagerFooter } from "./list-pager.tsx";
import { ListRow } from "./list-row.tsx";
import { ListSectionHeader, ListSectionMore, sectionsOf } from "./list-sections.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { useReportRowFailure } from "./row-actions.ts";
import { RowHidingContext, useRowHiding } from "./row-hiding.ts";
import { headerSelectionOf, useListSelection } from "./row-selection.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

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
      overflow: "hidden",
    },
    // The slices carry the side margins and the card colour, so the large title above them stays on the page.
    sliced: { marginBottom: 32 },
    belowFab: { marginBottom: FAB_CLEARANCE },
    toolbar: { padding: 12, gap: 8 },
    toolbarHead: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    toolbarEnd: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 8,
    },
    toolbarTitle: { fontSize: 15, fontWeight: "600", color: colors.foreground, ...font },
    emptyCreate: { fontSize: 17, color: colors.primary, ...font },
    // Without the card around it, a bare label on the page reads as text; Material 3 uses a filled button.
    emptyCreatePill: {
      minHeight: 40,
      paddingHorizontal: 24,
      borderRadius: 20,
      justifyContent: "center",
      backgroundColor: colors.primary,
    },
    emptyCreatePillLabel: {
      fontSize: 14,
      fontWeight: "500",
      color: colors.primaryForeground,
      ...font,
    },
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

// Only the list that is the screen itself takes over the navigation header; a list inside a form keeps its toolbar.
function useScreenListHeader(
  props: DataTableProps,
  selecting: HeaderSelectionSpec | undefined,
): {
  readonly toolbarTitle: DataTableProps["toolbarTitle"];
  readonly end: ReactNode;
  readonly hasToolbar: boolean;
  readonly startInList: ReactNode;
  readonly searchText: string;
  readonly create: CreateAction | undefined;
  /** The navigation header is this list's: it holds the selection bar and the create action. */
  readonly ownsHeader: boolean;
} {
  const headerTitle = useContext(ScreenTitleContext);
  const header = useContext(ScreenHeaderContext);
  const { toolbarStart, toolbarEnd } = props;
  const screenHeader =
    headerTitle !== undefined && props.toolbarTitle === headerTitle ? header : undefined;
  // The header already names the screen.
  const toolbarTitle = props.toolbarTitle === headerTitle ? undefined : props.toolbarTitle;
  const { create, rest } =
    screenHeader === undefined
      ? { create: undefined, rest: [toolbarEnd] }
      : splitCreateAction(toolbarEnd);
  const hasEnd = rest.some((node) => node !== undefined && node !== null && node !== false);
  useEffect(() => screenHeader?.enableLargeTitle(), [screenHeader]);
  const reportFailure = useReportRowFailure();
  const search = screenHeader === undefined ? undefined : searchSpecOf(toolbarStart);
  // Runs every render like the form's header action: the bridge only touches the navigator when the look changes.
  useEffect(() => {
    screenHeader?.setSpec({
      // Android reaches the create action through its floating button, and the selection replaces the bar.
      buttons:
        create === undefined || Platform.OS === "android"
          ? []
          : [createButtonSpec(create, reportFailure)],
      // The selection owns the bar: no search beside its actions.
      ...(search !== undefined && selecting === undefined && { search }),
      ...(selecting !== undefined && { selection: selecting }),
    });
  });
  useEffect(() => {
    if (screenHeader === undefined) return;
    return () => screenHeader.setSpec({});
  }, [screenHeader]);
  return {
    toolbarTitle,
    end: screenHeader === undefined ? toolbarEnd : rest,
    hasToolbar:
      toolbarTitle !== undefined || (search === undefined && toolbarStart !== undefined) || hasEnd,
    startInList: search === undefined ? toolbarStart : undefined,
    searchText: searchTextOf(toolbarStart),
    create,
    ownsHeader: screenHeader !== undefined,
  };
}

function ListEmpty({
  props,
  searchText,
  create,
}: {
  readonly props: DataTableProps;
  readonly searchText: string;
  readonly create: CreateAction | undefined;
}): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  const reportFailure = useReportRowFailure();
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
      {create === undefined || props.emptyState !== undefined ? null : (
        <Pressable
          role="button"
          testID="list-empty-create"
          onPress={() => runCreateAction(create, reportFailure)}
          style={Platform.OS === "android" ? styles.emptyCreatePill : undefined}
        >
          <Text
            style={Platform.OS === "android" ? styles.emptyCreatePillLabel : styles.emptyCreate}
          >
            {create.label}
          </Text>
        </Pressable>
      )}
    </EmptyStateLayout>
  );
}

function contentStyleOf(
  styles: { readonly inset: object; readonly sliced: object; readonly belowFab: object },
  inset: boolean,
  sliced: boolean,
): StyleProp<ViewStyle> {
  if (!inset) return undefined;
  if (sliced) return [styles.sliced, Platform.OS === "android" && styles.belowFab];
  return [styles.inset, Platform.OS === "android" && styles.belowFab];
}

type CollapsingTitle = ReturnType<typeof useCollapsingTitle>;
type ListHeader = ReturnType<typeof useScreenListHeader>;

function sharedListPropsOf(args: {
  readonly props: DataTableProps;
  readonly styles: {
    readonly list: object;
    readonly inset: object;
    readonly sliced: object;
    readonly belowFab: object;
  };
  readonly collapsingTitle: CollapsingTitle;
  readonly toolbar: ReactNode;
  readonly searchText: ListHeader["searchText"];
  readonly create: ListHeader["create"];
  readonly inset: boolean;
  readonly sliced: boolean;
  readonly emptyOnPage: boolean;
}) {
  const { props, styles, collapsingTitle, toolbar, sliced } = args;
  const empty = <ListEmpty props={props} searchText={args.searchText} create={args.create} />;
  return {
    testID: props.testId,
    style: styles.list,
    onScroll: collapsingTitle.onScroll,
    scrollEventThrottle: collapsingTitle.onScroll === undefined ? undefined : 16,
    contentInsetAdjustmentBehavior: "automatic",
    contentContainerStyle: contentStyleOf(styles, args.inset, sliced),
    keyboardShouldPersistTaps: "handled",
    ListHeaderComponent: (
      <>
        {collapsingTitle.largeTitle}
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

function FlatRowList({
  props,
  shared,
  rows,
  sliced,
  hasToolbar,
}: {
  readonly props: DataTableProps;
  readonly shared: SharedListProps;
  readonly rows: DataTableProps["rows"];
  readonly sliced: boolean;
  readonly hasToolbar: boolean;
}): ReactNode {
  return (
    <FlatList
      {...shared}
      data={rows}
      keyExtractor={(row) => row.id}
      renderItem={({ item, index }) => {
        const row = (
          <ListRow props={props} row={item} first={index === 0} last={index === rows.length - 1} />
        );
        return sliced ? (
          <CardSlice edge={rowEdgeOf(index, rows.length, hasToolbar)}>{row}</CardSlice>
        ) : (
          row
        );
      }}
    />
  );
}

function GroupedRowList({
  props,
  shared,
  grouped,
  sliced,
}: {
  readonly props: DataTableProps;
  readonly shared: SharedListProps;
  readonly grouped: RowGroups;
  readonly sliced: boolean;
}): ReactNode {
  return (
    <SectionList
      {...shared}
      sections={grouped.sections}
      stickySectionHeadersEnabled={Platform.OS === "ios"}
      keyExtractor={(row) => row.id}
      renderSectionHeader={({ section }) => (
        <ListSectionHeader
          group={section.group}
          owner={grouped.owner}
          column={props.columns.find((column) => column.field === grouped.owner.field)}
        />
      )}
      renderSectionFooter={({ section }) => (
        <ListSectionMore group={section.group} owner={grouped.owner} />
      )}
      renderItem={({ item, index, section }) => {
        const last = index === section.data.length - 1;
        const row = <ListRow props={props} row={item} first={index === 0} last={last} />;
        // A heading always sits between the toolbar and the first row, so no section's card starts on the toolbar.
        return sliced ? (
          <CardSlice edge={rowEdgeOf(index, section.data.length, false)}>{row}</CardSlice>
        ) : (
          row
        );
      }}
    />
  );
}

function LetterRowList({
  props,
  shared,
  sections,
  sliced,
}: {
  readonly props: DataTableProps;
  readonly shared: SharedListProps;
  readonly sections: LetterSection[];
  readonly sliced: boolean;
}): ReactNode {
  return (
    <SectionList
      {...shared}
      sections={sections}
      stickySectionHeadersEnabled={Platform.OS === "ios"}
      keyExtractor={(row) => row.id}
      renderSectionHeader={({ section }) => <ListLetterHeader letter={section.letter} />}
      renderItem={({ item, index, section }) => {
        const row = (
          <ListRow
            props={props}
            row={item}
            first={index === 0}
            last={index === section.data.length - 1}
          />
        );
        return sliced ? (
          <CardSlice edge={rowEdgeOf(index, section.data.length, false)}>{row}</CardSlice>
        ) : (
          row
        );
      }}
    />
  );
}

// Facets, date filters, bulk selection, cell editors, sorting, totals, export, pinning,
// row tone/muted/struck/fill and the other table-only props are not part of the native row list
export function NativeDataTable(props: DataTableProps): ReactNode {
  const styles = useThemedStyles(tableStyles);
  const t = useTranslation();
  // A swiped row is gone from the list at once, so a list left with none shows its empty state while the delete waits.
  const { hiding, visibleRows: rows } = useRowHiding(props.rows);
  const inset = useInsetList();
  const { selection, bar } = useListSelection(props);
  const { toolbarTitle, end, startInList, hasToolbar, searchText, create, ownsHeader } =
    useScreenListHeader(props, bar === undefined ? undefined : headerSelectionOf(bar, t));
  const collapsingTitle = useCollapsingTitle(ownsHeader);
  const { serverGroups } = props;
  const grouped = useMemo(
    () =>
      serverGroups === undefined
        ? undefined
        : { owner: serverGroups, sections: sectionsOf(props.rows, serverGroups, rows) },
    [serverGroups, props.rows, rows],
  );
  const locale = useOptionalLocale();
  const { columns, sort } = props;
  const letterSections = useMemo(
    () =>
      serverGroups === undefined && isSortedAscendingByTitle(columns, sort)
        ? letterSectionsOf(rows, columns, locale, t)
        : undefined,
    [serverGroups, columns, sort, rows, locale, t],
  );
  const hasSections = grouped !== undefined || letterSections !== undefined;
  // Android always draws the inset list from slices; on iOS only a sectioned list does, one card per section.
  const sliced = inset && (Platform.OS === "android" || hasSections);
  const emptyOnPage = Platform.OS === "android";
  const toolbar = hasToolbar
    ? toolbarOf({
        title: toolbarTitle,
        start: startInList,
        end,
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
    searchText,
    create,
    inset,
    sliced,
    emptyOnPage,
  });
  let list: ReactNode;
  if (grouped !== undefined) {
    list = (
      <GroupedRowList props={props} shared={sharedListProps} grouped={grouped} sliced={sliced} />
    );
  } else if (letterSections !== undefined) {
    list = (
      <LetterRowList
        props={props}
        shared={sharedListProps}
        sections={letterSections}
        sliced={sliced}
      />
    );
  } else {
    list = (
      <FlatRowList
        props={props}
        shared={sharedListProps}
        rows={rows}
        sliced={sliced}
        hasToolbar={toolbar !== undefined}
      />
    );
  }
  return (
    <RowHidingContext value={hiding}>
      <ListFrame
        selection={selection}
        inListBar={ownsHeader ? undefined : bar}
        selecting={bar !== undefined}
        create={ownsHeader ? create : undefined}
      >
        {list}
      </ListFrame>
    </RowHidingContext>
  );
}
