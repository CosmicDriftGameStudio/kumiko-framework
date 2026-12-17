// Notification categories several features declare. Each feature registers the texts itself, so it
// also boots without the others; one source keeps the wording the same in every composition.
const CATEGORY_TEXTS = {
  "sign-in": {
    label: { en: "Sign-in codes and links", de: "Anmeldecodes und Links" },
    hint: {
      en: "To sign in, to confirm something or to set a new password.",
      de: "Zum Anmelden, zum Bestätigen und für ein neues Passwort.",
    },
  },
  "account-access": {
    label: { en: "Changes to your access", de: "Änderungen an deinem Zugang" },
    hint: {
      en: "A notice when something about your sign-in changes, for example your password or a passkey.",
      de: "Ein Hinweis, wenn sich an deiner Anmeldung etwas ändert, zum Beispiel das Passwort oder ein Passkey.",
    },
  },
  contract: {
    label: { en: "Contract and account messages", de: "Vertrag und Konto" },
    hint: {
      en: "Messages about your contract, your data export and the deletion of your account.",
      de: "Nachrichten zu deinem Vertrag, deinem Datenexport und zur Löschung deines Kontos.",
    },
  },
  "incoming-requests": {
    label: { en: "New requests", de: "Neue Anfragen" },
    hint: {
      en: "A notice when someone joins the waitlist or sends a request.",
      de: "Ein Hinweis, wenn sich jemand auf die Warteliste einträgt oder eine Anfrage schickt.",
    },
  },
} as const;

type SharedCategory = keyof typeof CATEGORY_TEXTS;
type English = { readonly en: string };
type EnglishAndGerman = { readonly en: string; readonly de: string };

/** For features whose own texts are English only; other languages come from the locale packages. */
export function notificationCategoryTextsEn(
  categories: readonly SharedCategory[],
): Record<string, English> {
  return Object.fromEntries(
    Object.entries(notificationCategoryTexts(categories)).map(([key, text]) => [
      key,
      { en: text.en },
    ]),
  );
}

/** For features that keep English and German side by side. */
export function notificationCategoryTexts(
  categories: readonly SharedCategory[],
): Record<string, EnglishAndGerman> {
  return Object.fromEntries(
    categories.flatMap((category) => [
      [`delivery.category.${category}.label`, CATEGORY_TEXTS[category].label],
      [`delivery.category.${category}.hint`, CATEGORY_TEXTS[category].hint],
    ]),
  );
}
