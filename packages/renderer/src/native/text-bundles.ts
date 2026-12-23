import type { FeatureSchema } from "../app/feature-schema.ts";
import { type TranslationsByLocale, translationsByLocaleFromKeys } from "../i18n.tsx";
import { kumikoDefaultTranslations } from "../i18n-defaults.ts";

/** Lookup order: the app's own texts, then the server's, then the framework defaults. */
export function nativeTextBundles(
  features: readonly FeatureSchema[],
  appTranslations: readonly TranslationsByLocale[],
): readonly TranslationsByLocale[] {
  const schemaTranslations = translationsByLocaleFromKeys(
    ...features.flatMap((feature) =>
      feature.translations !== undefined ? [feature.translations] : [],
    ),
  );
  return [...appTranslations, schemaTranslations, kumikoDefaultTranslations];
}
