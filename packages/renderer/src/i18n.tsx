// Locale handling for React consumers of the Kumiko renderer. A thin layer
// around the platform-agnostic `LocaleResolver` contract from
// @cosmicdrift/kumiko-renderer/headless: provider, hooks, a default no-op resolver,
// and a fallback-bundle merge for feature-supplied translations.
//
// Architecture:
//   1. The app supplies exactly one `LocaleResolver` via `<LocaleProvider>`
//      (or none at all → the default resolver returns keys as-is).
//   2. Feature plugins may bring fallback bundles: when the app resolver
//      can't resolve a key, `useTranslation` tries the plugin bundles.
//      This keeps feature UI independent of the app's own i18next instance
//      and works out of the box, while staying fully overridable.
//   3. Re-render on locale change via `useSyncExternalStore` on the
//      resolver's `subscribe()` — app code can switch language mid-session
//      without a reload.

import {
  type Formality,
  formalLocaleTag,
  resolveTranslationValue,
  type TranslationValue,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
} from "react";
import { rendererError } from "./dev-console.ts";
import type { LocaleResolver } from "./headless/index.ts";

/** Map of i18n key → TranslationValue. Strings may contain `{name}`
 *  placeholders (same semantics as i18next t); plural entries resolve via
 *  `resolveTranslationValue`. */
export type TranslationBundle = Readonly<Record<string, TranslationValue>>;

/** Map from locale code (BCP-47, e.g. `"de"`, `"en-US"`) → bundle. */
export type TranslationsByLocale = Readonly<Record<string, TranslationBundle>>;

/** Texts loaded on demand, keyed by language without region (`"de"`); a loader returns every
 *  bundle of that language. Keep loader identity stable: each loader runs once. */
export type LazyTranslations = Readonly<Record<string, () => Promise<TranslationsByLocale>>>;

export type LazyBundle = {
  readonly translations: LazyTranslations;
  /** How many `fallbackBundles` take priority over these texts. Default: none. */
  readonly after?: number;
};

/** Key-first shape for `r.translations({ keys })` — each key maps locale → TranslationValue. */
export type TranslationsByKey = Readonly<
  Record<string, Readonly<Record<string, TranslationValue>>>
>;

/** Pivot key-first server translations to locale-first client bundles; for a key in several
 *  sources the last one wins. Pass all sources at once: merging them one by one copies the whole
 *  dictionary per source, which held up every page load of a large app. */
export function translationsByLocaleFromKeys(
  ...sources: readonly TranslationsByKey[]
): TranslationsByLocale {
  const out: Record<string, Record<string, TranslationValue>> = {};
  for (const source of sources) {
    for (const [key, byLocale] of Object.entries(source)) {
      for (const [locale, value] of Object.entries(byLocale)) {
        out[locale] ??= {};
        out[locale][key] = value;
      }
    }
  }
  return out;
}

/** Inverse of `translationsByLocaleFromKeys`: pivot locale-first bundles to the key-first
 *  shape `r.translations({ keys })` expects, so one source feeds server and client. */
export function translationsByKeyFromLocales(source: TranslationsByLocale): TranslationsByKey {
  const out: Record<string, Record<string, TranslationValue>> = {};
  for (const [locale, bundle] of Object.entries(source)) {
    for (const [key, value] of Object.entries(bundle)) {
      out[key] ??= {};
      out[key][locale] = value;
    }
  }
  return out;
}

/** Merges two TranslationsByLocale maps — the override wins per key,
 *  and the locales are combined. Standard building block for client
 *  plugins that layer app overrides over their default bundles. */
export function mergeTranslations(
  base: TranslationsByLocale,
  override: TranslationsByLocale,
): TranslationsByLocale {
  const locales = new Set([...Object.keys(base), ...Object.keys(override)]);
  const merged: Record<string, Record<string, TranslationValue>> = {};
  for (const locale of locales) {
    merged[locale] = { ...(base[locale] ?? {}), ...(override[locale] ?? {}) };
  }
  return merged;
}

type LocaleContextValue = {
  readonly resolver: LocaleResolver;
  readonly fallbackBundles: readonly TranslationsByLocale[];
  readonly fallbackLocale: string;
};

const LocaleContext = createContext<LocaleContextValue | undefined>(undefined);
const FormalityContext = createContext<Formality>("informal");

// Stable reference instead of `fallbackBundles = []` as a default parameter:
// a literal default is allocated on EVERY call and would invalidate the
// useMemo reference check in the provider below whenever the caller omits
// fallbackBundles.
const EMPTY_FALLBACK_BUNDLES: readonly TranslationsByLocale[] = [];

type TranslationsLoader = LazyTranslations[string];

const loadedBundles = new WeakMap<TranslationsLoader, TranslationsByLocale>();
const loadingBundles = new WeakMap<TranslationsLoader, Promise<void>>();
const NO_LOADERS: readonly TranslationsLoader[] = [];

function loadOnce(loader: TranslationsLoader): Promise<void> {
  const loading =
    loadingBundles.get(loader) ??
    loader().then(
      (bundles) => {
        loadedBundles.set(loader, bundles);
      },
      (error: unknown) => {
        rendererError("[kumiko] Loading translations failed", error);
        // Not kept as loaded: the next switch to this language tries again.
        loadingBundles.delete(loader);
      },
    );
  loadingBundles.set(loader, loading);
  return loading;
}

function pendingLoaders(
  lazyBundles: readonly LazyBundle[] | undefined,
  languages: readonly string[],
): readonly TranslationsLoader[] {
  if (lazyBundles === undefined) return NO_LOADERS;
  return languages
    .flatMap((wanted) => lazyBundles.flatMap((lazy) => lazy.translations[wanted] ?? []))
    .filter((loader) => !loadedBundles.has(loader));
}

function languageOf(locale: string): string {
  return locale.split("-")[0] ?? locale;
}

function insertLoadedBundles(
  fallbackBundles: readonly TranslationsByLocale[],
  lazyBundles: readonly LazyBundle[],
): readonly TranslationsByLocale[] {
  const loadedAt = (position: number): TranslationsByLocale[] =>
    lazyBundles
      .filter((lazy) => Math.min(lazy.after ?? 0, fallbackBundles.length) === position)
      .flatMap((lazy) => Object.values(lazy.translations))
      .flatMap((loader) => {
        const loaded = loadedBundles.get(loader);
        return loaded === undefined ? [] : [loaded];
      });
  return [
    ...fallbackBundles.flatMap((bundle, position) => [...loadedAt(position), bundle]),
    ...loadedAt(fallbackBundles.length),
  ];
}

export type LocaleProviderProps = {
  readonly resolver: LocaleResolver;
  /** Default bundles supplied by feature plugins. Lookup order per key:
   *  (1) app resolver, (2) these bundles in array order, (3) key as-is.
   *  Apps can thus override individual keys without swapping out whole
   *  feature bundles. */
  readonly fallbackBundles?: readonly TranslationsByLocale[];
  /** Bundles fetched only for the active and the fallback language. Children first render once
   *  those are there; a later language switch keeps them mounted while the texts arrive. */
  readonly lazyBundles?: readonly LazyBundle[] | undefined;
  /** Falls back to fallbackLocale when neither the current-locale nor the
   *  key lookup hits in a plugin bundle. Default: `"en"`. */
  readonly fallbackLocale?: string;
  readonly children: ReactNode;
};

export function LocaleProvider({
  resolver,
  fallbackBundles = EMPTY_FALLBACK_BUNDLES,
  lazyBundles,
  fallbackLocale = "en",
  children,
}: LocaleProviderProps): ReactNode {
  // Constant without lazyBundles, so a language switch does not re-render the provider then.
  const getLanguage = () => (lazyBundles === undefined ? "" : languageOf(resolver.locale()));
  const language = useSyncExternalStore(resolver.subscribe, getLanguage, getLanguage);
  const fallbackLanguage = languageOf(fallbackLocale);
  // Latched: once shown, the tree must never unmount again, or a language switch would drop form input.
  const hasShownChildren = useRef(false);
  const [, rerender] = useReducer((renders: number) => renders + 1, 0);
  useEffect(() => {
    const wanted = pendingLoaders(lazyBundles, [language, fallbackLanguage]);
    if (wanted.length === 0) return;
    let mounted = true;
    void Promise.all(wanted.map(loadOnce)).then(() => {
      // Also after a failed load: the fallback language beats an empty page.
      hasShownChildren.current = true;
      if (mounted) rerender();
    });
    return () => {
      mounted = false;
    };
  }, [lazyBundles, language, fallbackLanguage]);

  const loadedCount = (lazyBundles ?? [])
    .flatMap((lazy) => Object.values(lazy.translations))
    .filter((loader) => loadedBundles.has(loader)).length;
  const bundles = useMemo(
    () =>
      lazyBundles === undefined || loadedCount === 0
        ? fallbackBundles
        : insertLoadedBundles(fallbackBundles, lazyBundles),
    [fallbackBundles, lazyBundles, loadedCount],
  );

  // Without memoization every re-render of the provider (e.g. because an
  // ancestor component re-renders) builds a new context-value object —
  // every consumer of useTranslation()/useLocale() then sees a new `ctx`
  // reference and, even with useCallback memoization, a new `t`.
  // Consequence: `t` in a useEffect dependency array triggers an infinite
  // loop (see admin-shell Overview screens, prod incident).
  const value = useMemo(
    () => ({ resolver, fallbackBundles: bundles, fallbackLocale }),
    [resolver, bundles, fallbackLocale],
  );
  if (pendingLoaders(lazyBundles, [language, fallbackLanguage]).length === 0) {
    hasShownChildren.current = true;
  }
  if (!hasShownChildren.current) return null;
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

/** Provides the current LocaleResolver and automatically subscribes to
 *  locale changes — the calling component re-renders when the language
 *  changes. Throws when there is no provider in the tree. */
export function useLocale(): LocaleResolver {
  const ctx = useContext(LocaleContext);
  if (ctx === undefined) {
    throw new Error("useLocale must be used inside <LocaleProvider>");
  }
  // Subscribe + current locale snapshot. We do not need the return value
  // itself — only the re-render trigger matters.
  const getLocaleSnapshot = () => ctx.resolver.locale();
  useSyncExternalStore(ctx.resolver.subscribe, getLocaleSnapshot, getLocaleSnapshot);
  return ctx.resolver;
}

/** `t("key", params)` resolves in this order:
 *    1. App resolver (e.g. i18next)
 *    2. Plugin fallback bundles for the current locale (under a "formal"
 *       FormalityProvider, `<locale>-x-formal` across all bundles first)
 *    3. Plugin fallback bundles for fallbackLocale
 *    4. The key as-is (literal text or a bare `{name}` template)
 *  `{name}` interpolation applies to every source, fallback strings included. */
export function useTranslation(): (
  key: string,
  params?: Readonly<Record<string, unknown>>,
) => string {
  const ctx = useContext(LocaleContext);
  if (ctx === undefined) {
    throw new Error("useTranslation must be used inside <LocaleProvider>");
  }
  // Re-render on language changes. `ctx.resolver.subscribe` is already
  // a stable reference from the resolver, so no separate subscription
  // callback memoization is needed here.
  const getLocaleSnapshot = () => ctx.resolver.locale();
  const locale = useSyncExternalStore(ctx.resolver.subscribe, getLocaleSnapshot, getLocaleSnapshot);

  // `t` MUST remain referentially stable while the resolver/bundles/locale
  // do not change — consumers regularly use `t` in useEffect dependencies
  // (e.g. to reload queries when the language changes). Creating a new `t`
  // on every render would otherwise cause a render/effect infinite loop
  // (see the admin-shell Overview screens, production incident).
  const formality = useContext(FormalityContext);
  return useCallback(
    (key: string, params?: Readonly<Record<string, unknown>>): string =>
      translateWithFallbacks(ctx, locale, formality, key, params),
    [ctx, locale, formality],
  );
}

/** Wording for the subtree: `formal` makes `t` prefer the `<locale>-x-formal`
 *  bundle entries (e.g. "Sie" on public pages) over plain `<locale>`. */
export function FormalityProvider({
  formality,
  children,
}: {
  readonly formality: Formality;
  readonly children: ReactNode;
}): ReactNode {
  return <FormalityContext.Provider value={formality}>{children}</FormalityContext.Provider>;
}

export function useFormality(): Formality {
  return useContext(FormalityContext);
}

// Lookup order: (1) app resolver — it returns the key itself when it has no
// entry, which is the invitation to try the plugin bundles; (2) the bundles in
// array order per locale tier (the fallback locale is the last tier, so an en-only
// feature bundle never beats a later de bundle); (3) the key as-is. Under "formal" the formal
// tier is searched across ALL bundles before any plain tier, so a plain "de"
// app override never puts "du" on a formal page when locale-de has a formal
// variant; an app rewording such a key must also ship its "de-x-formal" text.
function translateWithFallbacks(
  ctx: LocaleContextValue,
  locale: string,
  formality: Formality,
  key: string,
  params?: Readonly<Record<string, unknown>>,
): string {
  const resolved = ctx.resolver.translate(key, params);
  if (resolved !== key) return resolved;
  for (const localesToTry of bundleLocaleTiers(locale, ctx.fallbackLocale, formality)) {
    for (const bundle of ctx.fallbackBundles) {
      for (const localeToTry of localesToTry) {
        const value = bundle[localeToTry]?.[key];
        if (value !== undefined) return resolveTranslationValue(value, localeToTry, params);
      }
    }
  }
  return resolveTranslationValue(key, locale, params);
}

function bundleLocaleTiers(
  locale: string,
  fallbackLocale: string,
  formality: Formality,
): readonly (readonly string[])[] {
  const languageRoot = locale.split("-")[0] ?? locale;
  // The fallback locale is its own tier: an en-only feature bundle must not beat a later bundle
  // in the user's language, while inside the user's language the earlier bundle (app override) wins.
  const userTier = [locale, languageRoot];
  const fallbackTier = [fallbackLocale];
  if (formality === "informal") return [userTier, fallbackTier];
  return [[formalLocaleTag(locale), formalLocaleTag(languageRoot)], userTier, fallbackTier];
}

/** Non-throwing LocaleContext read — undefined outside LocaleProvider.
 *  Used by DataTable FormatCell so plain tables without a provider do not crash. */
export function useOptionalLocale(): string | undefined {
  const ctx = useContext(LocaleContext);
  const getLocaleSnapshot = () => (ctx ? ctx.resolver.locale() : "en");
  useSyncExternalStore(
    (onStoreChange) => (ctx ? ctx.resolver.subscribe(onStoreChange) : () => {}),
    getLocaleSnapshot,
    getLocaleSnapshot,
  );
  return ctx === undefined ? undefined : ctx.resolver.locale();
}

/** Non-throwing time-zone read — "UTC" outside LocaleProvider, matching
 *  createStaticLocaleResolver's own default. */
export function useOptionalTimeZone(): string {
  const ctx = useContext(LocaleContext);
  return useSyncExternalStore(
    (onStoreChange) => (ctx ? ctx.resolver.subscribe(onStoreChange) : () => {}),
    () => (ctx ? ctx.resolver.timeZone() : "UTC"),
    () => (ctx ? ctx.resolver.timeZone() : "UTC"),
  );
}

/** Non-throwing translate — undefined outside LocaleProvider. */
export function useOptionalTranslation():
  | ((key: string, params?: Readonly<Record<string, unknown>>) => string)
  | undefined {
  const ctx = useContext(LocaleContext);
  const getLocaleSnapshot = () => (ctx ? ctx.resolver.locale() : "en");
  const locale = useSyncExternalStore(
    (onStoreChange) => (ctx ? ctx.resolver.subscribe(onStoreChange) : () => {}),
    getLocaleSnapshot,
    getLocaleSnapshot,
  );
  const formality = useContext(FormalityContext);
  const t = useCallback(
    (key: string, params?: Readonly<Record<string, unknown>>): string =>
      ctx === undefined ? key : translateWithFallbacks(ctx, locale, formality, key, params),
    [ctx, locale, formality],
  );
  return ctx === undefined ? undefined : t;
}

const keyAsText = (key: string): string => key;

/** For primitives that also render without a LocaleProvider: there the key is the text. */
export function useTranslationOrKey(): (
  key: string,
  params?: Readonly<Record<string, unknown>>,
) => string {
  return useOptionalTranslation() ?? keyAsText;
}

/** Default resolver for apps without their own i18n layer. Returns every key
 *  unchanged — the plugin fallback bundles then provide the actual
 *  translation. Also useful as a basis for tests. */
export function createStaticLocaleResolver(
  options: { readonly locale?: string; readonly timeZone?: string } = {},
): LocaleResolver {
  const locale = options.locale ?? "en";
  const timeZone = options.timeZone ?? "UTC";
  return {
    translate: (key: string) => key,
    locale: () => locale,
    timeZone: () => timeZone,
    // No-op subscribe: our locale is static, so no change event ever occurs.
    // Unsubscribe is also a no-op.
    subscribe: () => () => {},
  };
}
