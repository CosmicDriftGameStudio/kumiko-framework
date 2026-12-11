import type { FeatureSchema } from "../app/feature-schema.ts";
import {
  mergeTranslations,
  type TranslationsByLocale,
  translationsByLocaleFromKeys,
} from "../i18n.tsx";
import { kumikoDefaultTranslations } from "../i18n-defaults.ts";

function schemaTranslationsOf(features: readonly FeatureSchema[]): TranslationsByLocale {
  return features.reduce<TranslationsByLocale>(
    (merged, feature) =>
      feature.translations === undefined
        ? merged
        : mergeTranslations(merged, translationsByLocaleFromKeys(feature.translations)),
    {},
  );
}

/** Lookup order: the app's own texts, then the server's, then the framework defaults. */
export function nativeTextBundles(
  features: readonly FeatureSchema[],
  appTranslations: readonly TranslationsByLocale[],
): readonly TranslationsByLocale[] {
  return [...appTranslations, schemaTranslationsOf(features), kumikoDefaultTranslations];
}
