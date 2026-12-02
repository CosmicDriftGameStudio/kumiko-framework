// Default bundles for auth-passkey errors, keyed `auth.passkey.errors.<slug>`.
import {
  mergeTranslations,
  type TranslationsByLocale,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import { AUTH_PASSKEY_I18N } from "./screen-i18n.ts";

const errorTranslations: TranslationsByLocale = {
  en: {
    "auth.passkey.errors.invalidChallenge": "Your passkey request expired. Please try again.",
    "auth.passkey.errors.registrationFailed": "The passkey could not be registered.",
    "auth.passkey.errors.alreadyRegistered": "This passkey is already registered.",
    "auth.passkey.errors.notFound": "Passkey not found.",
    "auth.passkey.errors.loginFailed": "Passkey sign-in failed.",
    "auth.passkey.errors.reauthRequired": "The password or the code from your app is not correct.",
    "auth.passkey.errors.emailNotVerified": "Confirm your email address before adding a passkey.",
    "auth.passkey.errors.codeInvalid": "The code is not correct or has expired.",
  },
  de: {
    "auth.passkey.errors.invalidChallenge":
      "Die Passkey-Anfrage ist abgelaufen. Bitte versuche es erneut.",
    "auth.passkey.errors.registrationFailed": "Der Passkey konnte nicht registriert werden.",
    "auth.passkey.errors.alreadyRegistered": "Dieser Passkey ist bereits registriert.",
    "auth.passkey.errors.notFound": "Passkey nicht gefunden.",
    "auth.passkey.errors.loginFailed": "Die Anmeldung mit Passkey ist fehlgeschlagen.",
    "auth.passkey.errors.reauthRequired":
      "Das Passwort oder der Code aus der App ist nicht korrekt.",
    "auth.passkey.errors.emailNotVerified":
      "Bestätige zuerst deine E-Mail-Adresse, bevor du einen Passkey hinzufügst.",
    "auth.passkey.errors.codeInvalid": "Der Code ist nicht korrekt oder abgelaufen.",
  },
};

export const defaultTranslations: TranslationsByLocale = mergeTranslations(
  errorTranslations,
  translationsByLocaleFromKeys(AUTH_PASSKEY_I18N),
);
