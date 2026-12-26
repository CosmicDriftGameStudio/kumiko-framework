import {
  type ComponentType,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import type { AppTheme } from "../app/app-theme.ts";
import { CustomScreensProvider } from "../app/custom-screens.tsx";
import { DashboardBodyProvider } from "../app/dashboard-body.tsx";
import {
  ExtensionSectionFallbackContext,
  type ExtensionSectionsMap,
  ExtensionSectionsProvider,
} from "../app/extension-sections.tsx";
import type { AppSchema, FeatureSchema } from "../app/feature-schema.ts";
import { ScreenStateFrameContext } from "../app/screen-state-frame.tsx";
import { TimelineBodyProvider } from "../app/timeline-body.tsx";
import { DispatcherProvider } from "../context/dispatcher-context.tsx";
import { withOwnWriteMemory } from "../context/own-writes.ts";
import { UserRolesProvider } from "../context/user-roles-context.tsx";
import { CurrentUserProvider } from "../current-user.tsx";
import { rendererWarn } from "../dev-console.ts";
import {
  AppFeaturesProvider,
  createSessionEndedSignal,
  createStaticLocaleResolver,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  type TranslationsByLocale,
  withSessionEndedDetection,
} from "../index.ts";
import { createLiveDispatcher, type FetchLike } from "../live/index.ts";
import { ListCreateInToolbarProvider } from "../page-header-slot.ts";
import type { AccountEntry } from "./account-context.ts";
import { useAccountProfile } from "./account-profile.ts";
import type { AppLink } from "./app-links.tsx";
import { NativeAppThemeScope } from "./app-theme-scope.tsx";
import { createCustomScreenPlaceholder } from "./custom-screen-placeholder.tsx";
import { WebOnlyScreensContext, webOnlyScreenIdsOf } from "./custom-screen-web.ts";
import { NativeDashboardBody } from "./dashboard-body.tsx";
import { deviceLocaleTag, resolveNativeLocale } from "./device-locale.ts";
import { createRenewingFetch, type RenewOutcome } from "./device-session.ts";
import { createNativeFileServer, NativeFileServerContext } from "./file-server.ts";
import { createGapBoard, formatGapLine, type GapBoard, isDevelopmentBuild } from "./gaps.ts";
import type { HomeCreateEntry } from "./home-create-menu.ts";
import { createNativeLiveEvents } from "./live-events.ts";
import { NativeActionNotifier } from "./native-action-notifier.tsx";
import type { NativeAppUser } from "./native-session.ts";
import { NativeShell } from "./native-shell.tsx";
import { OutboxProvider } from "./outbox/outbox-context.tsx";
import type { OutboxSender } from "./outbox/outbox-runner.ts";
import { WebOnlySection } from "./placeholders.tsx";
import { createNativePrimitives } from "./primitives.tsx";
import { NativePushRegistration } from "./push.tsx";
import { withQueryTimeout } from "./query-timeout.ts";
import { NativeScreenStateFrame } from "./screen-state-frame.tsx";
import { createBearerFetch, loadNativeAppSchema, removeCachedAppSchema } from "./server-access.ts";
import { GapBoardContext } from "./shell-shared.ts";
import { type SchemaState, SchemaStatus } from "./shell-status.tsx";
import type { SignInAccountActions } from "./sign-in-page.tsx";
import { revokeServerSession } from "./sign-out.ts";
import { StaleNoticeProvider } from "./stale-notice-provider.tsx";
import { type NativeFileStore, type NativeNetwork, useSystemControls } from "./system-controls.ts";
import { nativeTextBundles } from "./text-bundles.ts";
import { NativeTimelineBody } from "./timeline-body.tsx";
import { NativeToastHost } from "./toast.tsx";

export type { NativeAppUser };

/** "expired": the server refused the token; "signed-out": the user chose to leave; "lock-unavailable": the device can no longer lock the app, so only the password opens it again. */
export type SessionEndReason = "expired" | "signed-out" | "password-changed" | "lock-unavailable";

// A password change ends the session on the server, so requests still running come back refused; they must not turn the reason into "expired".
export function settledEndReason(
  known: SessionEndReason | undefined,
  next: SessionEndReason,
): SessionEndReason {
  return known === "password-changed" ? known : next;
}

export type KumikoNativeAppProps = {
  readonly serverUrl: string;
  /** Read on every request, so a refreshed token is picked up without remounting. */
  readonly getToken: () => string | undefined;
  readonly user: NativeAppUser;
  /** The session is over: the server answered 401, or the user signed out. Show the sign-in again. */
  readonly onSessionEnded: (reason: SessionEndReason) => void;
  readonly appTheme?: AppTheme;
  /** Native implementations of hand-built (`custom`) screens by screen id. */
  readonly customScreens?: Readonly<Record<string, ComponentType>>;
  /**
   * Address of the web app where the "open on the web" page of a hand-built screen leads; default `serverUrl`.
   * It carries the app's path prefix when the web app is mounted under one (`https://x.test/app`): the screen opens at
   * `<webUrl>/[workspace/]<screen short id>`. The schema has no base path, so the prefix can only come from here.
   */
  readonly webUrl?: string;
  /** Screens the account page lists above signing out, like the items an app puts into the web's user menu (`UserMenu` children). The schema declares none: the web leaves the list to the app too. */
  readonly accountEntries?: readonly AccountEntry[];
  /** Legal and help pages (`label` is a translation key); a group on the account page. Only https addresses show. */
  readonly links?: readonly AppLink[];
  /** The app version, a quiet line at the bottom of the account page. */
  readonly appVersion?: string;
  /** Qualified screen names (`feature:screen:id`) left out of the start page menu, the search and the plus menu; groups left empty go too. Display only, not an access rule: the screens stay reachable by link. */
  readonly hiddenScreens?: readonly string[];
  /** Allow list of qualified screen names: when set, only these stay in the start page menu, the search and the plus menu; `hiddenScreens` still removes on top. Display only, not an access rule. */
  readonly visibleScreens?: readonly string[];
  /** The start page's plus entries (iOS header, Android button), by short screen id, also of `appScreens`; set, they replace the ones derived from the lists. Empty: no plus; one entry: a tap opens it directly. An entry whose screen does not exist or the user may not open is left out; `hiddenScreens`/`visibleScreens` do not apply, the app names these on purpose. */
  readonly homeCreateEntries?: readonly HomeCreateEntry[];
  /** A fixed bottom bar on Android phones, by short screen id: the start page, these screens in this order, and "More" for the rest of the menu and the account page. Unset: no bar. An id the user's menu does not hold is left out. */
  readonly bottomBarScreens?: readonly string[];
  /** With `resetPassword` the account page offers "Change password": the mailed reset link, opened on the web. */
  readonly accountActions?: SignInAccountActions;
  /** Native implementations of extension sections by `__component` name. */
  readonly extensionSections?: ExtensionSectionsMap;
  /** Fixed language. Without it the device language applies where there are translations for it. */
  readonly locale?: string;
  /** Language packs the app brings, e.g. `localeDeClient().translations`; they count for the language choice. The first pack with a key wins, also over the server's text. */
  readonly translations?: readonly TranslationsByLocale[];
  /** Shown as the large title of the start page. */
  readonly appName?: string;
  /** Footer with the placeholders met on the open screen, a build-time aid. Default: development builds only. */
  readonly showGaps?: boolean;
  /** Receives the machine-readable `KUMIKO_NATIVE_GAPS {...}` line whenever a screen reports gaps. */
  readonly onGapLine?: (line: string) => void;
  /** Roles that receive notifications: only they are asked for the permission at sign-in. Default: everyone, when `systemControls.push` is set. */
  readonly pushRoles?: readonly string[];
  /** Senders of `useOutbox().enqueue` items by `kind`; the outbox needs `fileStore` in the system controls. */
  readonly outboxSenders?: Readonly<Record<string, OutboxSender>>;
  /**
   * Pages only the phone app has, by short screen id; opened with `nav.navigate({ screenId, entityId? })`.
   * They stay out of the menu, the search and the plus menu; the title is the translation key `screen:<id>.title`.
   * A server screen with the same id wins.
   */
  readonly appScreens?: Readonly<Record<string, ComponentType>>;
  /** Renews a refused token (single flight); every request, upload and the live stream then try once more with the new token. The root passes its device-session renewal. */
  readonly renewSession?: () => Promise<RenewOutcome>;
  /** Revokes the session on the server at a sign-out; default: a logout with the current token. */
  readonly revokeSession?: () => Promise<void>;
};

const GAP_LOG_DELAY_MS = 400;
// Lists and pages opened before stay readable without network; memory only, never written to disk.
const RETAINED_QUERY_ANSWERS = 60;
const EMPTY_FEATURES: readonly FeatureSchema[] = [];
const NO_TRANSLATIONS: readonly TranslationsByLocale[] = [];
const NO_EXTENSION_SECTIONS: ExtensionSectionsMap = {};
const NO_SCREENS: Readonly<Record<string, ComponentType>> = {};
// Kept out of the schema cache: it is added after every load, cached or not.
const APP_SCREENS_FEATURE = "native-app-screens";
// Without a renewal a refused request is final, as before device sessions.
const NO_RENEWAL = async (): Promise<RenewOutcome> => "no-device-session";

function serverScreenIds(app: AppSchema): ReadonlySet<string> {
  return new Set(app.features.flatMap((feature) => feature.screens.map((screen) => screen.id)));
}

function withAppScreens(app: AppSchema, appScreenIds: readonly string[]): AppSchema {
  if (appScreenIds.length === 0) return app;
  const appFeature: FeatureSchema = {
    featureName: APP_SCREENS_FEATURE,
    entities: {},
    // dormant: no nav entry by design, so no menu, search or plus-menu entry and no web-only warning.
    screens: appScreenIds.map((id) => ({
      id,
      type: "custom" as const,
      renderer: {},
      native: "implemented" as const,
      dormant: true,
    })),
  };
  return { ...app, features: [...app.features, appFeature] };
}

function useAppScreens(
  app: AppSchema | undefined,
  appScreens: Readonly<Record<string, ComponentType>>,
): { readonly shownApp: AppSchema | undefined; readonly ownScreens: typeof appScreens } {
  const serverIds = useMemo(() => (app === undefined ? undefined : serverScreenIds(app)), [app]);
  const clashing = useMemo(
    () => Object.keys(appScreens).filter((id) => serverIds?.has(id) === true),
    [appScreens, serverIds],
  );
  const ownScreens = useMemo(
    () =>
      Object.fromEntries(Object.entries(appScreens).filter(([id]) => serverIds?.has(id) !== true)),
    [appScreens, serverIds],
  );
  const shownApp = useMemo(
    () => (app === undefined ? undefined : withAppScreens(app, Object.keys(ownScreens))),
    [app, ownScreens],
  );
  const warned = useRef(false);
  useEffect(() => {
    if (warned.current || clashing.length === 0) return;
    warned.current = true;
    rendererWarn(
      `[kumiko] appScreens ${clashing.join(", ")} share their id with a server screen; the server screen is shown.`,
    );
  }, [clashing]);
  return { shownApp, ownScreens };
}

function customScreenMap(
  features: readonly FeatureSchema[],
  provided: Readonly<Record<string, ComponentType>> | undefined,
  webBaseUrl: string,
): Readonly<Record<string, ComponentType>> {
  return Object.fromEntries(
    features
      .flatMap((feature) => feature.screens)
      .filter((screen) => screen.type === "custom")
      .map((screen) => [
        screen.id,
        provided?.[screen.id] ??
          createCustomScreenPlaceholder(screen.id, webBaseUrl, screen.native === "web-only"),
      ]),
  );
}

/** Hand-built screens that would show the web-only placeholder and did not declare `native: "web-only"`. */
function undeclaredWebOnlyScreens(
  features: readonly FeatureSchema[],
  provided: Readonly<Record<string, ComponentType>> | undefined,
): readonly string[] {
  return features.flatMap((feature) =>
    feature.screens
      .filter(
        (screen) =>
          screen.type === "custom" &&
          screen.dormant !== true &&
          screen.native !== "web-only" &&
          provided?.[screen.id] === undefined,
      )
      .map((screen) => `${feature.featureName}:${screen.id}`),
  );
}

function useWarnWebOnlyScreens(
  features: readonly FeatureSchema[],
  provided: Readonly<Record<string, ComponentType>> | undefined,
): void {
  const warned = useRef(false);
  useEffect(() => {
    if (warned.current || features.length === 0) return;
    warned.current = true;
    if (typeof process !== "undefined" && process.env.NODE_ENV === "production") return;
    const names = undeclaredWebOnlyScreens(features, provided);
    if (names.length === 0) return;
    rendererWarn(
      `[kumiko] ${names.length} hand-built screen(s) have no native component and show the "open on the web" page: ${names.join(", ")}. Register them in customScreens or declare native: "web-only".`,
    );
  }, [features, provided]);
}

type SchemaCacheScope = {
  readonly fileStore: NativeFileStore | undefined;
  readonly network: NativeNetwork | undefined;
  readonly userId: string;
  readonly tenantId: string | undefined;
};

// A failed request keeps a schema already shown: a refresh after the network came back must not take the screens away.
function keepLoaded(current: SchemaState, next: SchemaState): SchemaState {
  return current.kind === "loaded" ? current : next;
}

function useSchemaState(
  serverUrl: string,
  fetchWithToken: FetchLike,
  onSessionEnded: (reason: SessionEndReason) => void,
  { fileStore, network, userId, tenantId }: SchemaCacheScope,
): { readonly schema: SchemaState; readonly reload: () => void } {
  const [schema, setSchema] = useState<SchemaState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const onSessionEndedRef = useRef(onSessionEnded);
  onSessionEndedRef.current = onSessionEnded;
  const servedFromCache = useRef(false);
  const shownScope = useRef(`${userId}|${tenantId ?? ""}`);

  // attempt is the retry trigger: bumping it re-runs the fetch.
  useEffect(() => {
    void attempt;
    const controller = new AbortController();
    const scope = `${userId}|${tenantId ?? ""}`;
    // Another tenant's screens must not stay up while this tenant's schema loads or fails.
    const scopeChanged = shownScope.current !== scope;
    shownScope.current = scope;
    setSchema((current) =>
      scopeChanged ? { kind: "loading" } : keepLoaded(current, { kind: "loading" }),
    );
    void loadNativeAppSchema({
      serverUrl,
      fetchWithToken,
      signal: controller.signal,
      fileStore,
      userId,
      tenantId,
      // A slow network shows the stored schema meanwhile; the answer still replaces it.
      showCached: (app) => {
        if (controller.signal.aborted) return;
        servedFromCache.current = true;
        setSchema((current) => keepLoaded(current, { kind: "loaded", app }));
      },
    }).then((result) => {
      if (controller.signal.aborted) return;
      servedFromCache.current = result.kind === "cached" || result.kind === "unreachable";
      switch (result.kind) {
        case "session-ended":
          onSessionEndedRef.current("expired");
          return;
        case "loaded":
          setSchema(result);
          return;
        case "cached":
          setSchema((current) => keepLoaded(current, { kind: "loaded", app: result.app }));
          return;
        case "unauthorized":
          setSchema({ kind: "unauthorized" });
          return;
        case "unreachable":
        case "failed":
          setSchema((current) => keepLoaded(current, { kind: "failed" }));
          return;
      }
    });
    return () => controller.abort();
  }, [serverUrl, fetchWithToken, attempt, fileStore, userId, tenantId]);

  useEffect(() => {
    if (network === undefined) return;
    return network.subscribe((online) => {
      if (online && servedFromCache.current) setAttempt((n) => n + 1);
    });
  }, [network]);

  return { schema, reload: () => setAttempt((n) => n + 1) };
}

function useGapLineLogging(board: GapBoard, onGapLine: ((line: string) => void) | undefined): void {
  const onGapLineRef = useRef(onGapLine);
  onGapLineRef.current = onGapLine;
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
}

/** Renders a Kumiko app from the schema its server publishes: schema, navigation, screens and placeholders. */
export function KumikoNativeApp(props: KumikoNativeAppProps): ReactNode {
  const {
    serverUrl,
    getToken,
    user,
    appTheme,
    customScreens,
    extensionSections = NO_EXTENSION_SECTIONS,
    showGaps = isDevelopmentBuild(),
  } = props;
  const board = useMemo(createGapBoard, []);
  const sessionSignal = useMemo(createSessionEndedSignal, []);
  const onSessionEndedRef = useRef(props.onSessionEnded);
  onSessionEndedRef.current = props.onSessionEnded;
  // The locale depends on the loaded schema, the requests that load it on the locale: a ref breaks the loop.
  const localeRef = useRef<string | undefined>(undefined);

  // An inline getToken would otherwise rebuild the fetch and the live stream on every render.
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const readToken = useCallback(() => getTokenRef.current(), []);

  const renewRef = useRef(props.renewSession ?? NO_RENEWAL);
  renewRef.current = props.renewSession ?? NO_RENEWAL;
  const renew = useCallback(() => renewRef.current(), []);
  const fetchWithToken = useMemo(
    () =>
      createRenewingFetch({
        send: createBearerFetch(readToken, undefined, () => localeRef.current),
        getToken: readToken,
        renew,
      }),
    [readToken, renew],
  );
  const { fileStore, network } = useSystemControls();
  const { schema, reload } = useSchemaState(serverUrl, fetchWithToken, props.onSessionEnded, {
    fileStore,
    network,
    userId: user.id,
    tenantId: user.tenantId,
  });
  const { shownApp, ownScreens } = useAppScreens(
    schema.kind === "loaded" ? schema.app : undefined,
    props.appScreens ?? NO_SCREENS,
  );
  const dispatcher = useMemo(
    () =>
      withOwnWriteMemory(
        withSessionEndedDetection(
          createLiveDispatcher({ baseUrl: serverUrl, fetch: withQueryTimeout(fetchWithToken) }),
          sessionSignal,
        ),
      ),
    [serverUrl, fetchWithToken, sessionSignal],
  );
  const liveEvents = useMemo(
    () =>
      createNativeLiveEvents({
        serverUrl,
        getToken: readToken,
        onSessionEnded: () => onSessionEndedRef.current("expired"),
        renewSession: async () => {
          const outcome = await renew();
          return outcome === "renewed" || outcome === "unreachable" ? outcome : "ended";
        },
      }),
    [serverUrl, readToken, renew],
  );
  const fileServer = useMemo(
    () =>
      createNativeFileServer({
        serverUrl,
        fetchWithToken,
        getToken: readToken,
        getLocale: () => localeRef.current,
        onSessionEnded: () => sessionSignal.notify(),
        renewSession: renew,
      }),
    [serverUrl, fetchWithToken, readToken, sessionSignal, renew],
  );
  const primitives = useMemo(createNativePrimitives, []);

  useEffect(
    () => sessionSignal.subscribe(() => onSessionEndedRef.current("expired")),
    [sessionSignal],
  );
  useGapLineLogging(board, props.onGapLine);

  const features = shownApp?.features ?? EMPTY_FEATURES;
  const screenComponents = useMemo(
    () => ({ ...customScreens, ...ownScreens }),
    [customScreens, ownScreens],
  );
  const translations = props.translations ?? NO_TRANSLATIONS;
  const fallbackBundles = useMemo(
    () => nativeTextBundles(features, translations),
    [features, translations],
  );
  // Without a SafeAreaProvider (app used without the root) the inset is 0 instead of a throw.
  const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const locale = useMemo(
    () =>
      resolveNativeLocale({
        explicit: props.locale,
        deviceTag: deviceLocaleTag(),
        bundles: fallbackBundles,
      }),
    [props.locale, fallbackBundles],
  );
  localeRef.current = locale;
  const resolver = useMemo(
    () =>
      createStaticLocaleResolver({
        locale,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    [locale],
  );
  const customScreenComponents = useMemo(
    () => customScreenMap(features, screenComponents, props.webUrl ?? serverUrl),
    [features, screenComponents, props.webUrl, serverUrl],
  );
  const webOnlyScreenIds = useMemo(
    () => webOnlyScreenIdsOf(features, screenComponents),
    [features, screenComponents],
  );
  useWarnWebOnlyScreens(features, screenComponents);
  const account = useAccountProfile(dispatcher, user);
  const signOut = (): void => {
    // The token is read synchronously inside the call, so ending the session right after cannot drop it.
    if (props.revokeSession !== undefined) void props.revokeSession();
    else void revokeServerSession({ serverUrl, fetchWithToken });
    if (fileStore !== undefined) {
      void removeCachedAppSchema(fileStore, serverUrl, user.id, user.tenantId);
    }
    props.onSessionEnded("signed-out");
  };
  const endAfterPasswordChange = (): void => props.onSessionEnded("password-changed");

  return (
    <GapBoardContext value={board}>
      <NativeAppThemeScope appTheme={appTheme}>
        <LocaleProvider resolver={resolver} fallbackBundles={fallbackBundles}>
          <NativeToastHost bottomInset={bottomInset}>
            <PrimitivesProvider value={primitives}>
              <NativeFileServerContext value={fileServer}>
                <UserRolesProvider roles={user.roles}>
                  <AppFeaturesProvider features={features}>
                    <DispatcherProvider
                      // The retained answers belong to one person in one tenant: a new one starts with an empty hub.
                      key={`${user.id}\n${user.tenantId ?? ""}`}
                      dispatcher={dispatcher}
                      retainedAnswers={RETAINED_QUERY_ANSWERS}
                    >
                      <StaleNoticeProvider>
                        <ScreenStateFrameContext value={NativeScreenStateFrame}>
                          <NativePushRegistration pushRoles={props.pushRoles} />
                          <LiveEventsProvider value={liveEvents}>
                            <DashboardBodyProvider value={NativeDashboardBody}>
                              <TimelineBodyProvider value={NativeTimelineBody}>
                                <ExtensionSectionsProvider value={extensionSections}>
                                  <ExtensionSectionFallbackContext value={WebOnlySection}>
                                    <CustomScreensProvider value={customScreenComponents}>
                                      <WebOnlyScreensContext value={webOnlyScreenIds}>
                                        <CurrentUserProvider user={account.currentUser}>
                                          <OutboxProvider
                                            userId={user.id}
                                            tenantId={user.tenantId}
                                            senders={props.outboxSenders}
                                            dispatcher={dispatcher}
                                            fileServer={fileServer}
                                            fileStore={fileStore}
                                            network={network}
                                          >
                                            <NativeActionNotifier>
                                              <ListCreateInToolbarProvider value>
                                                {schema.kind === "loaded" ? (
                                                  <NativeShell
                                                    {...props}
                                                    app={shownApp ?? schema.app}
                                                    user={account.user}
                                                    showGaps={showGaps}
                                                    onSignOut={signOut}
                                                    onPasswordChanged={endAfterPasswordChange}
                                                  />
                                                ) : (
                                                  <SchemaStatus
                                                    state={schema}
                                                    onRetry={reload}
                                                    onSignOut={signOut}
                                                  />
                                                )}
                                              </ListCreateInToolbarProvider>
                                            </NativeActionNotifier>
                                          </OutboxProvider>
                                        </CurrentUserProvider>
                                      </WebOnlyScreensContext>
                                    </CustomScreensProvider>
                                  </ExtensionSectionFallbackContext>
                                </ExtensionSectionsProvider>
                              </TimelineBodyProvider>
                            </DashboardBodyProvider>
                          </LiveEventsProvider>
                        </ScreenStateFrameContext>
                      </StaleNoticeProvider>
                    </DispatcherProvider>
                  </AppFeaturesProvider>
                </UserRolesProvider>
              </NativeFileServerContext>
            </PrimitivesProvider>
          </NativeToastHost>
        </LocaleProvider>
      </NativeAppThemeScope>
    </GapBoardContext>
  );
}
