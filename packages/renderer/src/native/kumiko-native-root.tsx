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
import { Platform, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { AppTheme } from "../app/app-theme.ts";
import type { ExtensionSectionsMap } from "../app/extension-sections.tsx";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  type TranslationsByLocale,
} from "../index.ts";
import type { AccountEntry } from "./account-context.ts";
import { AndroidDialogHost } from "./android-dialog.tsx";
import type { AppLink } from "./app-links.tsx";
import { NativeAppThemeScope } from "./app-theme-scope.tsx";
import { HomeStatusContext, type HomeStatusProps } from "./dashboard-status-card.tsx";
import { deviceLocaleTag, resolveNativeLocale } from "./device-locale.ts";
import { KumikoNativeApp, type SessionEndReason, settledEndReason } from "./kumiko-native-app.tsx";
import type { NativeSession } from "./native-session.ts";
import { type SignInAccountActions, SignInPage } from "./sign-in-page.tsx";
import { SignInBrandProvider } from "./sign-in-parts.tsx";
import { clearStoredToken, restoreStoredSession, saveStoredToken } from "./stored-session.ts";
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

function optionalAppPropsOf(props: KumikoNativeRootProps) {
  const { appTheme, customScreens, extensionSections, locale, showGaps, onGapLine } = props;
  return {
    ...(appTheme !== undefined && { appTheme }),
    ...(customScreens !== undefined && { customScreens }),
    ...(extensionSections !== undefined && { extensionSections }),
    ...(props.appName !== undefined && { appName: props.appName }),
    ...(props.webUrl !== undefined && { webUrl: props.webUrl }),
    ...(props.accountEntries !== undefined && { accountEntries: props.accountEntries }),
    ...(props.links !== undefined && { links: props.links }),
    ...(props.appVersion !== undefined && { appVersion: props.appVersion }),
    ...(props.hiddenScreens !== undefined && { hiddenScreens: props.hiddenScreens }),
    ...(props.accountActions !== undefined && { accountActions: props.accountActions }),
    ...(locale !== undefined && { locale }),
    ...(showGaps !== undefined && { showGaps }),
    ...(onGapLine !== undefined && { onGapLine }),
  };
}

function SignedOut({
  props,
  endReason,
  onSignedIn,
}: {
  readonly props: KumikoNativeRootProps;
  readonly endReason: SessionEndReason | undefined;
  readonly onSignedIn: (session: NativeSession) => void;
}): ReactNode {
  const Home = props.signedOutHome;
  // Only someone who chose to leave starts on the app's own page.
  const [entry, setEntry] = useState<"home" | "sign-in" | "sign-up">(
    endReason === "expired" || endReason === "password-changed" ? "sign-in" : "home",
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

/** Sign-in, then the app. The session lives in memory; with `secureStorage` it also survives a restart. */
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
  const { secureStorage } = controls;
  const [restoring, setRestoring] = useState(secureStorage !== undefined);
  const [endReason, setEndReason] = useState<SessionEndReason | undefined>(undefined);
  const endSession = useCallback(
    (reason: SessionEndReason) => {
      setEndReason((known) => settledEndReason(known, reason));
      setSession(undefined);
      if (secureStorage !== undefined) void clearStoredToken(secureStorage, serverUrl);
    },
    [secureStorage, serverUrl],
  );
  // Counts sign-ins for the remount key, so the token itself never shows up in React's tooling.
  const signInCount = useRef(0);
  const startSession = useCallback(
    (next: NativeSession) => {
      signInCount.current += 1;
      setEndReason(undefined);
      setSession(next);
      if (secureStorage !== undefined) void saveStoredToken(secureStorage, serverUrl, next.token);
    },
    [secureStorage, serverUrl],
  );
  useEffect(() => {
    if (secureStorage === undefined) return;
    let cancelled = false;
    void restoreStoredSession(secureStorage, serverUrl).then((restored) => {
      if (cancelled) return;
      if (restored.kind === "restored") {
        signInCount.current += 1;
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
            {restoring ? (
              <BlankSurface />
            ) : session === undefined ? (
              <LocaleProvider resolver={resolver} fallbackBundles={signInBundles}>
                <SignedOut props={props} endReason={endReason} onSignedIn={startSession} />
              </LocaleProvider>
            ) : (
              <HomeStatusContext value={props.homeStatus}>
                <KumikoNativeApp
                  // A new sign-in means a new user: remount so nothing of the previous session lingers.
                  key={signInCount.current}
                  serverUrl={serverUrl}
                  getToken={getToken}
                  user={session.user}
                  onSessionEnded={endSession}
                  translations={translations}
                  {...optionalAppPropsOf(props)}
                />
              </HomeStatusContext>
            )}
          </NativeAppThemeScope>
        </SafeAreaProvider>
      </Root>
    </SystemControlsContext>
  );
}
