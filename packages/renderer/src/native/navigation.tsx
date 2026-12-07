import {
  CommonActions,
  type NavigationAction,
  NavigationContainer,
  type NavigationState,
  StackActions,
  useNavigationContainerRef,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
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
import { useTranslation } from "../i18n.tsx";
import { runAsAppInitiatedLeave } from "./app-initiated-leave.ts";
import {
  type DetailSectionTarget,
  InsetListContext,
  OpenDetailSectionContext,
} from "./detail-section-context.ts";
import { sheetStoreOf, useHeaderBridge } from "./header-bridge.ts";
import {
  type BufferedNavigation,
  createNavigationBuffer,
  entriesDownTo,
  mergeSearchParams,
  type NavigationBuffer,
  type PlanRoute,
  planNavigation,
  type SearchParams,
} from "./navigation-plan.ts";
import { navigationThemeOf } from "./navigation-theme.ts";
import { RowDetailView } from "./row-detail.tsx";
import {
  createRowDetailStore,
  type RowDetail,
  RowDetailContext,
  type RowDetailStore,
} from "./row-detail-store.ts";
import { largeTitleOptions, ScreenHeaderContext } from "./screen-header.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { stackEntryOptions } from "./sheet-header.tsx";
import { SheetHeaderContext } from "./sheet-header-context.ts";
import { useNativeTheme } from "./theme.tsx";

type ScreenParams = {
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

// A detail section carries a screenId too but is a page of its record, not a screen the plan may return to.
function isScreenParams(value: unknown): value is ScreenParams {
  return (
    typeof value === "object" &&
    value !== null &&
    "screenId" in value &&
    typeof value.screenId === "string" &&
    !("sectionId" in value)
  );
}

function routeOf(params: ScreenParams): NavRoute {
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

function buildNavApi(
  features: readonly FeatureSchema[],
  current: ScreenParams,
  actions: NavApiActions,
): NavApi {
  const searchParams = current.searchParams ?? NO_SEARCH_PARAMS;
  const toParams = (target: NavTarget, options?: NavigateOptions): ScreenParams =>
    paramsOf(resolveTarget(features, target), options?.searchParams);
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

type Dispatcher = { readonly dispatch: (action: NavigationAction) => void };

type StackPosition = {
  readonly routes: readonly PlanRoute[];
  readonly keys: readonly string[];
  readonly currentKey: string;
};

function positionOf(state: NavigationState, currentKey: string): StackPosition {
  return { routes: planRoutesOf(state), keys: state.routes.map((route) => route.key), currentKey };
}

function planRoutesOf(state: NavigationState): readonly PlanRoute[] {
  return state.routes.flatMap((route) =>
    isScreenParams(route.params) ? [{ key: route.key, target: route.params }] : [],
  );
}

function runNavigation(
  dispatcher: Dispatcher,
  position: StackPosition | undefined,
  buffered: BufferedNavigation<ScreenParams>,
  currentIsSheet: boolean,
): void {
  runAsAppInitiatedLeave(() => dispatchNavigation(dispatcher, position, buffered, currentIsSheet));
}

function dispatchNavigation(
  dispatcher: Dispatcher,
  position: StackPosition | undefined,
  { kind, target }: BufferedNavigation<ScreenParams>,
  currentIsSheet: boolean,
): void {
  if (kind === "replace") {
    dispatcher.dispatch(StackActions.replace("screen", target));
    return;
  }
  const plan =
    position === undefined
      ? ({ kind: "push" } as const)
      : planNavigation(position.routes, position.currentKey, target, currentIsSheet);
  if (plan.kind === "pop") {
    if (target.searchParams !== undefined) {
      dispatcher.dispatch({
        ...CommonActions.setParams({ searchParams: target.searchParams }),
        source: plan.targetKey,
      });
    }
    // A row's detail page lies between a list and the sheet opened from it. The plan does not
    // see it; left standing, it would show the row as it was before the action.
    const count =
      position === undefined
        ? undefined
        : entriesDownTo(position.keys, position.currentKey, plan.targetKey);
    dispatcher.dispatch(StackActions.pop(count ?? plan.count));
    return;
  }
  dispatcher.dispatch(
    plan.kind === "replace"
      ? StackActions.replace("screen", target)
      : StackActions.push("screen", target),
  );
}

type EntryProps = NativeStackScreenProps<NativeStackParams, "screen"> & {
  readonly features: readonly FeatureSchema[];
  readonly renderScreen: (route: NavRoute) => ReactNode;
  readonly presentationFor: ((route: NavRoute) => NativePresentation) | undefined;
  readonly rowDetails: RowDetailStore;
};

function RowDetailScreen({
  route,
  navigation,
  rowDetails,
}: NativeStackScreenProps<NativeStackParams, "rowDetail"> & {
  readonly rowDetails: RowDetailStore;
}): ReactNode {
  const detail = rowDetails.get(route.params.detailKey);
  const title = detail?.title;
  // Like a list screen: the large title is switched on after the screen is up, which is when the system shows it.
  useEffect(() => {
    if (title !== undefined) navigation.setOptions({ title, ...largeTitleOptions() });
  }, [navigation, title]);
  if (detail === undefined) return null;
  // An action that navigated has left this page on its own; only one that stayed puts it back.
  return (
    <RowDetailView
      detail={detail}
      onActionDone={() => {
        if (navigation.isFocused()) navigation.goBack();
      }}
    />
  );
}

type EntryNavigation = Dispatcher & {
  readonly getState: () => NavigationState;
  readonly setParams: (params: Partial<ScreenParams>) => void;
};

function useEntryNav(
  features: readonly FeatureSchema[],
  params: ScreenParams,
  navigation: EntryNavigation,
  routeKey: string,
  isSheet: boolean,
): NavApi {
  return useMemo(
    () =>
      buildNavApi(features, params, {
        buffer: createNavigationBuffer<ScreenParams>((buffered) =>
          runNavigation(navigation, positionOf(navigation.getState(), routeKey), buffered, isSheet),
        ),
        setParams: (next) => navigation.setParams(next),
      }),
    [features, params, navigation, routeKey, isSheet],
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
  const openRowDetail = useCallback(
    (detail: RowDetail) => navigation.navigate("rowDetail", { detailKey: rowDetails.put(detail) }),
    [navigation, rowDetails],
  );
  return (
    <NavOverrideProvider value={nav}>
      <ScreenHeaderContext value={header}>
        <RowDetailContext value={openRowDetail}>
          <ScreenTitleContext value={target.title}>
            <InsetListContext value>{renderDetailSection?.(target)}</InsetListContext>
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
  rowDetails,
}: EntryProps): ReactNode {
  const params = route.params;
  const isSheet = presentationFor?.(routeOf(params)) === "sheet";
  const nav = useEntryNav(features, params, navigation, route.key, isSheet);
  const header = useHeaderBridge(navigation, largeTitleOptions);
  const sheetStore = useMemo(() => sheetStoreOf(header), [header]);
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
          <RowDetailContext value={openRowDetail}>
            <OpenDetailSectionContext value={openDetailSection}>
              {renderScreen(routeOf(params))}
            </OpenDetailSectionContext>
          </RowDetailContext>
        </ScreenHeaderContext>
      </SheetHeaderContext>
    </NavOverrideProvider>
  );
}

export type NativeNavigationProps = {
  readonly initialRoute: NavRoute;
  readonly features: readonly FeatureSchema[];
  readonly renderScreen: (route: NavRoute) => ReactNode;
  /** The page behind a row of a record's detail, which lists one related section. */
  readonly renderDetailSection?: (target: DetailSectionTarget) => ReactNode;
  readonly titleFor: (route: NavRoute) => string;
  /** "sheet" opens the screen as a modal sheet over the one below; default "card". */
  readonly presentationFor?: (route: NavRoute) => NativePresentation;
  /** Routes whose bar shows a large title from the start. */
  readonly largeTitleFor?: (route: NavRoute) => boolean;
  /** Rendered below the stack inside the NavProvider, e.g. a tab bar that navigates. */
  readonly footer?: ReactNode;
};

// No deep linking, no tabs, no workspace switching; one stack screen carries every route.
export function NativeNavigation({
  initialRoute,
  features,
  renderScreen,
  renderDetailSection,
  titleFor,
  presentationFor,
  largeTitleFor,
  footer,
}: NativeNavigationProps): ReactNode {
  const t = useTranslation();
  const containerRef = useNavigationContainerRef<NativeStackParams>();
  const [topParams, setTopParams] = useState<ScreenParams>(() => paramsOf(initialRoute));

  const onStateChange = useCallback((state: NavigationState | undefined): void => {
    const top = state?.routes[state.index];
    if (top !== undefined && isScreenParams(top.params)) setTopParams(top.params);
  }, []);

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
            presentationFor?.(routeOf(topParams)) === "sheet",
          );
        }),
        setParams: (next) => {
          if (containerRef.isReady()) containerRef.dispatch(CommonActions.setParams(next));
        },
      }),
    [features, topParams, containerRef, presentationFor],
  );

  const theme = useNativeTheme();
  const [rowDetails] = useState(createRowDetailStore);
  const navigationTheme = useMemo(() => navigationThemeOf(theme), [theme]);
  // No rule under the bar: it shares the page's background, like the system apps.
  const pageLook = useMemo(
    () => ({
      headerShadowVisible: false,
      headerStyle: { backgroundColor: theme.background },
      contentStyle: { backgroundColor: theme.background },
    }),
    [theme.background],
  );

  return (
    <NavigationContainer ref={containerRef} onStateChange={onStateChange} theme={navigationTheme}>
      <NavProvider value={outerNav}>
        <View style={layoutStyles.fill}>
          <View style={layoutStyles.fill}>
            <Stack.Navigator screenOptions={pageLook}>
              <Stack.Screen
                name="screen"
                initialParams={paramsOf(initialRoute)}
                options={({ route, navigation }) => ({
                  ...(largeTitleFor?.(routeOf(route.params)) === true && largeTitleOptions()),
                  ...stackEntryOptions({
                    title: titleFor(routeOf(route.params)),
                    asSheet: presentationFor?.(routeOf(route.params)) === "sheet",
                    cancelLabel: t("kumiko.actions.cancel"),
                    onCancel: () => navigation.goBack(),
                  }),
                })}
              >
                {(props) => (
                  <StackEntry
                    {...props}
                    features={features}
                    renderScreen={renderScreen}
                    presentationFor={presentationFor}
                    rowDetails={rowDetails}
                  />
                )}
              </Stack.Screen>
              <Stack.Screen
                name="rowDetail"
                options={({ route }) => ({
                  title: rowDetails.get(route.params.detailKey)?.title ?? "",
                  headerBackButtonDisplayMode: "minimal",
                })}
              >
                {(props) => <RowDetailScreen {...props} rowDetails={rowDetails} />}
              </Stack.Screen>
              <Stack.Screen
                name="detailSection"
                options={({ route }) => ({
                  title: route.params.title,
                  headerBackButtonDisplayMode: "minimal",
                })}
              >
                {(props) => (
                  <DetailSectionScreen
                    {...props}
                    features={features}
                    renderDetailSection={renderDetailSection}
                    rowDetails={rowDetails}
                  />
                )}
              </Stack.Screen>
            </Stack.Navigator>
          </View>
          {footer}
        </View>
      </NavProvider>
    </NavigationContainer>
  );
}
