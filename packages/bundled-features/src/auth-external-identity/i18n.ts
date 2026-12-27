export const AUTH_EXTERNAL_IDENTITY_TRANSLATION_KEYS: Readonly<
  Record<string, { readonly en: string; readonly de: string }>
> = {
  "auth.externalIdentity.errors.invalidToken": {
    en: "Sign-in did not work. Please try again.",
    de: "Die Anmeldung hat nicht geklappt. Bitte versuche es noch einmal.",
  },
  "auth.externalIdentity.errors.identityTaken": {
    en: "This Apple or Google account already belongs to another account.",
    de: "Dieses Apple- oder Google-Konto gehört bereits zu einem anderen Konto.",
  },
  "auth.externalIdentity.errors.lastSignInMethod": {
    en: "This is your only way to sign in, so it cannot be removed.",
    de: "Das ist dein einziger Weg zur Anmeldung und kann deshalb nicht entfernt werden.",
  },
  "auth.externalIdentity.errors.notFound": {
    en: "This sign-in connection no longer exists.",
    de: "Diese Verknüpfung gibt es nicht mehr.",
  },
  "auth.externalIdentity.errors.emailNotVerified": {
    en: "Confirm your e-mail address before you add Apple or Google.",
    de: "Bestätige zuerst deine E-Mail-Adresse, bevor du Apple oder Google hinzufügst.",
  },
  "auth.externalIdentity.errors.unknownIdentity": {
    en: "There is no account for this Apple or Google account yet.",
    de: "Zu diesem Apple- oder Google-Konto gibt es noch kein Konto.",
  },
  "auth.externalIdentity.errors.originalSignInRequired": {
    en: "To remove this connection, sign in again the way you signed in before it was added.",
    de: "Um diese Verknüpfung zu entfernen, melde dich neu so an, wie du dich vor dem Hinzufügen angemeldet hast.",
  },
};
