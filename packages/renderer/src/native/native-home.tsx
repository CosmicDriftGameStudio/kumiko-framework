import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type HostInstance,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  View,
} from "react-native";
import type { AppSchema } from "../app/feature-schema.ts";
import { type NavApi, type NavRoute, type NavTarget, resolveTarget, useNav } from "../app/nav.tsx";
import { navigateWithReturnTo } from "../app/return-to.tsx";
import { navigateTargetAllows } from "../app/screen-access.ts";
import { useUserRoles } from "../context/user-roles-context.tsx";
import type { NavNode } from "../headless/index.ts";
import { isCapReached, useCapUsage } from "../hooks/use-create-cap-reached.ts";
import { useTranslation } from "../index.ts";
import { AccountRow } from "./account-row.tsx";
import { OfflineNoticeProvider } from "./dashboard-offline-notice.tsx";
import { FAB_CLEARANCE, isScrolledAway, NativeFab } from "./fab.tsx";
import { type HeaderButtonSpec, searchHintOf } from "./header-bridge.ts";
import {
  createButtonFromEntries,
  createFabTargetsOf,
  createMenuButtonOf,
  type HomeCreateEntry,
} from "./home-create-menu.ts";
import { type HomeDashboard, homeGroupsOf, sidebarGroupsOf } from "./home-groups.ts";
import { type HomeListTarget, homeListTargetOf } from "./home-lists.ts";
import { homeStyles, RevealRowContext, SidebarLookContext } from "./home-parts.tsx";
import { HomeNoticeContext } from "./home-screen-context.ts";
import { SearchEmpty, SearchResults, useCrossListSearch } from "./home-search.tsx";
import { HomeSearchPage, useSearchPageState } from "./home-search-page.tsx";
import { HomeSections } from "./home-sections.tsx";
import { GapCollectorProvider } from "./placeholders.tsx";
import { ScreenHeaderContext, useLargeTitle } from "./screen-header.ts";
import { ScreenRefreshContext, useScreenRefresh } from "./screen-refresh.tsx";
import { useReloadOnReturn } from "./screen-return.ts";
import { useSearchCapsuleContentInset } from "./search-capsule-inset.ts";
import { ACCOUNT_SCREEN_ID, HOME_SCREEN_ID, useGapBoard } from "./shell-shared.ts";
import { shellStyles } from "./shell-styles.ts";
import { SidebarSearchRow } from "./sidebar-search.tsx";
import { useSystemControls } from "./system-controls.ts";
import { useNativeTheme, useThemedStyles } from "./theme.tsx";

// The sidebar column shows what lies behind it (system glass or the drawn column tone), so its list paints no page background.
const fillWithoutBackground = { flex: 1 } as const;

// The system search field and the plus belong to the navigation header, so the screen hands them over like a list does.
// With `inList` the sidebar draws both itself and the header only keeps its large title.
function useStartPageHeader(
  createButton: HeaderButtonSpec | undefined,
  inSidebar: boolean,
  inList: boolean,
): string {
  const header = useContext(ScreenHeaderContext);
  const t = useTranslation();
  const [query, setQuery] = useState("");
  const placeholder = searchHintOf(t("kumiko.list.search-placeholder"));
  useLargeTitle(header);
  useEffect(() => {
    if (inList) return;
    header?.setSpec({
      search: {
        placeholder,
        onChangeText: setQuery,
        ...(inSidebar && { placement: "stacked" as const }),
      },
      ...(createButton !== undefined && { buttons: [createButton] }),
    });
    return () => header?.setSpec({});
  }, [header, placeholder, createButton, inSidebar, inList]);
  return inList ? "" : query;
}

/** The menu as the wide layout's sidebar: a pick selects what the detail column shows instead of pushing a page. */
export type SidebarSelection = {
  readonly selectedScreenId: string;
  readonly onSelect: (route: NavRoute) => void;
  /** The system split gives the sidebar no navigation bar of ours, so search and plus sit at the top of the list. */
  readonly searchInList?: boolean;
};

/** The menu's lists with the title of their group (the plus menu sections by it), and by menu entry. */
function useMenuLists(
  nodes: readonly NavNode[],
  features: AppSchema["features"],
  hiddenQualifiedName: string | undefined,
) {
  const t = useTranslation();
  const userRoles = useUserRoles();
  const lists = useMemo(
    () =>
      homeGroupsOf(nodes, t, "", hiddenQualifiedName).flatMap((group) =>
        group.entries.flatMap((entry) => {
          const target = homeListTargetOf(entry, features, userRoles);
          return target === undefined ? [] : [{ ...target, section: group.title }];
        }),
      ),
    [nodes, t, features, hiddenQualifiedName, userRoles],
  );
  const targets = useMemo(
    () =>
      new Map<string, HomeListTarget>(lists.map((target) => [target.entry.qualifiedName, target])),
    [lists],
  );
  return { lists, targets };
}

/** Brings a row that hands itself over into the visible part of the scroll view. */
function useScrollReveal() {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const viewport = useRef({ offset: 0, height: 0 });
  const revealRow = useCallback((row: HostInstance) => {
    const content = scrollRef.current?.getInnerViewRef();
    if (content === undefined || content === null) return;
    row.measureLayout(
      // The inner view is the ScrollView's content container; measureLayout takes a native handle.
      content,
      (_x, y, _width, height) => {
        const { offset, height: visible } = viewport.current;
        if (visible === 0) return;
        if (y < offset) scrollRef.current?.scrollTo({ y, animated: true });
        else if (y + height > offset + visible) {
          scrollRef.current?.scrollTo({ y: y + height - visible, animated: true });
        }
      },
      () => {},
    );
  }, []);
  return { scrollRef, viewport, revealRow };
}

/** Android: the start page's floating "new" button over the scrolling menu; iOS has the plus in its bar. */
function HomeFrame({
  createButton,
  compactCreate,
  children,
}: {
  readonly compactCreate: boolean;
  readonly createButton: HeaderButtonSpec | undefined;
  readonly children: ReactNode;
}): ReactNode {
  if (Platform.OS !== "android") return children;
  return (
    <View style={fillWithoutBackground}>
      {children}
      {createButton === undefined ? null : (
        <NativeFab
          label={createButton.label}
          targets={createFabTargetsOf(createButton)}
          compact={compactCreate}
        />
      )}
    </View>
  );
}

const belowFabStyle = { paddingBottom: FAB_CLEARANCE } as const;

/** Opens a screen: pushed on the start page, picked in the sidebar. */
function useOpeners(
  nav: NavApi,
  onSelect: ((route: NavRoute) => void) | undefined,
  features: AppSchema["features"],
) {
  const openScreen = useCallback(
    (screenId: string) =>
      onSelect === undefined
        ? navigateWithReturnTo(nav, { screenId }, { screenId: HOME_SCREEN_ID })
        : onSelect({ screenId }),
    [nav, onSelect],
  );
  const openTarget = useCallback(
    (target: NavTarget) =>
      onSelect === undefined
        ? navigateWithReturnTo(nav, target, { screenId: HOME_SCREEN_ID })
        : onSelect(resolveTarget(features, target)),
    [nav, onSelect, features],
  );
  return { openScreen, openTarget };
}

function useHomeCreateButton(
  createEntries: readonly HomeCreateEntry[] | undefined,
  lists: ReturnType<typeof useMenuLists>["lists"],
  features: AppSchema["features"],
  openScreen: (screenId: string) => void,
) {
  const t = useTranslation();
  const { sfSymbolFor } = useSystemControls();
  const cappedLists = lists.filter((list) =>
    list.creates.some((create) => create.createCap !== undefined),
  );
  const capUsage = useCapUsage(
    cappedLists.length > 0,
    cappedLists.flatMap((list) => list.entityName ?? []),
  );
  const capReachedLabel = t("kumiko.list.createCapReached");
  const userRoles = useUserRoles();
  const createButton = useMemo(
    () =>
      createEntries === undefined
        ? createMenuButtonOf(
            lists,
            t,
            t("kumiko.native.home.create"),
            openScreen,
            sfSymbolFor,
            (cap) => (isCapReached(capUsage, cap) ? capReachedLabel : undefined),
          )
        : createButtonFromEntries(
            // hidden/visibleScreens do not apply: the app names these entries on purpose.
            createEntries.filter((entry) =>
              navigateTargetAllows({ screen: entry.screenId }, features, userRoles),
            ),
            t,
            t("kumiko.native.home.create"),
            openScreen,
            sfSymbolFor,
          ),
    [
      createEntries,
      features,
      userRoles,
      lists,
      t,
      openScreen,
      sfSymbolFor,
      capUsage,
      capReachedLabel,
    ],
  );
  return createButton;
}

function useHomeSearch(
  sidebar: SidebarSelection | undefined,
  createButton: ReturnType<typeof useHomeCreateButton>,
) {
  // Android draws the search as a pill above the cards, like the system settings.
  const searchInList = sidebar?.searchInList === true || Platform.OS === "android";
  const headerQuery = useStartPageHeader(createButton, sidebar !== undefined, searchInList);
  const [listQuery, setListQuery] = useState("");
  return { searchInList, setListQuery, query: searchInList ? listQuery : headerQuery };
}

// An app with its own look leads with its state; the account moves to the end like a settings entry.
function useAccountLast(inSidebar: boolean): boolean {
  return useNativeTheme().brandLook === true && !inSidebar;
}

function HomeSearchOutcome({
  nothingFound,
  ...results
}: ComponentProps<typeof SearchResults> & { readonly nothingFound: boolean }): ReactNode {
  const t = useTranslation();
  return (
    <>
      <SearchResults {...results} />
      {nothingFound ? <SearchEmpty label={t("kumiko.native.home.searchEmpty")} /> : null}
    </>
  );
}

export function HomeList({
  nodes,
  features,
  homeDashboard,
  sidebar,
  createEntries,
  menuInBar = false,
}: {
  readonly nodes: readonly NavNode[];
  readonly features: AppSchema["features"];
  /** Set when the start page is a dashboard: drawn above the menu, its entry left out of the groups. */
  readonly homeDashboard: HomeDashboard | undefined;
  /** The app's own plus entries; set, they replace the ones derived from the lists. */
  readonly createEntries?: readonly HomeCreateEntry[] | undefined;
  /** The bottom bar holds the whole menu, so a start page with a dashboard lists none of it. */
  readonly menuInBar?: boolean;
  /** Set in the sidebar: the home dashboard is the first entry instead of a card above the menu. */
  readonly sidebar?: SidebarSelection | undefined;
}): ReactNode {
  const nav = useNav();
  const styles = useThemedStyles(shellStyles);
  const home = useThemedStyles(homeStyles);
  const t = useTranslation();
  const hiddenQualifiedName = homeDashboard?.entry.qualifiedName;
  const { lists, targets } = useMenuLists(nodes, features, hiddenQualifiedName);
  const onSelect = sidebar?.onSelect;
  const inSidebar = sidebar !== undefined;
  const { openScreen, openTarget } = useOpeners(nav, onSelect, features);
  const createButton = useHomeCreateButton(createEntries, lists, features, openScreen);
  const HomeNotice = useContext(HomeNoticeContext);
  const { searchPageOpen, openSearchPage, closeSearchPage } = useSearchPageState(inSidebar);
  const { searchInList, query, setListQuery } = useHomeSearch(sidebar, createButton);
  const searching = query.trim() !== "";
  const groups = useMemo(
    () =>
      inSidebar
        ? sidebarGroupsOf(nodes, t, query, homeDashboard)
        : homeGroupsOf(nodes, t, query, hiddenQualifiedName),
    [nodes, t, query, hiddenQualifiedName, inSidebar, homeDashboard],
  );
  const { pending, hits } = useCrossListSearch(lists, query);
  // In the sidebar the search sits on top (stacked), so no capsule floats over the list.
  const searchInset = useSearchCapsuleContentInset(!searchInList && !inSidebar);
  // A search still finds menu entries.
  const menuHidden = menuInBar && homeDashboard !== undefined && !searching;
  const { scrollRef, viewport, revealRow } = useScrollReveal();
  const [scrolled, setScrolled] = useState(false);
  const refresh = useScreenRefresh(true);
  useReloadOnReturn(refresh.reload);
  const accountLast = useAccountLast(inSidebar);
  const accountRow = <AccountRow onPress={() => openScreen(ACCOUNT_SCREEN_ID)} />;
  const hasFab = Platform.OS === "android" && createButton !== undefined;
  return (
    <GapCollectorProvider collector={useGapBoard().collectorFor(HOME_SCREEN_ID)}>
      <ScreenRefreshContext value={refresh.registry}>
        <SidebarLookContext value={inSidebar}>
          <RevealRowContext value={revealRow}>
            <HomeFrame
              createButton={createButton}
              // Above a bottom bar the labelled button would cover the figures of the dashboard's rows.
              compactCreate={scrolled || (menuInBar && homeDashboard !== undefined)}
            >
              <ScrollView
                ref={scrollRef}
                scrollEventThrottle={16}
                onScroll={(event) => {
                  viewport.current.offset = event.nativeEvent.contentOffset.y;
                  setScrolled(isScrolledAway(event));
                }}
                onLayout={(event) => {
                  viewport.current.height = event.nativeEvent.layout.height;
                }}
                testID="nav-list"
                refreshControl={refresh.pullToRefresh}
                style={inSidebar ? fillWithoutBackground : styles.fill}
                contentContainerStyle={hasFab ? belowFabStyle : undefined}
                contentInsetAdjustmentBehavior="automatic"
                contentInset={searchInset}
                keyboardShouldPersistTaps="handled"
              >
                <OfflineNoticeProvider>
                  {HomeNotice === undefined ? null : <HomeNotice />}
                  {searchInList ? (
                    <SidebarSearchRow
                      placeholder={searchHintOf(t("kumiko.list.search-placeholder"))}
                      onChangeText={setListQuery}
                      createButton={createButton}
                      onOpen={openSearchPage}
                    />
                  ) : null}
                  {(searching && inSidebar) || accountLast || menuHidden ? null : accountRow}
                  <HomeSections
                    dashboard={searching || inSidebar ? undefined : homeDashboard}
                    groups={menuHidden ? [] : groups}
                    targets={targets}
                    sidebar={sidebar}
                  />
                  {searching ? (
                    <HomeSearchOutcome
                      hits={hits}
                      features={features}
                      onOpen={openTarget}
                      nothingFound={!pending && hits.length === 0 && groups.length === 0}
                    />
                  ) : null}
                  {accountLast && !searching && !menuHidden ? accountRow : null}
                  <View style={home.bottom} />
                </OfflineNoticeProvider>
              </ScrollView>
              <HomeSearchPage
                open={searchPageOpen}
                onClose={closeSearchPage}
                nodes={nodes}
                features={features}
                lists={lists}
                targets={targets}
                hiddenQualifiedName={hiddenQualifiedName}
                openTarget={openTarget}
              />
            </HomeFrame>
          </RevealRowContext>
        </SidebarLookContext>
      </ScreenRefreshContext>
    </GapCollectorProvider>
  );
}
