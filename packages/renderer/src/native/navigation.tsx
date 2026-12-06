import {
  CommonActions,
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  type NavigationState,
  StackActions,
  useNavigationContainerRef,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { StatusBar, StyleSheet, View } from "react-native";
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
import { useNativeTheme } from "./theme.tsx";

type SearchParams = Readonly<Record<string, string>>;

type ScreenParams = {
  readonly workspaceId?: string;
  readonly screenId: string;
  readonly entityId?: string;
  readonly searchParams?: SearchParams;
};

type NativeStackParams = { screen: ScreenParams };

// Stable default so consumers comparing searchParams by reference do not re-render.
const NO_SEARCH_PARAMS: SearchParams = {};

const Stack = createNativeStackNavigator<NativeStackParams>();
const layoutStyles = StyleSheet.create({ fill: { flex: 1 } });

function isScreenParams(value: unknown): value is ScreenParams {
  return (
    typeof value === "object" &&
    value !== null &&
    "screenId" in value &&
    typeof value.screenId === "string"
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
  readonly push: (params: ScreenParams) => void;
  readonly replace: (params: ScreenParams) => void;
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
    navigate: (target, options) => actions.push(toParams(target, options)),
    replace: (target, options) => actions.replace(toParams(target, options)),
    hrefFor: (target) => formatPath(resolveTarget(features, target)),
    searchParams,
    setSearchParams: (updates) => {
      const merged: Record<string, string> = { ...searchParams };
      for (const [key, value] of Object.entries(updates)) {
        if (value === null) delete merged[key];
        else merged[key] = value;
      }
      actions.setParams({ searchParams: merged });
    },
  };
}

type EntryProps = NativeStackScreenProps<NativeStackParams, "screen"> & {
  readonly features: readonly FeatureSchema[];
  readonly renderScreen: (route: NavRoute) => ReactNode;
};

// One stack entry: its NavApi reads this entry's own params, so a list that stays
// mounted below a detail keeps its route and page.
function StackEntry({ route, navigation, features, renderScreen }: EntryProps): ReactNode {
  const params = route.params;
  const nav = useMemo(
    () =>
      buildNavApi(features, params, {
        push: (next) => navigation.push("screen", next),
        replace: (next) => navigation.replace("screen", next),
        setParams: (next) => navigation.setParams(next),
      }),
    [features, params, navigation],
  );
  return <NavOverrideProvider value={nav}>{renderScreen(routeOf(params))}</NavOverrideProvider>;
}

export type NativeNavigationProps = {
  readonly initialRoute: NavRoute;
  readonly features: readonly FeatureSchema[];
  readonly renderScreen: (route: NavRoute) => ReactNode;
  readonly titleFor: (route: NavRoute) => string;
  /** Rendered below the stack inside the NavProvider, e.g. a tab bar that navigates. */
  readonly footer?: ReactNode;
};

// No deep linking, no tabs, no workspace switching; one stack screen carries every route.
export function NativeNavigation({
  initialRoute,
  features,
  renderScreen,
  titleFor,
  footer,
}: NativeNavigationProps): ReactNode {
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
        push: (next) => {
          if (containerRef.isReady()) containerRef.dispatch(StackActions.push("screen", next));
        },
        replace: (next) => {
          if (containerRef.isReady()) containerRef.dispatch(StackActions.replace("screen", next));
        },
        setParams: (next) => {
          if (containerRef.isReady()) containerRef.dispatch(CommonActions.setParams(next));
        },
      }),
    [features, topParams, containerRef],
  );

  const theme = useNativeTheme();
  // Without it the header and the status bar keep the light system look in dark mode.
  const navigationTheme = useMemo(() => {
    const base = theme.dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: theme.primary,
        background: theme.background,
        card: theme.card,
        text: theme.foreground,
        border: theme.borderStrong,
      },
    };
  }, [theme]);

  return (
    <NavigationContainer ref={containerRef} onStateChange={onStateChange} theme={navigationTheme}>
      <StatusBar barStyle={theme.dark ? "light-content" : "dark-content"} />
      <NavProvider value={outerNav}>
        <View style={layoutStyles.fill}>
          <View style={layoutStyles.fill}>
            <Stack.Navigator>
              <Stack.Screen
                name="screen"
                initialParams={paramsOf(initialRoute)}
                options={({ route }) => ({
                  title: titleFor(routeOf(route.params)),
                  // Back is an arrow only, so the title stays centred whatever the previous title is.
                  headerBackButtonDisplayMode: "minimal",
                })}
              >
                {(props) => (
                  <StackEntry {...props} features={features} renderScreen={renderScreen} />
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
