// @runtime client
// Module-level: the provider runs each loader once, keyed by its identity.
const LAZY_TRANSLATIONS = {
  es: () => import("./strings").then((m) => ({ es: m.localeEsBundle })),
};

export function localeEsOnDemandClient(): {
  readonly name: "locale-es";
  readonly lazyTranslations: typeof LAZY_TRANSLATIONS;
} {
  return { name: "locale-es", lazyTranslations: LAZY_TRANSLATIONS };
}
