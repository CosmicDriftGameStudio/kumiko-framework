// Client feature factory for auth-mfa — mirrors emailPasswordClient()'s
// shape so apps register both the same way:
// createKumikoApp({ clientFeatures: [emailPasswordClient(), authMfaClient()] }).
// No gates: MfaVerifyScreen isn't a route gate, it's a state swap wired
// via EmailPasswordClientOptions.mfaVerifyScreen. This factory merges the
// default de/en translations. The enroll screen is declarative (secretMint); MfaEnableScreen draws
// it only for an app that turns the screen into a custom one through `adaptSchema`.

import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";
import type { ComponentType, ReactNode } from "react";
import { MFA_ENABLE_SCREEN_ID } from "./constants.ts";
import { defaultTranslations, mergeTranslations } from "./i18n.ts";
import { MfaEnableScreen } from "./mfa-enable-screen.tsx";

export type AuthMfaClientOptions = {
  /** Key overrides per locale, merged with the default bundles (de/en). */
  readonly translations?: TranslationsByLocale;
};

export type AuthMfaClientFeature = {
  readonly name: "auth-mfa";
  readonly providers: readonly ComponentType<{ children: ReactNode }>[];
  readonly gates: readonly ComponentType<{ children: ReactNode }>[];
  readonly translations: TranslationsByLocale;
  readonly components: Readonly<Record<string, ComponentType>>;
};

export function authMfaClient(options: AuthMfaClientOptions = {}): AuthMfaClientFeature {
  return {
    name: "auth-mfa",
    providers: [],
    gates: [],
    translations: mergeTranslations(defaultTranslations, options.translations ?? {}),
    components: { [MFA_ENABLE_SCREEN_ID]: MfaEnableScreen },
  };
}
