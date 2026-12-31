// @runtime client
// Module-level: the provider runs each loader once, keyed by its identity.
const LAZY_TRANSLATIONS = {
  fr: () => import("./strings").then((m) => ({ fr: m.localeFrBundle })),
};

export function localeFrOnDemandClient(): {
  readonly name: "locale-fr";
  readonly lazyTranslations: typeof LAZY_TRANSLATIONS;
} {
  return { name: "locale-fr", lazyTranslations: LAZY_TRANSLATIONS };
}
