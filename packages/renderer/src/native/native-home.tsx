import {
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
import type { AppSchema, WorkspaceSchema } from "../app/feature-schema.ts";
import { type NavApi, type NavRoute, type NavTarget, resolveTarget, useNav } from "../app/nav.tsx";
import { navigateWithReturnTo } from "../app/return-to.tsx";
import { workspaceLabel } from "../app/workspace-access.ts";
import { useUserRoles } from "../context/user-roles-context.tsx";
import type { NavNode } from "../headless/index.ts";
import { useTranslation } from "../index.ts";
import { useCollapsingTitle } from "./collapsing-title.tsx";
import { FAB_CLEARANCE, NativeFab } from "./fab.tsx";
import { type HeaderButtonSpec, searchHintOf } from "./header-bridge.ts";
import { createFabTargetsOf, createMenuButtonOf } from "./home-create-menu.ts";
import { type HomeDashboard, homeGroupsOf, sidebarGroupsOf } from "./home-groups.ts";
import { type HomeListTarget, homeListTargetOf } from "./home-lists.ts";
import { Group, homeStyles, RevealRowContext, Row, SidebarLookContext } from "./home-parts.tsx";
import { SearchEmpty, SearchResults, useCrossListSearch } from "./home-search.tsx";
import { HomeSearchPage, useSearchPageState } from "./home-search-page.tsx";
import { HomeSections } from "./home-sections.tsx";
import { GapCollectorProvider } from "./placeholders.tsx";
import { ScreenHeaderContext } from "./screen-header.ts";
import { HOME_SCREEN_ID, useGapBoard } from "./shell-shared.ts";
import { shellStyles } from "./shell-styles.ts";
import { SidebarSearchRow } from "./sidebar-search.tsx";
import { useSystemControls } from "./system-controls.ts";
import { useThemedStyles } from "./theme.tsx";

// The sidebar column shows what lies behind it (system glass or the drawn column tone), so its list paints no page background.
const sidebarFill = { flex: 1 } as const;

function WorkspaceSection({
  workspaces,
  activeId,
  onSelect,
}: {
  readonly workspaces: readonly WorkspaceSchema[];
  readonly activeId: string | undefined;
  readonly onSelect: (workspaceId: string) => void;
}): ReactNode {
  const t = useTranslation();
  return (
    <View testID="workspace-list">
      <Group title={t("kumiko.native.workspaces")}>
        {workspaces.map((workspace, index) => {
          const { id } = workspace.definition;
          return (
            <Row
              key={id}
              testID={`workspace-${id}`}
              label={workspaceLabel(t, workspace)}
              selected={id === activeId}
              ruled={index > 0}
              chevron={false}
              onPress={() => onSelect(id)}
            />
          );
        })}
      </Group>
    </View>
  );
}

export type WorkspaceChoice = {
  readonly workspaces: readonly WorkspaceSchema[];
  readonly activeId: string | undefined;
  readonly onSelect: (workspaceId: string) => void;
};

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
  useEffect(() => {
    header?.enableLargeTitle();
  }, [header]);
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
): {
  readonly lists: readonly HomeListTarget[];
  readonly targets: ReadonlyMap<string, HomeListTarget>;
} {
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

function SignOutGroup({
  hidden,
  onSignOut,
}: {
  readonly hidden: boolean;
  readonly onSignOut: () => void;
}): ReactNode {
  const t = useTranslation();
  if (hidden) return null;
  return (
    <Group title={undefined}>
      <Row
        testID="sign-out"
        label={t("kumiko.native.signOut")}
        ruled={false}
        chevron={false}
        onPress={onSignOut}
      />
    </Group>
  );
}

/** Android: the start page's floating "new" button over the scrolling menu; iOS has the plus in its bar. */
function HomeFrame({
  createButton,
  children,
}: {
  readonly createButton: HeaderButtonSpec | undefined;
  readonly children: ReactNode;
}): ReactNode {
  if (Platform.OS !== "android") return children;
  return (
    <View style={homeFrameStyle}>
      {children}
      {createButton === undefined ? null : (
        <NativeFab label={createButton.label} targets={createFabTargetsOf(createButton)} />
      )}
    </View>
  );
}

const homeFrameStyle = { flex: 1 } as const;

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

function useHomeSearch(args: {
  readonly nodes: readonly NavNode[];
  readonly lists: ReturnType<typeof useMenuLists>["lists"];
  readonly createButton: ReturnType<typeof createMenuButtonOf>;
  readonly homeDashboard: HomeDashboard | undefined;
  readonly hiddenQualifiedName: string | undefined;
  readonly sidebar: SidebarSelection | undefined;
}) {
  const { nodes, lists, createButton, homeDashboard, hiddenQualifiedName, sidebar } = args;
  const t = useTranslation();
  const inSidebar = sidebar !== undefined;
  // Android draws the search as a pill above the cards, like the system settings.
  const searchInList = sidebar?.searchInList === true || Platform.OS === "android";
  const headerQuery = useStartPageHeader(createButton, inSidebar, searchInList);
  const [listQuery, setListQuery] = useState("");
  const query = searchInList ? listQuery : headerQuery;
  const searching = query.trim() !== "";
  const groups = useMemo(
    () =>
      inSidebar
        ? sidebarGroupsOf(nodes, t, query, homeDashboard)
        : homeGroupsOf(nodes, t, query, hiddenQualifiedName),
    [nodes, t, query, hiddenQualifiedName, inSidebar, homeDashboard],
  );
  const { pending, hits } = useCrossListSearch(lists, query);
  const nothingFound = searching && !pending && hits.length === 0 && groups.length === 0;
  return { searchInList, setListQuery, searching, groups, hits, nothingFound };
}

function belowFabStyleOf(createButton: unknown): typeof belowFabStyle | undefined {
  return Platform.OS === "android" && createButton !== undefined ? belowFabStyle : undefined;
}

export function HomeList({
  nodes,
  features,
  homeDashboard,
  workspaceChoice,
  onSignOut,
  sidebar,
}: {
  readonly nodes: readonly NavNode[];
  readonly features: AppSchema["features"];
  /** Set when the start page is a dashboard: drawn above the menu, its entry left out of the groups. */
  readonly homeDashboard: HomeDashboard | undefined;
  /** Absent when there is nothing to choose between. */
  readonly workspaceChoice: WorkspaceChoice | undefined;
  readonly onSignOut: () => void;
  /** Set in the sidebar: the home dashboard is the first entry instead of a card above the menu. */
  readonly sidebar?: SidebarSelection | undefined;
}): ReactNode {
  const nav = useNav();
  const { sfSymbolFor } = useSystemControls();
  const styles = useThemedStyles(shellStyles);
  const home = useThemedStyles(homeStyles);
  const t = useTranslation();
  const hiddenQualifiedName = homeDashboard?.entry.qualifiedName;
  const { lists, targets } = useMenuLists(nodes, features, hiddenQualifiedName);
  const onSelect = sidebar?.onSelect;
  const inSidebar = sidebar !== undefined;
  const { openScreen, openTarget } = useOpeners(nav, onSelect, features);
  const createButton = useMemo(
    () => createMenuButtonOf(lists, t, t("kumiko.native.home.create"), openScreen, sfSymbolFor),
    [lists, t, openScreen, sfSymbolFor],
  );
  const collapsingTitle = useCollapsingTitle(!inSidebar);
  const { searchPageOpen, openSearchPage, closeSearchPage } = useSearchPageState(inSidebar);
  const { searchInList, setListQuery, searching, groups, hits, nothingFound } = useHomeSearch({
    nodes,
    lists,
    createButton,
    homeDashboard,
    hiddenQualifiedName,
    sidebar,
  });
  const { scrollRef, viewport, revealRow } = useScrollReveal();
  return (
    <GapCollectorProvider collector={useGapBoard().collectorFor(HOME_SCREEN_ID)}>
      <SidebarLookContext value={inSidebar}>
        <RevealRowContext value={revealRow}>
          <HomeFrame createButton={createButton}>
            <ScrollView
              ref={scrollRef}
              scrollEventThrottle={16}
              onScroll={(event) => {
                viewport.current.offset = event.nativeEvent.contentOffset.y;
                collapsingTitle.onScroll?.(event);
              }}
              onLayout={(event) => {
                viewport.current.height = event.nativeEvent.layout.height;
              }}
              testID="nav-list"
              style={inSidebar ? sidebarFill : styles.fill}
              contentContainerStyle={belowFabStyleOf(createButton)}
              contentInsetAdjustmentBehavior="automatic"
              keyboardShouldPersistTaps="handled"
            >
              {collapsingTitle.largeTitle}
              {searchInList ? (
                <SidebarSearchRow
                  placeholder={searchHintOf(t("kumiko.list.search-placeholder"))}
                  onChangeText={setListQuery}
                  createButton={createButton}
                  onOpen={openSearchPage}
                />
              ) : null}
              {workspaceChoice === undefined ? null : <WorkspaceSection {...workspaceChoice} />}
              <HomeSections
                dashboard={searching || inSidebar ? undefined : homeDashboard}
                groups={groups}
                targets={targets}
                sidebar={sidebar}
              />
              {searching ? (
                <SearchResults hits={hits} features={features} onOpen={openTarget} />
              ) : null}
              {nothingFound ? <SearchEmpty label={t("kumiko.native.home.searchEmpty")} /> : null}
              <SignOutGroup hidden={searching && inSidebar} onSignOut={onSignOut} />
              <View style={home.bottom} />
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
    </GapCollectorProvider>
  );
}
