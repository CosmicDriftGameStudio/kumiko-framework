import { compareByCodepoint } from "./compare-by-codepoint.ts";

const FALLBACK_LOCALE = "en";

/** Requested locale, then English, then the first remaining locale in code-point
 *  order; `undefined` when the entry has no text at all (the key is then omitted). */
export function pickLabel(
  labels: Readonly<Record<string, string>>,
  locale: string,
): string | undefined {
  const nonEmpty = (value: string | undefined): string | undefined =>
    value !== undefined && value !== "" ? value : undefined;
  const firstLocale = Object.keys(labels)
    .sort(compareByCodepoint)
    .find((key) => nonEmpty(labels[key]));
  const baseLanguage = locale.split("-")[0]?.toLowerCase();
  return (
    nonEmpty(labels[locale]) ??
    (baseLanguage !== undefined ? nonEmpty(labels[baseLanguage]) : undefined) ??
    nonEmpty(labels[FALLBACK_LOCALE]) ??
    (firstLocale !== undefined ? labels[firstLocale] : undefined)
  );
}
