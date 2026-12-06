import { type ComponentType, type ReactNode, useCallback, useMemo, useRef, useState } from "react";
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

export type KumikoNativeRootProps = {
  readonly serverUrl: string;
  readonly appTheme?: AppTheme;
  /** Native implementations of hand-built (`custom`) screens by screen id. */
  readonly customScreens?: Readonly<Record<string, ComponentType>>;
  /** Fixed language. Without it the device language applies where there are translations for it. */
  readonly locale?: string;
  /** Language packs the app brings, e.g. `localeDeClient().translations`; they count for the language choice. */
  readonly translations?: readonly TranslationsByLocale[];
  readonly showGaps?: boolean;
  readonly onGapLine?: (line: string) => void;
};

const NO_TRANSLATIONS: readonly TranslationsByLocale[] = [];

/** Sign-in, then the app. The session lives in memory only. */
export function KumikoNativeRoot(props: KumikoNativeRootProps): ReactNode {
  const { serverUrl, appTheme, customScreens, locale, showGaps, onGapLine } = props;
  const translations = props.translations ?? NO_TRANSLATIONS;
  const signInBundles = useMemo(() => [...translations, kumikoDefaultTranslations], [translations]);
  const [session, setSession] = useState<NativeSession | undefined>(undefined);
  const tokenRef = useRef<string | undefined>(undefined);
  tokenRef.current = session?.token;
  const getToken = useCallback(() => tokenRef.current, []);
  const endSession = useCallback(() => setSession(undefined), []);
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
    <SafeAreaProvider>
      <NativeAppThemeScope appTheme={appTheme}>
        {session === undefined ? (
          <LocaleProvider resolver={resolver} fallbackBundles={signInBundles}>
            <SignInPage serverUrl={serverUrl} onSignedIn={setSession} />
          </LocaleProvider>
        ) : (
          <KumikoNativeApp
            // A new token means a new user: remount so nothing of the previous session lingers.
            key={session.token}
            serverUrl={serverUrl}
            getToken={getToken}
            user={session.user}
            onSessionEnded={endSession}
            {...(appTheme !== undefined && { appTheme })}
            {...(customScreens !== undefined && { customScreens })}
            translations={translations}
            {...(locale !== undefined && { locale })}
            {...(showGaps !== undefined && { showGaps })}
            {...(onGapLine !== undefined && { onGapLine })}
          />
        )}
      </NativeAppThemeScope>
    </SafeAreaProvider>
  );
}
