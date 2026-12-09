// Server-registered so the framework projects these keys into the client bundle.

type LocalizedString = { readonly de: string; readonly en: string };

export const ACCOUNT_SECURITY_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:account-security.title": { de: "Konto & Sicherheit", en: "Account & Security" },
  "account-security:nav.accountSecurity": { de: "Konto & Sicherheit", en: "Account & Security" },
  "account-security:panel.passkeyAdd.nativeHint": {
    de: "Passkeys richtest du im Web ein.",
    en: "You set up passkeys on the web.",
  },
  "account-security:panel.mfa.title": {
    de: "Bestätigung in zwei Schritten",
    en: "Two-step verification",
  },
  "account-security:panel.mfa.statusEmail": {
    de: "Aktiv · Code per E-Mail",
    en: "On · code by e-mail",
  },
  "account-security:panel.mfa.statusApp": {
    de: "Aktiv · Authenticator-App",
    en: "On · authenticator app",
  },
};
