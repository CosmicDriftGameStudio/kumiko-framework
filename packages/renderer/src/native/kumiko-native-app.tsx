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
import type { FeatureSchema } from "../app/feature-schema.ts";
import { TimelineBodyProvider } from "../app/timeline-body.tsx";
import { DispatcherProvider } from "../context/dispatcher-context.tsx";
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
import { createNativeFileServer, NativeFileServerContext } from "./file-server.ts";
import { createGapBoard, formatGapLine, type GapBoard, isDevelopmentBuild } from "./gaps.ts";
import { createNativeLiveEvents } from "./live-events.ts";
import { NativeActionNotifier } from "./native-action-notifier.tsx";
import type { NativeAppUser } from "./native-session.ts";
import { NativeShell } from "./native-shell.tsx";
import { WebOnlySection } from "./placeholders.tsx";
import { createNativePrimitives } from "./primitives.tsx";
import { NativePushRegistration } from "./push.tsx";
import { createBearerFetch, fetchNativeAppSchema } from "./server-access.ts";
import { GapBoardContext } from "./shell-shared.ts";
import { type SchemaState, SchemaStatus } from "./shell-status.tsx";
import type { SignInAccountActions } from "./sign-in-page.tsx";
import { revokeServerSession } from "./sign-out.ts";
import { nativeTextBundles } from "./text-bundles.ts";
import { NativeTimelineBody } from "./timeline-body.tsx";
import { NativeToastHost } from "./toast.tsx";

export type { NativeAppUser };

/** "expired": the server refused the token; "signed-out": the user chose to leave. */
export type SessionEndReason = "expired" | "signed-out" | "password-changed";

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
};

const GAP_LOG_DELAY_MS = 400;
const EMPTY_FEATURES: readonly FeatureSchema[] = [];
const NO_TRANSLATIONS: readonly TranslationsByLocale[] = [];
const NO_EXTENSION_SECTIONS: ExtensionSectionsMap = {};

function customScreenMap(
  features: readonly FeatureSchema[],
  provided: Readonly<Record<string, ComponentType>> | undefined,
  webBaseUrl: string,
): Readonly<Record<string, ComponentType>> {
  const map: Record<string, ComponentType> = {};
  for (const feature of features) {
    for (const screen of feature.screens) {
      if (screen.type !== "custom") continue;
      map[screen.id] =
        provided?.[screen.id] ??
        createCustomScreenPlaceholder(screen.id, webBaseUrl, screen.native === "web-only");
    }
  }
  return map;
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

function useSchemaState(
  serverUrl: string,
  fetchWithToken: FetchLike,
  onSessionEnded: (reason: SessionEndReason) => void,
): { readonly schema: SchemaState; readonly reload: () => void } {
  const [schema, setSchema] = useState<SchemaState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const onSessionEndedRef = useRef(onSessionEnded);
  onSessionEndedRef.current = onSessionEnded;

  // attempt is the retry trigger: bumping it re-runs the fetch.
  useEffect(() => {
    void attempt;
    const controller = new AbortController();
    setSchema({ kind: "loading" });
    void fetchNativeAppSchema({ serverUrl, fetchWithToken, signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "session-ended") {
          onSessionEndedRef.current("expired");
          return;
        }
        setSchema(result.kind === "loaded" ? result : { kind: result.kind });
      },
    );
    return () => controller.abort();
  }, [serverUrl, fetchWithToken, attempt]);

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

  const fetchWithToken = useMemo(
    () => createBearerFetch(readToken, undefined, () => localeRef.current),
    [readToken],
  );
  const { schema, reload } = useSchemaState(serverUrl, fetchWithToken, props.onSessionEnded);
  const dispatcher = useMemo(
    () =>
      withSessionEndedDetection(
        createLiveDispatcher({ baseUrl: serverUrl, fetch: fetchWithToken }),
        sessionSignal,
      ),
    [serverUrl, fetchWithToken, sessionSignal],
  );
  const liveEvents = useMemo(
    () =>
      createNativeLiveEvents({
        serverUrl,
        getToken: readToken,
        onSessionEnded: () => onSessionEndedRef.current("expired"),
      }),
    [serverUrl, readToken],
  );
  const fileServer = useMemo(
    () =>
      createNativeFileServer({
        serverUrl,
        fetchWithToken,
        getToken: readToken,
        getLocale: () => localeRef.current,
        onSessionEnded: () => sessionSignal.notify(),
      }),
    [serverUrl, fetchWithToken, readToken, sessionSignal],
  );
  const primitives = useMemo(createNativePrimitives, []);

  useEffect(
    () => sessionSignal.subscribe(() => onSessionEndedRef.current("expired")),
    [sessionSignal],
  );
  useGapLineLogging(board, props.onGapLine);

  const features = schema.kind === "loaded" ? schema.app.features : EMPTY_FEATURES;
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
    () => customScreenMap(features, customScreens, props.webUrl ?? serverUrl),
    [features, customScreens, props.webUrl, serverUrl],
  );
  const webOnlyScreenIds = useMemo(
    () => webOnlyScreenIdsOf(features, customScreens),
    [features, customScreens],
  );
  useWarnWebOnlyScreens(features, customScreens);
  const account = useAccountProfile(dispatcher, user);
  const signOut = (): void => {
    // The token is read synchronously inside the call, so ending the session right after cannot drop it.
    void revokeServerSession({ serverUrl, fetchWithToken });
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
                    <DispatcherProvider dispatcher={dispatcher}>
                      <NativePushRegistration />
                      <LiveEventsProvider value={liveEvents}>
                        <DashboardBodyProvider value={NativeDashboardBody}>
                          <TimelineBodyProvider value={NativeTimelineBody}>
                            <ExtensionSectionsProvider value={extensionSections}>
                              <ExtensionSectionFallbackContext value={WebOnlySection}>
                                <CustomScreensProvider value={customScreenComponents}>
                                  <WebOnlyScreensContext value={webOnlyScreenIds}>
                                    <CurrentUserProvider user={account.currentUser}>
                                      <NativeActionNotifier>
                                        <ListCreateInToolbarProvider value>
                                          {schema.kind === "loaded" ? (
                                            <NativeShell
                                              app={schema.app}
                                              user={account.user}
                                              showGaps={showGaps}
                                              {...(props.appName !== undefined && {
                                                appName: props.appName,
                                              })}
                                              {...(props.accountEntries !== undefined && {
                                                accountEntries: props.accountEntries,
                                              })}
                                              {...(props.links !== undefined && {
                                                links: props.links,
                                              })}
                                              serverUrl={props.serverUrl}
                                              {...(props.accountActions !== undefined && {
                                                accountActions: props.accountActions,
                                              })}
                                              {...(props.hiddenScreens !== undefined && {
                                                hiddenScreens: props.hiddenScreens,
                                              })}
                                              {...(props.appVersion !== undefined && {
                                                appVersion: props.appVersion,
                                              })}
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
                                    </CurrentUserProvider>
                                  </WebOnlyScreensContext>
                                </CustomScreensProvider>
                              </ExtensionSectionFallbackContext>
                            </ExtensionSectionsProvider>
                          </TimelineBodyProvider>
                        </DashboardBodyProvider>
                      </LiveEventsProvider>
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
