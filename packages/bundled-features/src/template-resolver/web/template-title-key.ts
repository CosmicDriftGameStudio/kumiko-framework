// A seeded system mail stores no title, so the notification label of the feature that owns it names it.
const NOTIFICATION_SLUG = /^([^:]+):notify:([^:]+)$/;

type TitledTemplate = {
  readonly title: string;
  readonly slug: string;
  readonly kind: string;
};

/**
 * The i18n key a template's shown title is looked up under, with the text to show when it has no
 * translation; null when the slug itself is the title.
 */
export function templateTitleSource(
  row: TitledTemplate,
): { readonly key: string; readonly fallback: string } | null {
  if (row.title !== row.slug) return { key: row.title, fallback: row.title };
  const match = row.kind === "mail" ? NOTIFICATION_SLUG.exec(row.slug) : null;
  if (match === null) return null;
  const notification = match[2] ?? "";
  return { key: `${match[1] ?? ""}:notify.${notification}.label`, fallback: notification };
}

/** The text shown when `templateTitleKey` has no translation: the notification name, else the key or slug. */
export function templateTitleFallback(row: TitledTemplate): string {
  return templateTitleSource(row)?.fallback ?? row.slug;
}

/** A list cell translates this one value: the title's key, else the slug. */
export function templateTitleKey(row: TitledTemplate): string {
  return templateTitleSource(row)?.key ?? row.slug;
}
