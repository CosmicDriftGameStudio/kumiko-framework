// Default bundles for auth-passkey errors, keyed `auth.passkey.errors.<slug>`.
import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";

export const defaultTranslations: TranslationsByLocale = {
  en: {
    "auth.passkey.errors.invalidChallenge": "Your passkey request expired. Please try again.",
    "auth.passkey.errors.registrationFailed": "The passkey could not be registered.",
    "auth.passkey.errors.alreadyRegistered": "This passkey is already registered.",
    "auth.passkey.errors.notFound": "Passkey not found.",
    "auth.passkey.errors.loginFailed": "Passkey sign-in failed.",
  },
  de: {
    "auth.passkey.errors.invalidChallenge":
      "Die Passkey-Anfrage ist abgelaufen. Bitte versuche es erneut.",
    "auth.passkey.errors.registrationFailed": "Der Passkey konnte nicht registriert werden.",
    "auth.passkey.errors.alreadyRegistered": "Dieser Passkey ist bereits registriert.",
    "auth.passkey.errors.notFound": "Passkey nicht gefunden.",
    "auth.passkey.errors.loginFailed": "Die Anmeldung mit Passkey ist fehlgeschlagen.",
  },
};
