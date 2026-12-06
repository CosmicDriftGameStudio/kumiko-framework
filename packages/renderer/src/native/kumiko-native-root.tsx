import {
  type ComponentType,
  Fragment,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { AppTheme } from "../app/app-theme.ts";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  type TranslationsByLocale,
} from "../index.ts";
import { NativeAppThemeScope } from "./app-theme-scope.tsx";
import { deviceLocaleTag, resolveNativeLocale } from "./device-locale.ts";
import { KumikoNativeApp } from "./kumiko-native-app.tsx";
import type { NativeSession } from "./native-session.ts";
import { SignInPage } from "./sign-in-page.tsx";
import { type NativeSystemControls, SystemControlsContext } from "./system-controls.ts";

export type KumikoNativeRootProps = {
  readonly serverUrl: string;
  readonly appTheme?: AppTheme;
  /** Native implementations of hand-built (`custom`) screens by screen id. */
  readonly customScreens?: Readonly<Record<string, ComponentType>>;
  /** Fixed language. Without it the device language applies where there are translations for it. */
  readonly locale?: string;
  /** Language packs the app brings, e.g. `localeDeClient().translations`; they count for the language choice. */
  readonly translations?: readonly TranslationsByLocale[];
  /** Shown above the sign-in title. */
  readonly appName?: string;
  /** Platform pieces from a binding package, e.g. `iosSystemControls`; missing ones fall back to drawn parts. */
  readonly systemControls?: NativeSystemControls;
  readonly showGaps?: boolean;
  readonly onGapLine?: (line: string) => void;
};

const NO_TRANSLATIONS: readonly TranslationsByLocale[] = [];
const NO_SYSTEM_CONTROLS: NativeSystemControls = {};

/** Sign-in, then the app. The session lives in memory only. */
export function KumikoNativeRoot(props: KumikoNativeRootProps): ReactNode {
  const { serverUrl, appTheme, customScreens, locale, showGaps, onGapLine } = props;
  const controls = props.systemControls ?? NO_SYSTEM_CONTROLS;
  const Root = controls.Root ?? Fragment;
  const translations = props.translations ?? NO_TRANSLATIONS;
  const signInBundles = useMemo(() => [...translations, kumikoDefaultTranslations], [translations]);
  const [session, setSession] = useState<NativeSession | undefined>(undefined);
  const tokenRef = useRef<string | undefined>(undefined);
  tokenRef.current = session?.token;
  const getToken = useCallback(() => tokenRef.current, []);
  const endSession = useCallback(() => setSession(undefined), []);
  // Counts sign-ins for the remount key, so the token itself never shows up in React's tooling.
  const signInCount = useRef(0);
  const startSession = useCallback((next: NativeSession) => {
    signInCount.current += 1;
    setSession(next);
  }, []);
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
            {session === undefined ? (
              <LocaleProvider resolver={resolver} fallbackBundles={signInBundles}>
                <SignInPage
                  serverUrl={serverUrl}
                  appName={props.appName}
                  onSignedIn={startSession}
                />
              </LocaleProvider>
            ) : (
              <KumikoNativeApp
                // A new sign-in means a new user: remount so nothing of the previous session lingers.
                key={signInCount.current}
                serverUrl={serverUrl}
                getToken={getToken}
                user={session.user}
                onSessionEnded={endSession}
                {...(appTheme !== undefined && { appTheme })}
                {...(customScreens !== undefined && { customScreens })}
                translations={translations}
                {...(props.appName !== undefined && { appName: props.appName })}
                {...(locale !== undefined && { locale })}
                {...(showGaps !== undefined && { showGaps })}
                {...(onGapLine !== undefined && { onGapLine })}
              />
            )}
          </NativeAppThemeScope>
        </SafeAreaProvider>
      </Root>
    </SystemControlsContext>
  );
}
