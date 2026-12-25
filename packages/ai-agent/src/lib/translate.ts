// @runtime client
import type { useTranslation } from "@cosmicdrift/kumiko-renderer";

// Type-only import: lib modules can type a `t` param without pulling the hook in at runtime.
export type Translate = ReturnType<typeof useTranslation>;

// t() returns the key itself when a translation is missing — this makes that
// case explicit instead of leaking raw i18n keys into the UI.
export function translateOrFallback(
  t: Translate,
  key: string,
  fallback: string,
  params?: Readonly<Record<string, unknown>>,
): string {
  const translated = t(key, params);
  return translated === key ? fallback : translated;
}
