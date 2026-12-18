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
import { PageVisibilityProvider } from "../context/page-visibility-context.tsx";
import { rendererWarn } from "../dev-console.ts";
import type { LocaleResolver } from "../headless/index.ts";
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
import { createAppStateVisibilityStore } from "./app-state-visibility.ts";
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
import type { HomeCreateEntry } from "./home-create-menu.ts";
import { HomeNoticeContext } from "./home-screen-context.ts";
import { KeyboardRoom } from "./keyboard-room.tsx";
import { KumikoNativeApp, type SessionEndReason, settledEndReason } from "./kumiko-native-app.tsx";
import type { DeviceSession, NativeSession } from "./native-session.ts";
import type { OutboxSender } from "./outbox/outbox-runner.ts";
import { createBearerFetch, removeCachedAppSchema } from "./server-access.ts";
import { type SignInAccountActions, SignInPage } from "./sign-in-page.tsx";
import { SignInBrandProvider } from "./sign-in-parts.tsx";
import { revokeServerSession } from "./sign-out.ts";
import {
  askServerForUser,
  clearStoredSession,
  removeStoredDeviceSession,
  restoreStoredSession,
  saveRenewedSession,
  saveStoredDeviceSession,
  saveStoredToken,
  storageInCallOrder,
  storageWritingWhile,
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
  /** The start page's plus entries (iOS header, Android button), by short screen id, also of `appScreens`; set, they replace the ones derived from the lists. Empty: no plus; one entry: a tap opens it directly. An entry whose screen does not exist or the user may not open is left out; `hiddenScreens`/`visibleScreens` do not apply, the app names these on purpose. */
  readonly homeCreateEntries?: readonly HomeCreateEntry[];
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
  /** Fixed place at the very top of the start page (dashboard, list or menu), independent of any status card. A component without props that draws nothing when it has nothing to say. */
  readonly homeNotice?: ComponentType;
  /** Platform pieces from a binding package, e.g. `iosSystemControls`; missing ones fall back to drawn parts. */
  readonly systemControls?: NativeSystemControls;
  /** Asks for Face ID, fingerprint or the device passcode at a start with a stored session and after `afterSeconds` in the background; while the app is away an opaque cover hides it. Needs `systemControls.biometrics`; default: no lock. */
  readonly appLock?: AppLockOption;
  /** Roles that receive notifications: only they are asked for the permission at sign-in. Default: everyone, when `systemControls.push` is set. */
  readonly pushRoles?: readonly string[];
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

function LockedWhenEnabled({
  biometrics,
  appLock,
  lockedAtStart,
  appName,
  brand,
  Overlay,
  resolver,
  fallbackBundles,
  onSignOut,
  onUnavailable,
  children,
}: {
  readonly biometrics: NativeSystemControls["biometrics"];
  readonly Overlay: NativeSystemControls["LockOverlay"];
  readonly appLock: AppLockOption | undefined;
  readonly lockedAtStart: boolean;
  readonly appName: string | undefined;
  readonly brand: ReactNode;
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
        {...(brand !== undefined && { brand })}
        {...(Overlay !== undefined && { Overlay })}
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

const appVisibility = createAppStateVisibilityStore();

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
  // Changes with every start and end of a session, so async work can tell that its session is over.
  // Also the remount key: the token itself never shows up in React's tooling.
  const sessionEpoch = useRef(0);
  const epoch = sessionEpoch.current;
  // For the app below: work it still has running after the sign-out must not go on with the next person's token.
  const getTokenOfThisSession = useCallback(
    () => (sessionEpoch.current === epoch ? tokenRef.current : undefined),
    [epoch],
  );
  const deviceRef = useRef<DeviceSession | undefined>(undefined);
  // Opened from the stored user without the server; the first answer brings the current roles.
  const userRefreshPending = useRef(false);
  const { network, fileStore } = controls;
  const secureStorage = useMemo(
    () =>
      controls.secureStorage === undefined ? undefined : storageInCallOrder(controls.secureStorage),
    [controls.secureStorage],
  );
  const user = session?.user;
  const [restoring, setRestoring] = useState(secureStorage !== undefined);
  const [endReason, setEndReason] = useState<SessionEndReason | undefined>(undefined);
  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [lockedAtStart, setLockedAtStart] = useState(false);
  const lockAvailable = useLockAvailability(props, controls);
  const onSignedOutRef = useRef(props.onSignedOut);
  onSignedOutRef.current = props.onSignedOut;
  const endSession = useCallback(
    (reason: SessionEndReason) => {
      sessionEpoch.current += 1;
      deviceRef.current = undefined;
      userRefreshPending.current = false;
      tokenRef.current = undefined;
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
        const startedIn = sessionEpoch.current;
        const result = await renewDeviceSession({ serverUrl, device });
        // skip: the session ended while the renewal ran
        if (sessionEpoch.current !== startedIn) return "no-device-session";
        if (result.kind === "refused") {
          endSession("expired");
          return "refused";
        }
        if (result.kind === "unreachable") return "unreachable";
        const kept =
          secureStorage === undefined
            ? result.device
            : await saveRenewedSession(
                storageWritingWhile(secureStorage, () => sessionEpoch.current === startedIn),
                serverUrl,
                result,
                device,
              );
        // skip: the session ended during the write, and its end removed the entries
        if (sessionEpoch.current !== startedIn) return "no-device-session";
        deviceRef.current = kept;
        tokenRef.current = result.token;
        setSession({ token: result.token, user: kept.user });
        return "renewed";
      }),
    [serverUrl, secureStorage, endSession],
  );
  const bearerFetch = useMemo(() => createBearerFetch(getToken), [getToken]);
  const renewingFetch = useMemo(
    () => createRenewingFetch({ send: bearerFetch, getToken, renew: renewSession }),
    [bearerFetch, getToken, renewSession],
  );
  const startSession = useCallback(
    (next: NativeSession) => {
      sessionEpoch.current += 1;
      const startedIn = sessionEpoch.current;
      tokenRef.current = next.token;
      deviceRef.current = undefined;
      userRefreshPending.current = false;
      setEndReason(undefined);
      setPasswordNeeded(false);
      setLockedAtStart(false);
      setSession(next);
      if (secureStorage === undefined) return;
      const storage = storageWritingWhile(secureStorage, () => sessionEpoch.current === startedIn);
      void (async () => {
        // First, so the secret of the previous sign-in never lies beside the new token.
        await removeStoredDeviceSession(secureStorage, serverUrl);
        await saveStoredToken(storage, serverUrl, next.token);
        // skip: the session already ended
        if (sessionEpoch.current !== startedIn) return;
        const device = await registerDeviceSession({
          serverUrl,
          token: next.token,
          user: next.user,
        });
        // skip: no device sessions on this server, or the session already ended
        if (device === undefined || sessionEpoch.current !== startedIn) return;
        deviceRef.current = device;
        await saveStoredDeviceSession(storage, serverUrl, device);
      })();
    },
    [secureStorage, serverUrl],
  );
  // Token and secret are taken at the call, so ending the session right after cannot drop them.
  const revokeSession = useCallback((): Promise<void> => {
    const token = tokenRef.current;
    const device = deviceRef.current;
    return revokeServerSession({
      serverUrl,
      fetchWithToken: createBearerFetch(() => token),
      renewToken: async () => {
        if (device === undefined) return undefined;
        const renewed = await renewDeviceSession({ serverUrl, device });
        return renewed.kind === "renewed" ? renewed.token : undefined;
      },
    });
  }, [serverUrl]);
  const signOutFromLock = useCallback(
    (needsPassword: boolean) => {
      void revokeSession();
      setPasswordNeeded(needsPassword);
      // Unsent outbox entries stay: whoever holds the locked phone must not delete them.
      if (fileStore !== undefined && user !== undefined) {
        void removeCachedAppSchema(fileStore, serverUrl, user.id, user.tenantId);
      }
      endSession(needsPassword ? "lock-unavailable" : "signed-out");
    },
    [serverUrl, revokeSession, endSession, fileStore, user],
  );
  // The app asked for a lock, but this device has nothing to lock with: a stored session must not open it.
  const lockMissing =
    props.appLock !== undefined &&
    controls.biometrics !== undefined &&
    lockAvailable === false &&
    lockedAtStart &&
    session !== undefined;
  useEffect(() => {
    if (lockMissing) signOutFromLock(true);
  }, [lockMissing, signOutFromLock]);
  useEffect(() => {
    if (secureStorage === undefined) return;
    let cancelled = false;
    void restoreStoredSession(secureStorage, serverUrl).then((restored) => {
      if (cancelled) return;
      if (restored.kind === "restored") {
        sessionEpoch.current += 1;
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
    const token = tokenRef.current;
    if (token === undefined) return;
    const startedIn = sessionEpoch.current;
    // The fetch sets the token itself, so a renewal on the way is picked up.
    const answer = await askServerForUser(serverUrl, token, renewingFetch);
    // skip: the answer belongs to a session that is over
    if (sessionEpoch.current !== startedIn) return;
    if (answer.kind === "refused") endSession("expired");
    if (answer.kind !== "user") return;
    const { user } = answer;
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
        <PageVisibilityProvider value={appVisibility}>
          <SafeAreaProvider>
            <KeyboardRoom>
              <NativeAppThemeScope appTheme={appTheme}>
                {restoring || lockAvailable === undefined || lockMissing ? (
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
                    key={epoch}
                    biometrics={lockAvailable ? controls.biometrics : undefined}
                    appLock={props.appLock}
                    lockedAtStart={lockedAtStart}
                    appName={props.appName}
                    brand={props.signInBrand}
                    Overlay={controls.LockOverlay}
                    resolver={resolver}
                    fallbackBundles={signInBundles}
                    onSignOut={() => signOutFromLock(false)}
                    onUnavailable={() => signOutFromLock(true)}
                  >
                    <HomeStatusContext value={props.homeStatus}>
                      <HomeNoticeContext value={props.homeNotice}>
                        <KumikoNativeApp
                          {...props}
                          serverUrl={serverUrl}
                          getToken={getTokenOfThisSession}
                          user={session.user}
                          onSessionEnded={endSession}
                          renewSession={renewSession}
                          revokeSession={revokeSession}
                          translations={translations}
                        />
                      </HomeNoticeContext>
                    </HomeStatusContext>
                  </LockedWhenEnabled>
                )}
              </NativeAppThemeScope>
            </KeyboardRoom>
          </SafeAreaProvider>
        </PageVisibilityProvider>
      </Root>
    </SystemControlsContext>
  );
}
