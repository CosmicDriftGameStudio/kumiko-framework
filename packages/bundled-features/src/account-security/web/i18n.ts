// Server-registered so the framework projects these keys into the client bundle.

type LocalizedString = { readonly de: string; readonly en: string };

export const ACCOUNT_SECURITY_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:account-security.title": { de: "Konto & Sicherheit", en: "Account & Security" },
  "account-security:nav.accountSecurity": { de: "Konto & Sicherheit", en: "Account & Security" },
  "account-security:panel.passkeyAdd.nativeHint": {
    de: "Zum Anlegen eines Passkeys diese Seite im Browser öffnen.",
    en: "To add a passkey, open this page in your browser.",
  },
  "account-security:panel.mfa.statusOff": { de: "Aus", en: "Off" },
  "account-security:panel.mfa.title": { de: "Zweiter Schritt", en: "Second step" },
  "account-security:panel.mfa.statusEmail": {
    de: "An · Code per E-Mail",
    en: "On · code by e-mail",
  },
  "account-security:panel.mfa.statusApp": {
    de: "An · Code aus der App",
    en: "On · code from your app",
  },
  "account-security:panel.password.title": { de: "Passwort", en: "Password" },
  "account-security:panel.recovery.title": { de: "Wiederherstellungscodes", en: "Recovery codes" },
  "account-security:panel.passkeys.title": { de: "Passkeys", en: "Passkeys" },
  "account-security:panel.passkeys.statusNone": { de: "Keiner", en: "None" },
  "account-security:panel.passkeys.statusOn": { de: "An", en: "On" },
  "account-security:panel.password.hint": {
    de: "Damit meldest du dich an.",
    en: "You sign in with it.",
  },
  "account-security:panel.mfa.hintOff": {
    de: "Bisher reicht dein Passwort. Mit dem zweiten Schritt braucht es dazu einen Code.",
    en: "Your password is enough so far. With the second step, signing in also asks for a code.",
  },
  "account-security:panel.mfa.hintOn": {
    de: "Beim Anmelden braucht es zum Passwort noch einen Code.",
    en: "Signing in asks for a code besides your password.",
  },
  "account-security:panel.passkeys.hint": {
    de: "Anmelden mit Fingerabdruck, Gesicht oder PIN, ohne Passwort.",
    en: "Sign in with fingerprint, face or PIN, without a password.",
  },
  "account-security:panel.recovery.hint": {
    de: "Für den Fall, dass du an keinen Code kommst.",
    en: "For when you cannot get a code.",
  },
  "account-security:panel.mfa.wayApp": { de: "Code aus einer App", en: "Code from an app" },
  "account-security:panel.mfa.wayEmail": { de: "Code per E-Mail", en: "Code by email" },
  "account-security:action.change": { de: "Ändern", en: "Change" },
  "account-security:action.enable": { de: "Einschalten", en: "Turn on" },
  "account-security:action.disable": { de: "Ausschalten", en: "Turn off" },
  "account-security:action.newCodes": { de: "Neue Codes erzeugen", en: "Create new codes" },
  "account-security:action.add": { de: "Hinzufügen", en: "Add" },
  "account-security:action.manage": { de: "Verwalten", en: "Manage" },
};
