// @runtime client
// Module-level: the provider runs each loader once, keyed by its identity.
const LAZY_TRANSLATIONS = {
  it: () => import("./strings").then((m) => ({ it: m.localeItBundle })),
};

export function localeItOnDemandClient(): {
  readonly name: "locale-it";
  readonly lazyTranslations: typeof LAZY_TRANSLATIONS;
} {
  return { name: "locale-it", lazyTranslations: LAZY_TRANSLATIONS };
}
