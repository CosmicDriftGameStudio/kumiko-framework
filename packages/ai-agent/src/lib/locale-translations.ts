// @runtime client

type LocalizedTable = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** Turns a `key -> locale -> text` table into the `locale -> key -> text` shape a client plugin registers. */
export function toLocaleTranslations(
  table: LocalizedTable,
): Record<string, Record<string, string>> {
  const byLocale: Record<string, Record<string, string>> = {};
  for (const [key, localized] of Object.entries(table)) {
    for (const [locale, text] of Object.entries(localized)) {
      byLocale[locale] ??= {};
      byLocale[locale][key] = text;
    }
  }
  return byLocale;
}
