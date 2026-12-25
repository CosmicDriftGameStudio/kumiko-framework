import {
  CommonActions,
  NavigationContainer,
  type NavigationState,
  useNavigationContainerRef,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import {
  type ComponentType,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { StyleSheet, View } from "react-native";
import type { FeatureSchema } from "../app/feature-schema.ts";
import {
  formatPath,
  type NavApi,
  type NavigateOptions,
  NavOverrideProvider,
  NavProvider,
  type NavRoute,
  type NavTarget,
  resolveTarget,
} from "../app/nav.tsx";
import { lastSegment } from "../app/qn.ts";
import { RouteMemoryScope, type RouteMemoryStore } from "../context/route-memory-context.tsx";
import { useTranslation } from "../i18n.tsx";
import { AboveBottomBar, BottomBar, useKeyboardShown } from "./bottom-bar.tsx";
import { areaOf, type BottomBarConfig, stackAfterSwitch } from "./bottom-bar-areas.ts";
import { CollapsingTitleContext } from "./collapsing-title.tsx";
import {
  type DetailSectionTarget,
  InsetListContext,
  OpenDetailSectionContext,
} from "./detail-section-context.ts";
import { sheetStoreOf, useHeaderBridge } from "./header-bridge.ts";
import { PageTransitionsContext } from "./kept-large-title.ts";
import {
  createNavigationBuffer,
  mergeSearchParams,
  type NavigationBuffer,
  type PlanRoute,
  type SearchParams,
} from "./navigation-plan.ts";
import { type Dispatcher, runNavigation, type StackPosition } from "./navigation-run.ts";
import {
  initialStateOf,
  isScreenParams,
  type StackRoute,
  stackOfState,
  topScreenOf,
} from "./navigation-stack.ts";
import { navigationThemeOf } from "./navigation-theme.ts";
import { RowDetailScreen, rowDetailTitleOptions } from "./row-detail-screen.tsx";
import {
  createRowDetailStore,
  type RowDetail,
  RowDetailContext,
  type RowDetailStore,
} from "./row-detail-store.ts";
import {
  headingFontOf,
  largeTitleOptions,
  pageLookOptions,
  ScreenHeaderContext,
  withHeadingFont,
} from "./screen-header.ts";
import { returnSubscriptionOf, ScreenReturnContext } from "./screen-return.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { stackEntryOptions } from "./sheet-header.tsx";
import { SheetHeaderContext } from "./sheet-header-context.ts";
import { SidebarVisibleContext } from "./sidebar-visible-context.ts";
import { useNativeTheme } from "./theme.tsx";

export type ScreenParams = {
  readonly workspaceId?: string;
  readonly screenId: string;
  readonly entityId?: string;
  readonly searchParams?: SearchParams;
};

type NativeStackParams = {
  screen: ScreenParams;
  rowDetail: { readonly detailKey: string };
  detailSection: DetailSectionTarget;
};

export type NativePresentation = "card" | "sheet";

// Stable default so consumers comparing searchParams by reference do not re-render.
const NO_SEARCH_PARAMS: SearchParams = {};

const Stack = createNativeStackNavigator<NativeStackParams>();
const layoutStyles = StyleSheet.create({ fill: { flex: 1 } });

export function routeOf(params: ScreenParams): NavRoute {
  return {
    ...(params.workspaceId !== undefined && { workspaceId: params.workspaceId }),
    screenId: params.screenId,
    ...(params.entityId !== undefined && { entityId: params.entityId }),
  };
}

function paramsOf(route: NavRoute, searchParams?: SearchParams): ScreenParams {
  return searchParams === undefined ? route : { ...route, searchParams };
}

type NavApiActions = {
  readonly buffer: NavigationBuffer<ScreenParams>;
  readonly setParams: (params: Partial<ScreenParams>) => void;
};

export function buildNavApi(
  features: readonly FeatureSchema[],
  current: ScreenParams,
  actions: NavApiActions,
): NavApi {
  const searchParams = current.searchParams ?? NO_SEARCH_PARAMS;
  // Toolbar actions declare qualified ids; the stack and ScreenEntry key screens by the short id, as web paths do.
  const toParams = (target: NavTarget, options?: NavigateOptions): ScreenParams => {
    const resolved = resolveTarget(features, target);
    return paramsOf(
      { ...resolved, screenId: lastSegment(resolved.screenId) },
      options?.searchParams,
    );
  };
  return {
    route: routeOf(current),
    navigate: (target, options) => actions.buffer.queue("push", toParams(target, options)),
    replace: (target, options) => actions.buffer.queue("replace", toParams(target, options)),
    hrefFor: (target) => formatPath(resolveTarget(features, target)),
    searchParams,
    setSearchParams: (updates) => {
      if (actions.buffer.mergeSearchParams(updates)) return;
      actions.setParams({ searchParams: mergeSearchParams(searchParams, updates) });
    },
  };
}

function positionOf(state: NavigationState, currentKey: string): StackPosition {
  return { routes: planRoutesOf(state), keys: state.routes.map((route) => route.key), currentKey };
}

function planRoutesOf(state: NavigationState): readonly PlanRoute[] {
  return state.routes.flatMap((route) =>
    isScreenParams(route.params) ? [{ key: route.key, target: route.params }] : [],
  );
}

type EntryProps = NativeStackScreenProps<NativeStackParams, "screen"> & {
  readonly features: readonly FeatureSchema[];
  readonly renderScreen: (route: NavRoute) => ReactNode;
  readonly presentationFor: ((route: NavRoute) => NativePresentation) | undefined;
  readonly isFormRoute: ((route: NavRoute) => boolean) | undefined;
  readonly rowDetails: RowDetailStore;
  readonly titleFor: (route: NavRoute) => string;
  readonly hideBack: boolean;
};

type EntryNavigation = Dispatcher & {
  readonly getState: () => NavigationState;
  readonly setParams: (params: Partial<ScreenParams>) => void;
};

function useEntryNav(
  features: readonly FeatureSchema[],
  params: ScreenParams,
  navigation: EntryNavigation,
  routeKey: string,
  isForm: boolean,
): NavApi {
  return useMemo(
    () =>
      buildNavApi(features, params, {
        buffer: createNavigationBuffer<ScreenParams>((buffered) =>
          runNavigation(
            navigation,
            positionOf(navigation.getState(), routeKey),
            buffered,
            isForm,
            true,
          ),
        ),
        setParams: (next) => navigation.setParams(next),
      }),
    [features, params, navigation, routeKey, isForm],
  );
}

function DetailSectionScreen({
  route,
  navigation,
  features,
  renderDetailSection,
  rowDetails,
}: NativeStackScreenProps<NativeStackParams, "detailSection"> & {
  readonly features: readonly FeatureSchema[];
  readonly rowDetails: RowDetailStore;
  readonly renderDetailSection: ((target: DetailSectionTarget) => ReactNode) | undefined;
}): ReactNode {
  const target = route.params;
  const { screenId, entityId } = target;
  const params = useMemo(
    (): ScreenParams => ({ screenId, ...(entityId !== undefined && { entityId }) }),
    [screenId, entityId],
  );
  // The page has no params of its own to change; the record's page below keeps them.
  const entryNavigation = useMemo(
    (): EntryNavigation => ({
      dispatch: (action) => navigation.dispatch(action),
      getState: () => navigation.getState(),
      setParams: () => undefined,
    }),
    [navigation],
  );
  const nav = useEntryNav(features, params, entryNavigation, route.key, false);
  const header = useHeaderBridge(navigation, largeTitleOptions);
  const onReturn = useMemo(() => returnSubscriptionOf(navigation), [navigation]);
  const openRowDetail = useCallback(
    (detail: RowDetail) => navigation.navigate("rowDetail", { detailKey: rowDetails.put(detail) }),
    [navigation, rowDetails],
  );
  return (
    <NavOverrideProvider value={nav}>
      <ScreenHeaderContext value={header}>
        <RowDetailContext value={openRowDetail}>
          <ScreenTitleContext value={target.title}>
            <ScreenReturnContext value={onReturn}>
              <PageTransitionsContext value={navigation}>
                <InsetListContext value>{renderDetailSection?.(target)}</InsetListContext>
              </PageTransitionsContext>
            </ScreenReturnContext>
          </ScreenTitleContext>
        </RowDetailContext>
      </ScreenHeaderContext>
    </NavOverrideProvider>
  );
}

// One stack entry: its NavApi reads this entry's own params, so a list that stays
// mounted below a detail keeps its route and page.
function StackEntry({
  route,
  navigation,
  features,
  renderScreen,
  presentationFor,
  isFormRoute,
  rowDetails,
  titleFor,
  hideBack,
}: EntryProps): ReactNode {
  const params = route.params;
  const isSheet = presentationFor?.(routeOf(params)) === "sheet";
  const isForm = isSheet || isFormRoute?.(routeOf(params)) === true;
  const nav = useEntryNav(features, params, navigation, route.key, isForm);
  const title = titleFor(routeOf(params));
  const header = useHeaderBridge(navigation, largeTitleOptions, title, hideBack);
  const sheetStore = useMemo(() => sheetStoreOf(header), [header]);
  const onReturn = useMemo(() => returnSubscriptionOf(navigation), [navigation]);
  const openRowDetail = useCallback(
    (detail: RowDetail) => navigation.navigate("rowDetail", { detailKey: rowDetails.put(detail) }),
    [navigation, rowDetails],
  );
  const openDetailSection = useCallback(
    (target: DetailSectionTarget) => navigation.navigate("detailSection", target),
    [navigation],
  );
  return (
    <NavOverrideProvider value={nav}>
      <SheetHeaderContext value={isSheet ? sheetStore : undefined}>
        <ScreenHeaderContext value={isSheet ? undefined : header}>
          <CollapsingTitleContext value={isSheet ? undefined : header.collapsing}>
            <RowDetailContext value={openRowDetail}>
              <OpenDetailSectionContext value={openDetailSection}>
                <ScreenReturnContext value={onReturn}>
                  <PageTransitionsContext value={navigation}>
                    {renderScreen(routeOf(params))}
                  </PageTransitionsContext>
                </ScreenReturnContext>
              </OpenDetailSectionContext>
            </RowDetailContext>
          </CollapsingTitleContext>
        </ScreenHeaderContext>
      </SheetHeaderContext>
    </NavOverrideProvider>
  );
}

export type NativeNavigationProps = {
  readonly initialRoute: NavRoute;
  /** Pages to start with instead of `initialRoute`, keys included, so their route memory stays theirs. */
  readonly initialStack?: readonly StackRoute[];
  /** The page memory pages keep through the navigation being rebuilt; without one they keep nothing. */
  readonly routeMemory?: RouteMemoryStore;
  /** Row detail pages are looked up here; pass one that outlives the navigation to carry its pages over. */
  readonly rowDetails?: RowDetailStore;
  readonly features: readonly FeatureSchema[];
  readonly renderScreen: (route: NavRoute) => ReactNode;
  /** The page behind a row of a record's detail, which lists one related section. */
  readonly renderDetailSection?: (target: DetailSectionTarget) => ReactNode;
  readonly titleFor: (route: NavRoute) => string;
  /** "sheet" opens the screen as a modal sheet over the one below; default "card". */
  readonly presentationFor?: (route: NavRoute) => NativePresentation;
  /** Screens that are a form to submit; leaving one for a new page replaces it, so back never returns to it. */
  readonly isFormRoute?: (route: NavRoute) => boolean;
  /** Routes whose bar shows a large title from the start. */
  readonly largeTitleFor?: (route: NavRoute) => boolean;
  /** Rendered below the stack inside the NavProvider, e.g. a tab bar that navigates. */
  readonly footer?: ReactNode;
  /** A fixed bar below the pages that switches between areas and keeps each area's way back. */
  readonly bottomBar?: BottomBarConfig | undefined;
  /** Wraps the content of every page, e.g. to keep it clear of a floating sidebar. */
  readonly ScreenFrame?: ComponentType<{ readonly children: ReactNode }>;
  /** Pages the sidebar beside this stack lists itself; while it is shown they need no back arrow. */
  readonly isSidebarTarget?: (route: NavRoute) => boolean;
  /** Called with the whole stack whenever it changes, e.g. to mark the top page in a sidebar. */
  readonly onStackChange?: (stack: readonly StackRoute[]) => void;
  /** The pages paint no background of their own, so what lies behind (a system sidebar's glass, a drawn column's tone) shows. */
  readonly transparent?: boolean;
};

function RouteScope({
  store,
  routeKey,
  children,
}: {
  readonly store: RouteMemoryStore | undefined;
  readonly routeKey: string;
  readonly children: ReactNode;
}): ReactNode {
  return store === undefined ? (
    children
  ) : (
    <RouteMemoryScope store={store} routeKey={routeKey}>
      {children}
    </RouteMemoryScope>
  );
}

// Apps without a bar keep the tree they had.
function InsetScope({
  barShown,
  children,
}: {
  readonly barShown: boolean | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return barShown === undefined ? (
    children
  ) : (
    <AboveBottomBar barShown={barShown}>{children}</AboveBottomBar>
  );
}

function PlainFrame({ children }: { readonly children: ReactNode }): ReactNode {
  return children;
}

// No deep linking, no tabs, no workspace switching; one stack screen carries every route.
export function NativeNavigation({
  initialRoute,
  initialStack,
  routeMemory,
  rowDetails: sharedRowDetails,
  features,
  renderScreen,
  renderDetailSection,
  titleFor,
  presentationFor,
  isFormRoute,
  largeTitleFor,
  footer,
  ScreenFrame = PlainFrame,
  bottomBar,
  isSidebarTarget,
  onStackChange,
  transparent = false,
}: NativeNavigationProps): ReactNode {
  const t = useTranslation();
  const sidebarVisible = useContext(SidebarVisibleContext);
  // Every page below counts too: a record page or a section under a listed page must stay reachable by back.
  const hidesBack = (
    params: ScreenParams,
    routeKey: string,
    stateOf: () => NavigationState,
  ): boolean => {
    if (!sidebarVisible || isSidebarTarget === undefined) return false;
    const routes = stateOf().routes;
    const own = routes.findIndex((candidate) => candidate.key === routeKey);
    const below = own === -1 ? [] : routes.slice(0, own);
    // The sidebar row opens the unfiltered page, so a filtered one is a state only back leaves.
    const isUnfilteredSidebarTarget = (candidate: ScreenParams): boolean =>
      Object.keys(candidate.searchParams ?? {}).length === 0 && isSidebarTarget(routeOf(candidate));
    return (
      isUnfilteredSidebarTarget(params) &&
      below.every(
        (candidate) =>
          candidate.name === "screen" &&
          isScreenParams(candidate.params) &&
          isUnfilteredSidebarTarget(candidate.params),
      )
    );
  };
  const containerRef = useNavigationContainerRef<NativeStackParams>();
  const [topParams, setTopParams] = useState<ScreenParams>(
    () =>
      (initialStack === undefined ? undefined : topScreenOf(initialStack)) ??
      paramsOf(initialRoute),
  );

  const [openStack, setOpenStack] = useState<readonly StackRoute[]>(() => initialStack ?? []);
  const areaMemory = useRef(new Map<string, readonly StackRoute[]>());
  const keyboardShown = useKeyboardShown();
  const barShown = bottomBar !== undefined && !keyboardShown;

  const onStateChange = useCallback(
    (state: NavigationState | undefined): void => {
      if (state === undefined) return;
      const top = state.routes[state.index];
      if (top !== undefined && isScreenParams(top.params)) setTopParams(top.params);
      const stack = stackOfState(state);
      setOpenStack(stack);
      onStackChange?.(stack);
    },
    [onStackChange],
  );

  const openArea = (screenId: string, fromMore: boolean): void => {
    if (bottomBar === undefined || !containerRef.isReady()) return;
    const rootState = containerRef.getRootState();
    if (rootState === undefined) return;
    const stack = stackOfState(rootState);
    const from = areaOf(stack, bottomBar);
    // A pick from "More" opens that page itself, not what the last one under "More" left behind.
    if (fromMore) areaMemory.current.delete(screenId);
    const next = stackAfterSwitch({
      stack,
      memory: areaMemory.current,
      from,
      to: screenId,
      isForm: (route) =>
        route.name === "screen" &&
        (isFormRoute?.(routeOf(route.params)) === true ||
          presentationFor?.(routeOf(route.params)) === "sheet"),
    });
    containerRef.reset({ ...initialStateOf(next), index: next.length - 1 });
  };

  // Used by components outside a stack entry (e.g. a custom header); entries override it.
  const outerNav = useMemo(
    () =>
      buildNavApi(features, topParams, {
        buffer: createNavigationBuffer<ScreenParams>((buffered) => {
          const state = containerRef.isReady() ? containerRef.getRootState() : undefined;
          if (state === undefined) return;
          const currentKey = state.routes[state.index]?.key;
          runNavigation(
            containerRef,
            currentKey === undefined ? undefined : positionOf(state, currentKey),
            buffered,
            presentationFor?.(routeOf(topParams)) === "sheet" ||
              isFormRoute?.(routeOf(topParams)) === true,
            false,
          );
        }),
        setParams: (next) => {
          if (containerRef.isReady()) containerRef.dispatch(CommonActions.setParams(next));
        },
      }),
    [features, topParams, containerRef, presentationFor, isFormRoute],
  );

  const theme = useNativeTheme();
  const [ownRowDetails] = useState(createRowDetailStore);
  const rowDetails = sharedRowDetails ?? ownRowDetails;
  // A stack that starts with several pages brings its own params; initialParams would be merged into every one of them.
  const [startsWithSeveralPages] = useState((initialStack?.length ?? 0) > 1);
  const [initialState] = useState(() =>
    initialStack === undefined ? undefined : initialStateOf(initialStack),
  );
  const navigationTheme = useMemo(
    () => navigationThemeOf(theme, transparent),
    [theme, transparent],
  );
  const pageLook = useMemo(
    () =>
      pageLookOptions(
        transparent ? "transparent" : theme.background,
        headingFontOf(theme),
        theme.brandLook === true,
      ),
    [theme, transparent],
  );

  return (
    <NavigationContainer
      ref={containerRef}
      onStateChange={onStateChange}
      theme={navigationTheme}
      {...(initialState !== undefined && { initialState })}
    >
      <NavProvider value={outerNav}>
        <View style={layoutStyles.fill}>
          <View style={layoutStyles.fill}>
            <InsetScope barShown={bottomBar === undefined ? undefined : barShown}>
              <Stack.Navigator screenOptions={pageLook}>
                <Stack.Screen
                  name="screen"
                  {...(!startsWithSeveralPages && { initialParams: paramsOf(initialRoute) })}
                  options={({ route, navigation }) => {
                    const page = routeOf(route.params);
                    return {
                      ...(largeTitleFor?.(page) === true &&
                        withHeadingFont(largeTitleOptions(titleFor(page)), headingFontOf(theme))),
                      ...stackEntryOptions({
                        title: titleFor(page),
                        asSheet: presentationFor?.(page) === "sheet",
                        cancelLabel: t("kumiko.actions.cancel"),
                        onCancel: () => navigation.goBack(),
                      }),
                      ...(hidesBack(route.params, route.key, navigation.getState) && {
                        headerBackVisible: false,
                      }),
                    };
                  }}
                >
                  {(props) => (
                    <ScreenFrame>
                      <RouteScope store={routeMemory} routeKey={props.route.key}>
                        <StackEntry
                          {...props}
                          features={features}
                          renderScreen={renderScreen}
                          presentationFor={presentationFor}
                          isFormRoute={isFormRoute}
                          rowDetails={rowDetails}
                          titleFor={titleFor}
                          hideBack={hidesBack(
                            props.route.params,
                            props.route.key,
                            props.navigation.getState,
                          )}
                        />
                      </RouteScope>
                    </ScreenFrame>
                  )}
                </Stack.Screen>
                <Stack.Screen
                  name="rowDetail"
                  // A row of a detail page's related card pushes its own page instead of replacing this one.
                  getId={({ params }) => params.detailKey}
                  // Large from the start: iOS leaves a large title collapsed that is switched on after the first layout.
                  options={({ route }) => ({
                    ...rowDetailTitleOptions(
                      rowDetails.get(route.params.detailKey)?.title,
                      headingFontOf(theme),
                    ),
                    headerBackButtonDisplayMode: "minimal",
                  })}
                >
                  {(props) => (
                    <ScreenFrame>
                      <RouteScope store={routeMemory} routeKey={props.route.key}>
                        <RowDetailScreen {...props} rowDetails={rowDetails} />
                      </RouteScope>
                    </ScreenFrame>
                  )}
                </Stack.Screen>
                <Stack.Screen
                  name="detailSection"
                  options={({ route }) => ({
                    title: route.params.title,
                    headerBackButtonDisplayMode: "minimal",
                  })}
                >
                  {(props) => (
                    <ScreenFrame>
                      <RouteScope store={routeMemory} routeKey={props.route.key}>
                        <DetailSectionScreen
                          {...props}
                          features={features}
                          renderDetailSection={renderDetailSection}
                          rowDetails={rowDetails}
                        />
                      </RouteScope>
                    </ScreenFrame>
                  )}
                </Stack.Screen>
              </Stack.Navigator>
            </InsetScope>
          </View>
          {footer}
          {bottomBar !== undefined && barShown ? (
            <BottomBar
              config={bottomBar}
              area={areaOf(openStack, bottomBar)}
              onOpenArea={(screenId) => openArea(screenId, false)}
              onOpenMore={(screenId) => openArea(screenId, true)}
            />
          ) : null}
        </View>
      </NavProvider>
    </NavigationContainer>
  );
}
