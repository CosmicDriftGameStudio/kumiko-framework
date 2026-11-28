import type { TranslationEntry } from "../engine/types/config.ts";
import type { Registry } from "../engine/types/feature.ts";
import { resolveTranslationValue } from "../ui-types/plural.ts";

// Verbatim (unprefixed) keys as the client sees them — NOT getAllTranslations()
// (server-merged, "feature:"-prefixed, see build-app-schema.ts:77-81).
// Merged per locale: a locale feature (localeDe) declares the same key with only its
// own language, and mounted first it must not drop the owning feature's en text.
export function collectDeclaredTranslations(
  registry: Registry,
): ReadonlyMap<string, TranslationEntry> {
  const declared = new Map<string, TranslationEntry>();
  for (const f of registry.features.values()) {
    for (const [key, values] of Object.entries(f.translations ?? {})) {
      declared.set(key, { ...values, ...declared.get(key) });
    }
  }
  return declared;
}

export type DeclaredI18n = {
  t(key: string, locale: string, params?: Readonly<Record<string, unknown>>): string;
};

export function createDeclaredI18n(registry: Registry): DeclaredI18n {
  const declared = collectDeclaredTranslations(registry);
  return {
    t(key, locale, params) {
      const entry = declared.get(key);
      if (!entry) return key;
      const baseLanguage = locale.split("-")[0] ?? locale;
      for (const candidate of [locale, baseLanguage, "en"]) {
        const value = entry[candidate];
        if (value !== undefined) return resolveTranslationValue(value, candidate, params);
      }
      return key;
    },
  };
}
