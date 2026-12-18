import type { TranslationEntry, TranslationKeys } from "@cosmicdrift/kumiko-framework/engine";
import { translationValueOtherText } from "@cosmicdrift/kumiko-framework/ui-types";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";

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

/** The manifest surfaces one string per locale — a plural entry reads as its
 *  CLDR `other` form since the manifest has no `count` to select a category. */
export function entryAsLabels(entry: TranslationEntry): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(entry).map(([locale, value]) => [locale, translationValueOtherText(value)]),
  );
}

/** One process serves one app, but test runs hold many registries; a per-registry cache cost
 *  ~5.5 MB each. Only the last-used translations keep their index, so two registries queried
 *  alternately are rebuilt on every switch. */
function lastUsedIndex<Index>(
  build: (translations: TranslationKeys) => Index,
): (translations: TranslationKeys) => Index {
  let slot: { readonly translations: TranslationKeys; readonly index: Index } | undefined;
  return (translations) => {
    if (slot?.translations !== translations) slot = { translations, index: build(translations) };
    return slot.index;
  };
}

type SuffixMatch = { readonly key: string; readonly labels: Readonly<Record<string, string>> };

/** Every tail starting at a key boundary (`:` or `.`, with and without the
 *  separator) maps to the first key that ends with it. */
function buildSuffixIndex(translations: TranslationKeys): Map<string, SuffixMatch> {
  const index = new Map<string, SuffixMatch>();
  for (const [key, entry] of Object.entries(translations)) {
    const match: SuffixMatch = { key, labels: entryAsLabels(entry) };
    const addTail = (start: number): void => {
      const tail = key.slice(start);
      if (!index.has(tail)) index.set(tail, match);
    };
    addTail(0);
    for (let position = 0; position < key.length; position++) {
      if (key[position] === ":" || key[position] === ".") {
        addTail(position);
        addTail(position + 1);
      }
    }
  }
  return index;
}

/** Translation keys carry a feature prefix the manifest can't reconstruct
 *  (`showcase:entity:item:field:title`), so match on the suffix instead. The
 *  suffix must start at a `:` or `.` boundary of the key. */
export function labelsForSuffix(
  translations: TranslationKeys,
  suffix: string,
): Readonly<Record<string, string>> {
  return suffixMatch(translations, suffix)?.labels ?? {};
}

const suffixIndexOf = lastUsedIndex(buildSuffixIndex);

function suffixMatch(translations: TranslationKeys, suffix: string): SuffixMatch | undefined {
  return suffixIndexOf(translations).get(suffix);
}

const LOCALE_PACKAGE_PREFIX = "locale-";

/** Locale packages register their entries as `locale-<xx>:<key>`; map each `<key>` to
 *  the registered keys that carry it, in code-point order. */
function buildLocalePackageKeys(translations: TranslationKeys): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const key of Object.keys(translations).sort(compareByCodepoint)) {
    if (!key.startsWith(LOCALE_PACKAGE_PREFIX)) continue;
    const name = key.slice(key.indexOf(":") + 1);
    index.set(name, [...(index.get(name) ?? []), key]);
  }
  return index;
}

const localePackageKeys = lastUsedIndex(buildLocalePackageKeys);

/** The labels of `fullKey` per locale, completed by locale packages that translate it
 *  under `locale-<xx>:<fullKey>` or, for `<feature>:<key>`, under `locale-<xx>:<key>`.
 *  The owner's text wins, then the locale packages in code-point order. */
export function localizedLabels(
  translations: TranslationKeys,
  fullKey: string,
): Readonly<Record<string, string>> {
  const plainKey = fullKey.includes(":") ? fullKey.slice(fullKey.indexOf(":") + 1) : undefined;
  const packages = localePackageKeys(translations);
  const keys = [
    ...(translations[fullKey] === undefined ? [] : [fullKey]),
    ...[
      ...new Set([
        ...(packages.get(fullKey) ?? []),
        ...(plainKey ? (packages.get(plainKey) ?? []) : []),
      ]),
    ].sort(compareByCodepoint),
  ];
  const merged: Record<string, string> = {};
  for (const key of keys) {
    for (const [locale, label] of Object.entries(entryAsLabels(translations[key] ?? {}))) {
      if (merged[locale] === undefined) merged[locale] = label;
    }
  }
  return merged;
}

function endsAtKeyBoundary(key: string, suffix: string): boolean {
  if (!key.endsWith(suffix)) return false;
  if (key.length === suffix.length || suffix.startsWith(":") || suffix.startsWith(".")) return true;
  const before = key[key.length - suffix.length - 1];
  return before === ":" || before === ".";
}

/** `labelsForSuffix` with the locale-package completion of `localizedLabels`: the owner
 *  key behind the suffix is preferred over a locale package key that ends the same way. */
export function localizedLabelsForSuffix(
  translations: TranslationKeys,
  suffix: string,
): Readonly<Record<string, string>> {
  const match = suffixMatch(translations, suffix);
  if (match === undefined) return {};
  const owner = Object.keys(translations).find(
    (key) => !key.startsWith(LOCALE_PACKAGE_PREFIX) && endsAtKeyBoundary(key, suffix),
  );
  return localizedLabels(translations, owner ?? match.key);
}

/** Entity field label per locale; `field` may be a dotted path, only its last segment names the field.
 *  With `ownerFeature` that feature's own key wins over a same-named entity of another feature. */
export function entityFieldLabels(
  translations: TranslationKeys,
  entity: string,
  field: string,
  ownerFeature?: string,
): Readonly<Record<string, string>> {
  const tail = `entity:${entity}:field:${field.slice(field.lastIndexOf(".") + 1)}`;
  if (ownerFeature !== undefined) {
    const own = localizedLabels(translations, `${ownerFeature}:${tail}`);
    if (Object.keys(own).length > 0) return own;
  }
  return localizedLabelsForSuffix(translations, `:${tail}`);
}

function lastSegmentOf(qualifiedId: string): string {
  return qualifiedId.slice(qualifiedId.lastIndexOf(":") + 1);
}

/** Screen titles live under the qualified id or, for feature-local screens, under
 *  `screen:<shortId>.title`. */
export function screenTitleLabels(
  translations: TranslationKeys,
  screenId: string,
): Readonly<Record<string, string>> {
  return entryAsLabels(
    translations[`${screenId}.title`] ??
      translations[`screen:${lastSegmentOf(screenId)}.title`] ??
      {},
  );
}

/** `screenTitleLabels` completed by locale packages (see `localizedLabels`). */
export function localizedScreenTitleLabels(
  translations: TranslationKeys,
  screenId: string,
): Readonly<Record<string, string>> {
  const own = localizedLabels(translations, `${screenId}.title`);
  return Object.keys(own).length > 0
    ? own
    : localizedLabels(translations, `screen:${lastSegmentOf(screenId)}.title`);
}
