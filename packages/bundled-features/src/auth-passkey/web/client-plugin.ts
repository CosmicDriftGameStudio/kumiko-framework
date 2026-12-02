import {
  type ExtensionSectionComponent,
  mergeTranslations,
  type TranslationsByLocale,
} from "@cosmicdrift/kumiko-renderer";
import type { ComponentType, ReactNode } from "react";
import { PASSKEY_ADD_PANEL_COMPONENT } from "./constants.ts";
import { defaultTranslations } from "./i18n.ts";
import { PasskeyLoginProvider } from "./login-capability-provider.tsx";
import { PasskeyAddPanel } from "./passkey-add-panel.tsx";

export type AuthPasskeyClientOptions = {
  /** Key overrides per locale, merged with the default bundles (de/en). */
  readonly translations?: TranslationsByLocale;
};

export type AuthPasskeyClientFeature = {
  readonly name: "auth-passkey";
  readonly providers: readonly ComponentType<{ children: ReactNode }>[];
  readonly gates: readonly ComponentType<{ children: ReactNode }>[];
  readonly translations: TranslationsByLocale;
  readonly extensionSectionComponents: Readonly<Record<string, ExtensionSectionComponent>>;
};

// Supplies the "add passkey" panel of the account-security dashboard, the passkey sign-in the login screen offers, and the default translations.
export function authPasskeyClient(options?: AuthPasskeyClientOptions): AuthPasskeyClientFeature {
  return {
    name: "auth-passkey",
    providers: [PasskeyLoginProvider],
    gates: [],
    translations: mergeTranslations(defaultTranslations, options?.translations ?? {}),
    extensionSectionComponents: { [PASSKEY_ADD_PANEL_COMPONENT]: PasskeyAddPanel },
  };
}
