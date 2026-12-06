import { resolveSafeLocale } from "../headless/format/safe-locale.ts";
import type { TranslationsByLocale } from "../i18n.tsx";

export const NATIVE_FALLBACK_LOCALE = "en";

const FORMAL_VARIANT_MARKER = "-x-";

export function deviceLocaleTag(): string {
  return Intl.DateTimeFormat().resolvedOptions().locale;
}

export function localesOfBundles(bundles: readonly TranslationsByLocale[]): readonly string[] {
  const locales = new Set<string>();
  for (const bundle of bundles) {
    for (const locale of Object.keys(bundle)) {
      if (!locale.includes(FORMAL_VARIANT_MARKER)) locales.add(locale);
    }
  }
  return [...locales];
}

/** `de-DE` finds `de-DE`, then `de`; undefined when the device language has no translations. */
export function pickSupportedLocale(
  deviceTag: string,
  supported: readonly string[],
): string | undefined {
  const root = deviceTag.split("-")[0] ?? deviceTag;
  for (const candidate of [deviceTag, root]) {
    const match = supported.find((locale) => locale.toLowerCase() === candidate.toLowerCase());
    if (match !== undefined) return match;
  }
  return undefined;
}

/** An explicit locale wins as given; otherwise the device language, reduced to a supported one. */
export function resolveNativeLocale(options: {
  readonly explicit: string | undefined;
  readonly deviceTag: string;
  readonly bundles: readonly TranslationsByLocale[];
}): string {
  if (options.explicit !== undefined) return options.explicit;
  return (
    pickSupportedLocale(options.deviceTag, localesOfBundles(options.bundles)) ??
    NATIVE_FALLBACK_LOCALE
  );
}

/** The locale a field formats and parses in: the one given, else the device's; always valid for Intl. */
export function fieldLocaleOf(explicit: string | undefined): string {
  return resolveSafeLocale(explicit ?? deviceLocaleTag());
}
