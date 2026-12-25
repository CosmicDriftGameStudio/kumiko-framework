// @runtime client
import { mergeTranslations, type TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { CONSENT_SCREEN_ID, OAUTH_FEATURE } from "../constants.ts";
import { ConsentGate, ConsentScreen, configureConsentScreen } from "./consent-screen.tsx";
import type { ConsentTexts } from "./consent-texts.ts";
import { defaultTranslations } from "./i18n.ts";

export type OauthServerClientOptions = {
  /** Wording of the page. A translation key must come from `translations` here or from another client
   *  feature: the page shows before the app schema loads, so server-side `r.translations` are missing. */
  readonly texts?: ConsentTexts;
  /** Wording per language for the keys used in `texts`. */
  readonly translations?: TranslationsByLocale;
};

export function oauthServerClient(options?: OauthServerClientOptions): ClientFeatureDefinition {
  configureConsentScreen(options?.texts ? { texts: options.texts } : {});
  return {
    name: OAUTH_FEATURE,
    translations: mergeTranslations(defaultTranslations, options?.translations ?? {}),
    gates: [ConsentGate],
    components: {
      [CONSENT_SCREEN_ID]: ConsentScreen,
    },
  };
}
