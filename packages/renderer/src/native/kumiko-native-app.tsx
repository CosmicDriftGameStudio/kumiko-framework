import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { type ActionNotice, ActionNoticeProvider } from "../app/client-actions.tsx";
import { CustomScreensProvider } from "../app/custom-screens.tsx";
import { type DashboardBodyProps, DashboardBodyProvider } from "../app/dashboard-body.tsx";
import type { AppSchema, FeatureSchema } from "../app/feature-schema.ts";
import { type NavRoute, useNav } from "../app/nav.tsx";
import { buildNavRegistrySliceForApp } from "../app/nav-registry-slice.ts";
import { findEditScreenForEntity } from "../app/screen-lookup.ts";
import { DispatcherProvider } from "../context/dispatcher-context.tsx";
import { UserRolesProvider } from "../context/user-roles-context.tsx";
import { type NavNode, resolveNavigation } from "../headless/index.ts";
import {
  AppFeaturesProvider,
  createSessionEndedSignal,
  createStaticLocaleResolver,
  ErrorBoundary,
  hasDetailScreen,
  KumikoScreen,
  kumikoDefaultTranslations,
  LocaleProvider,
  lastSegment,
  mergeTranslations,
  navigateWithReturnTo,
  PrimitivesProvider,
  ScreenMissingState,
  type TranslationsByLocale,
  translationsByLocaleFromKeys,
  useTranslation,
  withSessionEndedDetection,
} from "../index.ts";
import { createLiveDispatcher } from "../live/index.ts";
import { createGapBoard, formatGapLine, type GapBoard } from "./gaps.ts";
import { NativeNavigation } from "./navigation.tsx";
import type { NativeTheme } from "./palette.ts";
import {
  createCustomScreenPlaceholder,
  createPlaceholder,
  GapCollectorProvider,
  useGapNames,
} from "./placeholders.tsx";
import { createNativePrimitives } from "./primitives.tsx";
import { createBearerFetch, fetchNativeAppSchema } from "./server-access.ts";
import { createThemedStyles, NativeThemeProvider, useThemedStyles } from "./theme.tsx";

export type NativeAppUser = {
  readonly id: string;
  readonly roles: readonly string[];
};

export type KumikoNativeAppProps = {
  readonly serverUrl: string;
  /** Read on every request, so a refreshed token is picked up without remounting. */
  readonly getToken: () => string | undefined;
  readonly user: NativeAppUser;
  /** The server answered 401 to the schema or a dispatched call: show the sign-in again. */
  readonly onSessionEnded: () => void;
  readonly theme?: NativeTheme;
  /** Native implementations of hand-built (`custom`) screens by screen id. */
  readonly customScreens?: Readonly<Record<string, ComponentType>>;
  readonly locale?: string;
  /** Footer with the placeholders met on the open screen. Default true. */
  readonly showGaps?: boolean;
  /** Receives the machine-readable `KUMIKO_NATIVE_GAPS {...}` line whenever a screen reports gaps. */
  readonly onGapLine?: (line: string) => void;
};

const HOME_SCREEN_ID = "__home";
const APP_GAP_KEY = "app";
const GAP_LOG_DELAY_MS = 400;
const EMPTY_FEATURES: readonly FeatureSchema[] = [];

const DashboardBodyPlaceholder = createPlaceholder<DashboardBodyProps>("DashboardBody");

const GapBoardContext = createContext<GapBoard | undefined>(undefined);

function useGapBoard(): GapBoard {
  const board = useContext(GapBoardContext);
  if (board === undefined) throw new Error("useGapBoard: no KumikoNativeApp above this component");
  return board;
}

const shellStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: colors.background },
    center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
    message: { fontSize: 15, color: colors.foreground, textAlign: "center" },
    retry: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 6,
      backgroundColor: colors.primary,
    },
    retryLabel: { color: colors.primaryForeground, fontSize: 14, fontWeight: "500" },
    group: { fontSize: 12, fontWeight: "600", color: colors.mutedForeground, paddingTop: 16 },
    navRow: {
      paddingVertical: 14,
      paddingHorizontal: 16,
      backgroundColor: colors.card,
      borderBottomWidth: 1,
      borderColor: colors.borderRow,
    },
    navLabel: { fontSize: 16, color: colors.foreground },
    footer: {
      padding: 8,
      borderTopWidth: 1,
      borderColor: colors.borderStrong,
      backgroundColor: colors.card,
    },
    footerText: { fontSize: 11, color: colors.mutedForeground },
  }),
);

function routeKey(route: NavRoute | undefined): string {
  if (route === undefined) return HOME_SCREEN_ID;
  return route.entityId === undefined ? route.screenId : `${route.screenId}/${route.entityId}`;
}

function collectScreenLabels(nodes: readonly NavNode[], into: Map<string, string>): void {
  for (const node of nodes) {
    if (node.screen !== undefined) into.set(lastSegment(node.screen), node.label);
    collectScreenLabels(node.children, into);
  }
}

function customScreenMap(
  features: readonly FeatureSchema[],
  provided: Readonly<Record<string, ComponentType>> | undefined,
): Readonly<Record<string, ComponentType>> {
  const map: Record<string, ComponentType> = {};
  for (const feature of features) {
    for (const screen of feature.screens) {
      if (screen.type !== "custom") continue;
      map[screen.id] = provided?.[screen.id] ?? createCustomScreenPlaceholder(screen.id);
    }
  }
  return map;
}

function schemaTranslationsOf(features: readonly FeatureSchema[]): TranslationsByLocale {
  return features.reduce<TranslationsByLocale>(
    (merged, feature) =>
      feature.translations === undefined
        ? merged
        : mergeTranslations(merged, translationsByLocaleFromKeys(feature.translations)),
    {},
  );
}

function NavList({
  nodes,
  onOpen,
}: {
  readonly nodes: readonly NavNode[];
  readonly onOpen: (screenQn: string) => void;
}): ReactNode {
  const styles = useThemedStyles(shellStyles);
  const t = useTranslation();
  // Provider-fed and target-only entries have no screen to open; only their screen-bearing descendants show.
  const rows = (list: readonly NavNode[]): ReactNode =>
    list.map((node) => (
      <View key={node.qualifiedName}>
        {node.screen === undefined ? (
          node.children.length > 0 ? (
            <Text style={styles.group}>{t(node.label)}</Text>
          ) : null
        ) : (
          <Pressable
            role="button"
            testID={`nav-${node.qualifiedName}`}
            style={styles.navRow}
            onPress={() => {
              if (node.screen !== undefined) onOpen(node.screen);
            }}
          >
            <Text style={styles.navLabel}>{t(node.label)}</Text>
          </Pressable>
        )}
        {rows(node.children)}
      </View>
    ));
  return (
    <ScrollView testID="nav-list" style={styles.fill}>
      {rows(nodes)}
    </ScrollView>
  );
}

function GapFooter(): ReactNode {
  const styles = useThemedStyles(shellStyles);
  const board = useGapBoard();
  const nav = useNav();
  const key = routeKey(nav.route);
  const names = useGapNames(board.collectorFor(key));
  return (
    <View style={styles.footer} testID="gaps-footer">
      <Text style={styles.footerText}>
        {names.length === 0
          ? "Keine Lücken auf dieser Maske."
          : `Noch nicht nativ (${names.length}): ${names.join(", ")}`}
      </Text>
    </View>
  );
}

function ScreenEntry({
  app,
  route,
}: {
  readonly app: AppSchema;
  readonly route: NavRoute;
}): ReactNode {
  const styles = useThemedStyles(shellStyles);
  const board = useGapBoard();
  const nav = useNav();
  const owner = app.features.find((feature) =>
    feature.screens.some((screen) => screen.id === route.screenId),
  );
  const screen = owner?.screens.find((candidate) => candidate.id === route.screenId);
  if (owner === undefined || screen === undefined) {
    return <ScreenMissingState screenQn={route.screenId} />;
  }
  const features = app.features;
  const rowClickPossible =
    screen.type === "entityList" &&
    (hasDetailScreen(features, screen.entity) ||
      findEditScreenForEntity(features, screen.entity) !== undefined);
  const onRowClick = rowClickPossible
    ? (row: { readonly id: string }, entityName: string): void => {
        const host = {
          screenId: route.screenId,
          ...(route.entityId !== undefined && { entityId: route.entityId }),
        };
        if (hasDetailScreen(features, entityName)) {
          navigateWithReturnTo(nav, { entity: entityName, id: row.id }, host);
          return;
        }
        const editScreen = findEditScreenForEntity(features, entityName);
        if (editScreen !== undefined) {
          navigateWithReturnTo(nav, { screenId: editScreen.id, entityId: row.id }, host);
        }
      }
    : undefined;
  return (
    <GapCollectorProvider collector={board.collectorFor(routeKey(route))}>
      <View style={styles.fill}>
        <ErrorBoundary
          scope="screen"
          fallback={({ error, reset }) => (
            <View style={styles.center} testID="screen-crashed">
              <Text style={styles.message}>{`Die Maske ist abgestürzt: ${error.message}`}</Text>
              <Pressable role="button" style={styles.retry} onPress={reset}>
                <Text style={styles.retryLabel}>Erneut versuchen</Text>
              </Pressable>
            </View>
          )}
        >
          <KumikoScreen
            schema={owner}
            qn={`${owner.featureName}:screen:${screen.id}`}
            {...(route.entityId !== undefined && { entityId: route.entityId })}
            {...(onRowClick !== undefined && { onRowClick })}
          />
        </ErrorBoundary>
      </View>
    </GapCollectorProvider>
  );
}

function NativeShell({
  app,
  user,
  showGaps,
}: {
  readonly app: AppSchema;
  readonly user: NativeAppUser;
  readonly showGaps: boolean;
}): ReactNode {
  const t = useTranslation();

  const nodes = useMemo(
    () =>
      resolveNavigation({
        source: buildNavRegistrySliceForApp(app),
        user,
      }),
    [app, user],
  );
  const labels = useMemo(() => {
    const byScreen = new Map<string, string>();
    collectScreenLabels(nodes, byScreen);
    return byScreen;
  }, [nodes]);
  return (
    <NativeNavigation
      initialRoute={{ screenId: HOME_SCREEN_ID }}
      features={app.features}
      titleFor={(route) =>
        route.screenId === HOME_SCREEN_ID ? "Menü" : t(labels.get(route.screenId) ?? route.screenId)
      }
      renderScreen={(route) =>
        route.screenId === HOME_SCREEN_ID ? (
          <HomeList nodes={nodes} />
        ) : (
          <ScreenEntry app={app} route={route} />
        )
      }
      footer={showGaps ? <GapFooter /> : undefined}
    />
  );
}

function HomeList({ nodes }: { readonly nodes: readonly NavNode[] }): ReactNode {
  const nav = useNav();
  return (
    <GapCollectorProvider collector={useGapBoard().collectorFor(HOME_SCREEN_ID)}>
      <NavList
        nodes={nodes}
        onOpen={(screenQn) => nav.navigate({ screenId: lastSegment(screenQn) })}
      />
    </GapCollectorProvider>
  );
}

type SchemaState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "loaded"; readonly app: AppSchema };

function StatusMessage({
  text,
  onRetry,
}: {
  readonly text: string;
  readonly onRetry?: () => void;
}): ReactNode {
  const styles = useThemedStyles(shellStyles);
  return (
    <View style={styles.center} testID="shell-status">
      <Text style={styles.message}>{text}</Text>
      {onRetry === undefined ? null : (
        <Pressable role="button" testID="schema-retry" style={styles.retry} onPress={onRetry}>
          <Text style={styles.retryLabel}>Erneut laden</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Renders a Kumiko app from the schema its server publishes: schema, navigation, screens and placeholders. */
export function KumikoNativeApp(props: KumikoNativeAppProps): ReactNode {
  const { serverUrl, getToken, user, theme, customScreens, locale = "de", showGaps = true } = props;
  const board = useMemo(createGapBoard, []);
  const sessionSignal = useMemo(createSessionEndedSignal, []);
  const onSessionEndedRef = useRef(props.onSessionEnded);
  onSessionEndedRef.current = props.onSessionEnded;
  const onGapLineRef = useRef(props.onGapLine);
  onGapLineRef.current = props.onGapLine;
  const [schema, setSchema] = useState<SchemaState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  const fetchWithToken = useMemo(() => createBearerFetch(getToken), [getToken]);
  const dispatcher = useMemo(
    () =>
      withSessionEndedDetection(
        createLiveDispatcher({ baseUrl: serverUrl, fetch: fetchWithToken }),
        sessionSignal,
      ),
    [serverUrl, fetchWithToken, sessionSignal],
  );
  const primitives = useMemo(createNativePrimitives, []);
  const resolver = useMemo(
    () =>
      createStaticLocaleResolver({
        locale,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    [locale],
  );

  useEffect(() => sessionSignal.subscribe(() => onSessionEndedRef.current()), [sessionSignal]);

  // attempt is the retry trigger: bumping it re-runs the fetch.
  useEffect(() => {
    void attempt;
    const controller = new AbortController();
    setSchema({ kind: "loading" });
    void fetchNativeAppSchema({ serverUrl, fetchWithToken, signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "session-ended") {
          onSessionEndedRef.current();
          return;
        }
        setSchema(result.kind === "loaded" ? result : { kind: result.kind });
      },
    );
    return () => controller.abort();
  }, [serverUrl, fetchWithToken, attempt]);

  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const stop = board.subscribe((screen) => {
      const pending = timers.get(screen);
      if (pending !== undefined) clearTimeout(pending);
      timers.set(
        screen,
        setTimeout(() => {
          onGapLineRef.current?.(formatGapLine(screen, board.namesFor(screen)));
        }, GAP_LOG_DELAY_MS),
      );
    });
    return () => {
      stop();
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [board]);

  const features = schema.kind === "loaded" ? schema.app.features : EMPTY_FEATURES;
  const fallbackBundles = useMemo(
    () => [schemaTranslationsOf(features), kumikoDefaultTranslations],
    [features],
  );
  const customScreenComponents = useMemo(
    () => customScreenMap(features, customScreens),
    [features, customScreens],
  );
  // Without a toast layer the outcome of a client action goes to a system alert; reported so the gap shows up.
  const notify = useMemo(
    () =>
      (notice: ActionNotice): void => {
        board.collectorFor(APP_GAP_KEY).report("Toast");
        Alert.alert(notice.tone === "error" ? "Fehler" : "Erledigt", notice.text);
      },
    [board],
  );

  const body = ((): ReactNode => {
    if (schema.kind === "loading") return <StatusMessage text="Lade die App …" />;
    if (schema.kind === "unauthorized") {
      return <StatusMessage text="Dieses Konto darf die App nicht öffnen." />;
    }
    if (schema.kind === "failed") {
      return (
        <StatusMessage
          text="Die App konnte nicht geladen werden. Prüfe, ob der Server läuft."
          onRetry={() => setAttempt((n) => n + 1)}
        />
      );
    }
    return <NativeShell app={schema.app} user={user} showGaps={showGaps} />;
  })();

  return (
    <GapBoardContext value={board}>
      <NativeThemeScope theme={theme}>
        <LocaleProvider resolver={resolver} fallbackBundles={fallbackBundles}>
          <PrimitivesProvider value={primitives}>
            <UserRolesProvider roles={user.roles}>
              <AppFeaturesProvider features={features}>
                <DispatcherProvider dispatcher={dispatcher}>
                  <DashboardBodyProvider value={DashboardBodyPlaceholder}>
                    <CustomScreensProvider value={customScreenComponents}>
                      <ActionNoticeProvider notify={notify}>{body}</ActionNoticeProvider>
                    </CustomScreensProvider>
                  </DashboardBodyProvider>
                </DispatcherProvider>
              </AppFeaturesProvider>
            </UserRolesProvider>
          </PrimitivesProvider>
        </LocaleProvider>
      </NativeThemeScope>
    </GapBoardContext>
  );
}

function NativeThemeScope({
  theme,
  children,
}: {
  readonly theme: NativeTheme | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return theme === undefined ? (
    children
  ) : (
    <NativeThemeProvider theme={theme}>{children}</NativeThemeProvider>
  );
}
