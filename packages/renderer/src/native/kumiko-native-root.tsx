import {
  type ComponentType,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, Platform, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { AppTheme } from "../app/app-theme.ts";
import type { ExtensionSectionsMap } from "../app/extension-sections.tsx";
import { rendererWarn } from "../dev-console.ts";
import type { LocaleResolver } from "../headless/index.ts";
import { isRecord } from "../headless/is-record.ts";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  type TranslationsByLocale,
} from "../index.ts";
import type { AccountEntry } from "./account-context.ts";
import { AndroidDialogHost } from "./android-dialog.tsx";
import type { AppLink } from "./app-links.tsx";
import { AppLock, type AppLockOption } from "./app-lock.tsx";
import { NativeAppThemeScope } from "./app-theme-scope.tsx";
import { HomeStatusContext, type HomeStatusProps } from "./dashboard-status-card.tsx";
import { deviceLocaleTag, resolveNativeLocale } from "./device-locale.ts";
import {
  createRenewingFetch,
  type RenewOutcome,
  registerDeviceSession,
  renewDeviceSession,
  singleFlight,
  tokenNeedsRenewal,
} from "./device-session.ts";
import { KumikoNativeApp, type SessionEndReason, settledEndReason } from "./kumiko-native-app.tsx";
import { appUserOf, type DeviceSession, type NativeSession } from "./native-session.ts";
import type { OutboxSender } from "./outbox/outbox-runner.ts";
import { createBearerFetch } from "./server-access.ts";
import { type SignInAccountActions, SignInPage } from "./sign-in-page.tsx";
import { SignInBrandProvider } from "./sign-in-parts.tsx";
import { revokeServerSession } from "./sign-out.ts";
import {
  clearStoredSession,
  restoreStoredSession,
  saveRenewedSession,
  saveStoredDeviceSession,
  saveStoredToken,
} from "./stored-session.ts";
import { type NativeSystemControls, SystemControlsContext } from "./system-controls.ts";
import { useNativeTheme } from "./theme.tsx";

export type SignedOutHomeProps = {
  readonly openSignIn: () => void;
  /** Opens the sign-up page; the sign-in when the app has no sign-up (`accountActions.signUp`). */
  readonly openSignUp: () => void;
};

export type KumikoNativeRootProps = {
  readonly serverUrl: string;
  readonly appTheme?: AppTheme;
  /** Native implementations of hand-built (`custom`) screens by screen id. */
  readonly customScreens?: Readonly<Record<string, ComponentType>>;
  /** Native implementations of extension sections by `__component` name, e.g. `customFieldsClient().extensionSectionComponents`. */
  readonly extensionSections?: ExtensionSectionsMap;
  /** Fixed language. Without it the device language applies where there are translations for it. */
  readonly locale?: string;
  /** Language packs the app brings, e.g. `localeDeClient().translations`; they count for the language choice. The first pack with a key wins, also over the server's text. */
  readonly translations?: readonly TranslationsByLocale[];
  /** Address of the web app (with its path prefix when it is mounted under one); where "open on the web" leads. Default: `serverUrl`. */
  readonly webUrl?: string;
  /** Screens the account page lists above signing out, e.g. `profile` and `privacy-center`; the web's user menu gets them from the app as well. */
  readonly accountEntries?: readonly AccountEntry[];
  /** Sign-up, password reset and unlock links on the sign-in. Each needs its `/api/auth` route on the server; default: none. */
  readonly accountActions?: SignInAccountActions;
  /** The page shown without a session instead of the sign-in; `openSignIn` leads there and the sign-in leads back. A session the server ended still goes straight to the sign-in. */
  readonly signedOutHome?: ComponentType<SignedOutHomeProps>;
  /** Legal and help pages (`label` is a translation key): small under the sign-in and a group on the account page. Only https addresses show. */
  readonly links?: readonly AppLink[];
  /** The app version, a quiet line at the bottom of the account page. */
  readonly appVersion?: string;
  /** Qualified screen names (`feature:screen:id`) left out of the start page menu, the search and the plus menu; groups left empty go too. Display only, not an access rule: the screens stay reachable by link. */
  readonly hiddenScreens?: readonly string[];
  /** Allow list of qualified screen names: when set, only these stay in the start page menu, the search and the plus menu; `hiddenScreens` still removes on top. Display only, not an access rule. */
  readonly visibleScreens?: readonly string[];
  /** Shown above the sign-in title. */
  readonly appName?: string;
  /** A logo or wordmark above the sign-in. When set, the sign-in, sign-up, password link and second factor show the brand card look. */
  readonly signInBrand?: ReactNode;
  /** A decoration behind the brand card, e.g. a pattern over the whole page; needs `signInBrand`. */
  readonly signInBackdrop?: ReactNode;
  /** A surface beside the card on wide windows; needs `signInBrand`. */
  readonly signInAside?: ReactNode;
  /** The app's own drawing of the start page's status, in place of the coloured card. */
  readonly homeStatus?: ComponentType<HomeStatusProps>;
  /** Platform pieces from a binding package, e.g. `iosSystemControls`; missing ones fall back to drawn parts. */
  readonly systemControls?: NativeSystemControls;
  /** Asks for Face ID, fingerprint or the device passcode at a start with a stored session and after `afterSeconds` in the background; while the app is away an opaque cover hides it. Needs `systemControls.biometrics`; default: no lock. */
  readonly appLock?: AppLockOption;
  /** Senders of `useOutbox().enqueue` items by `kind`; the outbox needs `systemControls.fileStore`. */
  readonly outboxSenders?: Readonly<Record<string, OutboxSender>>;
  /** Pages only the phone app has, by short screen id; see `KumikoNativeAppProps.appScreens`. */
  readonly appScreens?: Readonly<Record<string, ComponentType>>;
  /** The person signed out (also from the app lock), not when the server ended the session: the place to delete what the app stored on the device itself. A failure here does not stop the sign-out. */
  readonly onSignedOut?: () => void | Promise<void>;
  readonly showGaps?: boolean;
  readonly onGapLine?: (line: string) => void;
};

const NO_TRANSLATIONS: readonly TranslationsByLocale[] = [];
const NO_SYSTEM_CONTROLS: NativeSystemControls = {};
// A token refused again this soon after its renewal will not get better by renewing once more.
const RENEWED_JUST_NOW_MS = 30_000;

// Same colour as the sign-in and the app, so the check at start shows no flash of either.
function BlankSurface(): ReactNode {
  const { background } = useNativeTheme();
  return <View testID="session-restoring" style={{ flex: 1, backgroundColor: background }} />;
}

function SignedOut({
  props,
  endReason,
  passwordNeeded,
  onSignedIn,
}: {
  readonly props: KumikoNativeRootProps;
  readonly endReason: SessionEndReason | undefined;
  /** The app lock could not confirm the person; only the password lets them in again. */
  readonly passwordNeeded: boolean;
  readonly onSignedIn: (session: NativeSession) => void;
}): ReactNode {
  const Home = props.signedOutHome;
  // Only someone who chose to leave starts on the app's own page.
  const [entry, setEntry] = useState<"home" | "sign-in" | "sign-up">(
    endReason === "expired" || endReason === "password-changed" || passwordNeeded
      ? "sign-in"
      : "home",
  );
  const onHome = Home !== undefined && entry === "home";
  const leaveSignIn = Home === undefined ? undefined : () => setEntry("home");
  if (onHome) {
    return (
      <>
        <Home openSignIn={() => setEntry("sign-in")} openSignUp={() => setEntry("sign-up")} />
        {Platform.OS === "android" ? <AndroidDialogHost /> : null}
      </>
    );
  }
  return (
    <SignInBrandProvider
      brand={props.signInBrand}
      backdrop={props.signInBackdrop}
      aside={props.signInAside}
    >
      <SignInPage
        serverUrl={props.serverUrl}
        {...(props.webUrl !== undefined && { webUrl: props.webUrl })}
        appName={props.appName}
        sessionExpired={endReason === "expired"}
        passwordChanged={endReason === "password-changed"}
        {...(props.accountActions !== undefined && { accountActions: props.accountActions })}
        {...(props.links !== undefined && { links: props.links })}
        {...(leaveSignIn !== undefined && { onBack: leaveSignIn })}
        startOnSignUp={entry === "sign-up"}
        onSignedIn={onSignedIn}
      />
    </SignInBrandProvider>
  );
}

function isRecordWithSuccess(body: unknown): body is Readonly<Record<string, unknown>> {
  return isRecord(body) && body["isSuccess"] === true;
}

function LockedWhenEnabled({
  biometrics,
  appLock,
  lockedAtStart,
  appName,
  resolver,
  fallbackBundles,
  onSignOut,
  onUnavailable,
  children,
}: {
  readonly biometrics: NativeSystemControls["biometrics"];
  readonly appLock: AppLockOption | undefined;
  readonly lockedAtStart: boolean;
  readonly appName: string | undefined;
  readonly resolver: LocaleResolver;
  readonly fallbackBundles: readonly TranslationsByLocale[];
  readonly onSignOut: () => void;
  readonly onUnavailable: () => void;
  readonly children: ReactNode;
}): ReactNode {
  if (biometrics === undefined || appLock === undefined) return children;
  return (
    <LocaleProvider resolver={resolver} fallbackBundles={fallbackBundles}>
      <AppLock
        biometrics={biometrics}
        afterSeconds={appLock.afterSeconds}
        lockedAtStart={lockedAtStart}
        {...(appName !== undefined && { appName })}
        onSignOut={onSignOut}
        onUnavailable={onUnavailable}
      >
        {children}
      </AppLock>
    </LocaleProvider>
  );
}

function useLockAvailability(
  props: KumikoNativeRootProps,
  controls: NativeSystemControls,
): boolean | undefined {
  const wanted = props.appLock !== undefined && controls.biometrics !== undefined;
  const { biometrics } = controls;
  const [available, setAvailable] = useState<boolean | undefined>(wanted ? undefined : false);
  useEffect(() => {
    if (!wanted || biometrics === undefined) {
      setAvailable(false);
      return;
    }
    let cancelled = false;
    void biometrics
      .isAvailable()
      .catch(() => false)
      .then((result) => {
        if (!cancelled) setAvailable(result);
      });
    return () => {
      cancelled = true;
    };
  }, [wanted, biometrics]);
  return available;
}

/** Sign-in, then the app. The session lives in memory; with `secureStorage` it also survives a restart and renews itself through a device secret. */
export function KumikoNativeRoot(props: KumikoNativeRootProps): ReactNode {
  const { serverUrl, appTheme, locale } = props;
  const controls = props.systemControls ?? NO_SYSTEM_CONTROLS;
  const Root = controls.Root ?? Fragment;
  const translations = props.translations ?? NO_TRANSLATIONS;
  const signInBundles = useMemo(() => [...translations, kumikoDefaultTranslations], [translations]);
  const [session, setSession] = useState<NativeSession | undefined>(undefined);
  const tokenRef = useRef<string | undefined>(undefined);
  tokenRef.current = session?.token;
  const getToken = useCallback(() => tokenRef.current, []);
  const deviceRef = useRef<DeviceSession | undefined>(undefined);
  // Opened from the stored user without the server; the first answer brings the current roles.
  const userRefreshPending = useRef(false);
  const { secureStorage, network } = controls;
  const [restoring, setRestoring] = useState(secureStorage !== undefined);
  const [endReason, setEndReason] = useState<SessionEndReason | undefined>(undefined);
  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [lockedAtStart, setLockedAtStart] = useState(false);
  const lockAvailable = useLockAvailability(props, controls);
  const onSignedOutRef = useRef(props.onSignedOut);
  onSignedOutRef.current = props.onSignedOut;
  const lastRenewalAt = useRef<number | undefined>(undefined);
  const endSession = useCallback(
    (reason: SessionEndReason) => {
      deviceRef.current = undefined;
      userRefreshPending.current = false;
      tokenRef.current = undefined;
      lastRenewalAt.current = undefined;
      setEndReason((known) => settledEndReason(known, reason));
      setSession(undefined);
      if (secureStorage !== undefined) void clearStoredSession(secureStorage, serverUrl);
      if (reason === "signed-out") {
        // Runs after the sign-out took effect; neither a throw nor a rejection may undo it.
        void Promise.resolve()
          .then(() => onSignedOutRef.current?.())
          .catch((error: unknown) => rendererWarn("[kumiko] onSignedOut failed", error));
      }
    },
    [secureStorage, serverUrl],
  );
  const renewSession = useMemo(
    () =>
      singleFlight(async (): Promise<RenewOutcome> => {
        const device = deviceRef.current;
        if (device === undefined) return "no-device-session";
        const result = await renewDeviceSession({ serverUrl, device });
        // skip: the session ended while the renewal ran
        if (deviceRef.current !== device) return "no-device-session";
        if (result.kind === "refused") {
          endSession("expired");
          return "refused";
        }
        if (result.kind === "unreachable") return "unreachable";
        if (secureStorage !== undefined) await saveRenewedSession(secureStorage, serverUrl, result);
        if (deviceRef.current !== device) {
          // Signed out during the write: the entries just written must go as well.
          if (secureStorage !== undefined) void clearStoredSession(secureStorage, serverUrl);
          return "no-device-session";
        }
        deviceRef.current = result.device;
        tokenRef.current = result.token;
        lastRenewalAt.current = Date.now();
        setSession({ token: result.token, user: result.device.user });
        return "renewed";
      }),
    [serverUrl, secureStorage, endSession],
  );
  const bearerFetch = useMemo(() => createBearerFetch(getToken), [getToken]);
  const renewingFetch = useMemo(
    () => createRenewingFetch({ send: bearerFetch, getToken, renew: renewSession }),
    [bearerFetch, getToken, renewSession],
  );
  // The app renews on a refused request itself; this catches anything that reports the end without trying.
  const onAppSessionEnded = useCallback(
    (reason: SessionEndReason) => {
      const renewedAt = lastRenewalAt.current;
      const renewedJustNow =
        renewedAt !== undefined && Date.now() - renewedAt < RENEWED_JUST_NOW_MS;
      if (reason !== "expired" || deviceRef.current === undefined || renewedJustNow) {
        endSession(reason);
        return;
      }
      void renewSession();
    },
    [endSession, renewSession],
  );
  // Counts sign-ins for the remount key, so the token itself never shows up in React's tooling.
  const signInCount = useRef(0);
  const startSession = useCallback(
    (next: NativeSession) => {
      signInCount.current += 1;
      tokenRef.current = next.token;
      deviceRef.current = undefined;
      userRefreshPending.current = false;
      setEndReason(undefined);
      setPasswordNeeded(false);
      setLockedAtStart(false);
      setSession(next);
      if (secureStorage === undefined) return;
      void saveStoredToken(secureStorage, serverUrl, next.token).then(async () => {
        const device = await registerDeviceSession({
          serverUrl,
          token: next.token,
          user: next.user,
        });
        // skip: no device sessions on this server, or the session already ended
        if (device === undefined || tokenRef.current !== next.token) return;
        deviceRef.current = device;
        await saveStoredDeviceSession(secureStorage, serverUrl, device);
      });
    },
    [secureStorage, serverUrl],
  );
  const signOutFromLock = useCallback(
    (needsPassword: boolean) => {
      void revokeServerSession({ serverUrl, fetchWithToken: bearerFetch });
      setPasswordNeeded(needsPassword);
      endSession("signed-out");
    },
    [serverUrl, bearerFetch, endSession],
  );
  useEffect(() => {
    if (secureStorage === undefined) return;
    let cancelled = false;
    void restoreStoredSession(secureStorage, serverUrl).then((restored) => {
      if (cancelled) return;
      if (restored.kind === "restored") {
        signInCount.current += 1;
        deviceRef.current = restored.device;
        userRefreshPending.current = restored.offline;
        setLockedAtStart(true);
        setSession(restored.session);
      } else {
        setEndReason(restored.kind === "expired" ? "expired" : undefined);
      }
      setRestoring(false);
    });
    return () => {
      cancelled = true;
    };
  }, [secureStorage, serverUrl]);
  const refreshUserIfPending = useCallback(async () => {
    if (!userRefreshPending.current) return;
    let response: Response;
    try {
      response = await renewingFetch(`${serverUrl}/api/auth/session`, {
        headers: { Accept: "application/json" },
      });
    } catch {
      return;
    }
    if (response.status === 401) {
      if (tokenRef.current !== undefined) endSession("expired");
      return;
    }
    if (!response.ok) return;
    const body: unknown = await response.json().catch(() => null);
    const user = isRecordWithSuccess(body) ? appUserOf(body["user"]) : undefined;
    if (user === undefined || tokenRef.current === undefined) return;
    userRefreshPending.current = false;
    setSession((current) => (current === undefined ? current : { ...current, user }));
    const device = deviceRef.current;
    if (device !== undefined && secureStorage !== undefined) {
      const refreshed = { ...device, user };
      deviceRef.current = refreshed;
      await saveStoredDeviceSession(secureStorage, serverUrl, refreshed);
    }
  }, [renewingFetch, serverUrl, secureStorage, endSession]);
  const signedIn = session !== undefined;
  useEffect(() => {
    if (!signedIn) return;
    const onReturn = (): void => {
      const token = tokenRef.current;
      if (token === undefined) return;
      if (deviceRef.current !== undefined && tokenNeedsRenewal(token, Date.now())) {
        void renewSession().then(refreshUserIfPending);
        return;
      }
      void refreshUserIfPending();
    };
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") onReturn();
    });
    const stopNetwork = network?.subscribe((online) => {
      if (online) onReturn();
    });
    return () => {
      appState.remove();
      stopNetwork?.();
    };
  }, [signedIn, network, renewSession, refreshUserIfPending]);
  const resolver = useMemo(
    () =>
      createStaticLocaleResolver({
        locale: resolveNativeLocale({
          explicit: locale,
          deviceTag: deviceLocaleTag(),
          bundles: signInBundles,
        }),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    [locale, signInBundles],
  );

  return (
    <SystemControlsContext value={controls}>
      <Root>
        <SafeAreaProvider>
          <NativeAppThemeScope appTheme={appTheme}>
            {restoring || lockAvailable === undefined ? (
              <BlankSurface />
            ) : session === undefined ? (
              <LocaleProvider resolver={resolver} fallbackBundles={signInBundles}>
                <SignedOut
                  props={props}
                  endReason={endReason}
                  passwordNeeded={passwordNeeded}
                  onSignedIn={startSession}
                />
              </LocaleProvider>
            ) : (
              <LockedWhenEnabled
                // A new sign-in means a new user: remount so nothing of the previous session lingers.
                key={signInCount.current}
                biometrics={lockAvailable ? controls.biometrics : undefined}
                appLock={props.appLock}
                lockedAtStart={lockedAtStart}
                appName={props.appName}
                resolver={resolver}
                fallbackBundles={signInBundles}
                onSignOut={() => signOutFromLock(false)}
                onUnavailable={() => signOutFromLock(true)}
              >
                <HomeStatusContext value={props.homeStatus}>
                  <KumikoNativeApp
                    {...props}
                    serverUrl={serverUrl}
                    getToken={getToken}
                    user={session.user}
                    onSessionEnded={onAppSessionEnded}
                    renewSession={renewSession}
                    translations={translations}
                  />
                </HomeStatusContext>
              </LockedWhenEnabled>
            )}
          </NativeAppThemeScope>
        </SafeAreaProvider>
      </Root>
    </SystemControlsContext>
  );
}
