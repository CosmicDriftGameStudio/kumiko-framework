import { describe, expect, test } from "bun:test";
import { act, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LocaleResolver } from "../headless/index.ts";
import {
  createStaticLocaleResolver,
  FormalityProvider,
  LocaleProvider,
  type TranslationsByLocale,
  translationsByKeyFromLocales,
  translationsByLocaleFromKeys,
  useLocale,
  useOptionalTranslation,
  useTranslation,
} from "../i18n.tsx";

// Stateful resolver fixture: we drive locale changes with setState
// and the test asserts re-render via subscribe.
function makeStatefulResolver(initial: string): LocaleResolver {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    translate: (key: string) => key,
    locale: () => current,
    timeZone: () => "UTC",
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    setLocale: (next: string) => {
      current = next;
      for (const l of listeners) l();
    },
  };
}
const wrap =
  (resolver: LocaleResolver, fallbackBundles?: TranslationsByLocale[]) =>
  ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider resolver={resolver} {...(fallbackBundles !== undefined && { fallbackBundles })}>
      {children}
    </LocaleProvider>
  );
describe("useTranslation — lookup order", () => {
  test("App-Resolver wins when it returns a non-key value", () => {
    const resolver: LocaleResolver = {
      ...createStaticLocaleResolver({ locale: "de" }),
      translate: (key: string) => (key === "hello" ? "Resolved by app" : key),
    };
    const { result } = renderHook(() => useTranslation(), { wrapper: wrap(resolver) });
    expect(result.current("hello")).toBe("Resolved by app");
  });
  test("falls back to plugin-bundle for current locale", () => {
    const resolver = createStaticLocaleResolver({ locale: "de" });
    const bundles: TranslationsByLocale[] = [{ de: { greet: "Hallo" }, en: { greet: "Hello" } }];
    const { result } = renderHook(() => useTranslation(), {
      wrapper: wrap(resolver, bundles),
    });
    expect(result.current("greet")).toBe("Hallo");
  });
  test("strips region for bundle lookup (de-AT → de)", () => {
    const resolver = createStaticLocaleResolver({ locale: "de-AT" });
    const bundles: TranslationsByLocale[] = [{ de: { greet: "Hallo" } }];
    const { result } = renderHook(() => useTranslation(), {
      wrapper: wrap(resolver, bundles),
    });
    expect(result.current("greet")).toBe("Hallo");
  });
  test("falls back to fallbackLocale (en) when current locale missing", () => {
    const resolver = createStaticLocaleResolver({ locale: "fr" });
    const bundles: TranslationsByLocale[] = [{ de: { greet: "Hallo" }, en: { greet: "Hello" } }];
    const { result } = renderHook(() => useTranslation(), {
      wrapper: wrap(resolver, bundles),
    });
    expect(result.current("greet")).toBe("Hello");
  });
  test("preferred locale wins across bundles: an en-only bundle registered first does not beat a later de bundle", () => {
    const bundles: TranslationsByLocale[] = [
      { en: { greet: "Hello" } },
      { de: { greet: "Hallo" }, en: { greet: "Hello (de bundle)" } },
    ];
    const { result } = renderHook(() => useTranslation(), {
      wrapper: wrap(createStaticLocaleResolver({ locale: "de" }), bundles),
    });
    expect(result.current("greet")).toBe("Hallo");
  });
  test("within one locale the earlier bundle (app override) still wins", () => {
    const bundles: TranslationsByLocale[] = [
      { de: { greet: "Servus" } },
      { de: { greet: "Hallo" }, en: { greet: "Hello" } },
    ];
    const { result } = renderHook(() => useTranslation(), {
      wrapper: wrap(createStaticLocaleResolver({ locale: "de" }), bundles),
    });
    expect(result.current("greet")).toBe("Servus");
  });
  test("an app override in the language root beats a feature bundle in the regional locale", () => {
    const bundles: TranslationsByLocale[] = [
      { de: { greet: "Servus" } },
      { "de-AT": { greet: "Griaß di" }, de: { greet: "Hallo" } },
    ];
    const { result } = renderHook(() => useTranslation(), {
      wrapper: wrap(createStaticLocaleResolver({ locale: "de-AT" }), bundles),
    });
    expect(result.current("greet")).toBe("Servus");
  });
  test("returns key as-is when nothing resolves", () => {
    const resolver = createStaticLocaleResolver({ locale: "de" });
    const { result } = renderHook(() => useTranslation(), { wrapper: wrap(resolver) });
    expect(result.current("missing.key")).toBe("missing.key");
  });
  test("fills a bare {name} template that is no key", () => {
    const resolver = createStaticLocaleResolver({ locale: "de" });
    const { result } = renderHook(() => useTranslation(), { wrapper: wrap(resolver) });
    expect(result.current("{email}", { email: "jonas@acme.example" })).toBe("jonas@acme.example");
    expect(result.current("{email}")).toBe("{email}");
  });
  test("interpolates {param}-placeholders from params arg", () => {
    const resolver = createStaticLocaleResolver({ locale: "de" });
    const bundles: TranslationsByLocale[] = [{ de: { greet: "Hallo {name}!" } }];
    const { result } = renderHook(() => useTranslation(), {
      wrapper: wrap(resolver, bundles),
    });
    expect(result.current("greet", { name: "Marc" })).toBe("Hallo Marc!");
  });
  test("resolves a plural entry's CLDR category from a fallback bundle — matches the server's output", () => {
    const bundles: TranslationsByLocale[] = [
      {
        de: {
          "notifications.unread": {
            one: "{count} ungelesene Nachricht",
            other: "{count} ungelesene Nachrichten",
          },
        },
        en: {
          "notifications.unread": {
            one: "{count} unread message",
            other: "{count} unread messages",
          },
        },
      },
    ];
    const { result: en } = renderHook(() => useTranslation(), {
      wrapper: wrap(createStaticLocaleResolver({ locale: "en" }), bundles),
    });
    expect(en.current("notifications.unread", { count: 1 })).toBe("1 unread message");
    expect(en.current("notifications.unread", { count: 5 })).toBe("5 unread messages");

    const { result: de } = renderHook(() => useTranslation(), {
      wrapper: wrap(createStaticLocaleResolver({ locale: "de" }), bundles),
    });
    expect(de.current("notifications.unread", { count: 1 })).toBe("1 ungelesene Nachricht");
  });
});
describe("useTranslation — formality", () => {
  const bundles: TranslationsByLocale[] = [
    { de: { greet: "Hallo, wie geht es dir?", save: "Speichern" } },
    { "de-x-formal": { greet: "Guten Tag, wie geht es Ihnen?" } },
  ];
  const wrapFormal =
    (formality: "formal" | "informal", locale = "de") =>
    ({ children }: { readonly children: ReactNode }): ReactNode => (
      <LocaleProvider resolver={createStaticLocaleResolver({ locale })} fallbackBundles={bundles}>
        <FormalityProvider formality={formality}>{children}</FormalityProvider>
      </LocaleProvider>
    );

  test("without a FormalityProvider the plain locale wording is used", () => {
    const { result } = renderHook(() => useTranslation(), {
      wrapper: wrap(createStaticLocaleResolver({ locale: "de" }), bundles),
    });
    expect(result.current("greet")).toBe("Hallo, wie geht es dir?");
  });

  test("formal prefers a -x-formal entry from any bundle over a plain one, also for de-AT", () => {
    for (const locale of ["de", "de-AT"]) {
      const { result } = renderHook(() => useTranslation(), {
        wrapper: wrapFormal("formal", locale),
      });
      expect(result.current("greet")).toBe("Guten Tag, wie geht es Ihnen?");
    }
  });

  test("formal falls back to the plain wording for keys without a formal variant", () => {
    const { result } = renderHook(() => useTranslation(), { wrapper: wrapFormal("formal") });
    expect(result.current("save")).toBe("Speichern");
  });

  test("useOptionalTranslation honors formality too", () => {
    const { result } = renderHook(() => useOptionalTranslation(), {
      wrapper: wrapFormal("formal"),
    });
    expect(result.current?.("greet")).toBe("Guten Tag, wie geht es Ihnen?");
  });
});

function LastTranslatorProbe(): ReactNode {
  const t = useTranslation();
  (LastTranslatorProbe as unknown as { lastT?: unknown }).lastT = t;
  return null;
}

function GreetMessageProbe(): ReactNode {
  const t = useTranslation();
  return <span data-testid="msg">{t("greet")}</span>;
}

describe("useTranslation — re-render on locale change", () => {
  test("subscribe fires when setLocale runs, hook returns new value", () => {
    const resolver = makeStatefulResolver("de");
    const bundles: TranslationsByLocale[] = [{ de: { greet: "Hallo" }, en: { greet: "Hello" } }];
    const { getByTestId } = render(
      <LocaleProvider resolver={resolver} fallbackBundles={bundles}>
        <GreetMessageProbe />
      </LocaleProvider>,
    );
    expect(getByTestId("msg").textContent).toBe("Hallo");
    act(() => {
      resolver.setLocale?.("en");
    });
    expect(getByTestId("msg").textContent).toBe("Hello");
  });
});
describe("useTranslation — referential stability", () => {
  // `t` must remain referentially stable across re-renders while the resolver,
  // bundles, and locale are unchanged. A production incident on 2026-07-07 had
  // admin-shell overview screens with `t` in a useEffect dependency array: a new
  // `t` per render caused an infinite render/effect loop (~600 queries/second).
  test("t keeps the same reference across re-renders when nothing changed", () => {
    const resolver = createStaticLocaleResolver({ locale: "de" });
    const { result, rerender } = renderHook(() => useTranslation(), {
      wrapper: wrap(resolver),
    });
    const firstT = result.current;
    rerender();
    expect(result.current).toBe(firstT);
  });
  test("t stays stable across parent re-renders even with a fresh fallbackBundles literal per parent-render", () => {
    // An app may pass `fallbackBundles={[...]}` as an inline literal. Provider-side
    // memoization must prevent parent re-renders from rebuilding the context
    // value when the effective props remain stable.
    const resolver = createStaticLocaleResolver({ locale: "de" });
    const bundles: TranslationsByLocale[] = [{ de: { greet: "Hallo" } }];
    const { rerender } = render(
      <LocaleProvider resolver={resolver} fallbackBundles={bundles}>
        <LastTranslatorProbe />
      </LocaleProvider>,
    );
    const firstT = (LastTranslatorProbe as unknown as { lastT?: unknown }).lastT;
    rerender(
      <LocaleProvider resolver={resolver} fallbackBundles={bundles}>
        <LastTranslatorProbe />
      </LocaleProvider>,
    );
    expect((LastTranslatorProbe as unknown as { lastT?: unknown }).lastT).toBe(firstT);
  });
});
describe("translationsByLocaleFromKeys", () => {
  test("pivots key-first source to locale-first bundles losslessly", () => {
    const source = {
      "app:nav.home": { de: "Start", en: "Home" },
      "app:nav.settings": { de: "Einstellungen", en: "Settings" },
    };
    const byLocale = translationsByLocaleFromKeys(source);
    expect(byLocale["de"]).toEqual({
      "app:nav.home": "Start",
      "app:nav.settings": "Einstellungen",
    });
    expect(byLocale["en"]).toEqual({
      "app:nav.home": "Home",
      "app:nav.settings": "Settings",
    });
  });
  test("combines several sources, the last one wins per key and locale", () => {
    expect(
      translationsByLocaleFromKeys(
        { "app:title": { de: "Alt", en: "Old" }, "app:only-first": { de: "Erste" } },
        { "app:title": { de: "Neu" } },
      ),
    ).toEqual({
      de: { "app:title": "Neu", "app:only-first": "Erste" },
      en: { "app:title": "Old" },
    });
  });
});
describe("translationsByKeyFromLocales", () => {
  test("is the lossless inverse of translationsByLocaleFromKeys", () => {
    const keyFirst = {
      "app:nav.home": { de: "Start", en: "Home" },
      "app:nav.settings": { de: "Einstellungen" },
    };
    expect(translationsByKeyFromLocales(translationsByLocaleFromKeys(keyFirst))).toEqual(keyFirst);
  });
});
describe("useLocale", () => {
  test("returns the resolver", () => {
    const resolver = createStaticLocaleResolver({ locale: "de" });
    const { result } = renderHook(() => useLocale(), { wrapper: wrap(resolver) });
    expect(result.current.locale()).toBe("de");
  });
});
function SpanGreetProbe(): ReactNode {
  const t = useTranslation();
  return <span>{t("greet")}</span>;
}

function OptionalGreetProbe(): ReactNode {
  const t = useOptionalTranslation();
  return <span>{t?.("greet")}</span>;
}

describe("useTranslation — SSR", () => {
  // getServerSnapshot hardcoded "en", so any
  // server render came out English regardless of the resolver's actual
  // locale — untestable via renderToStaticMarkup until getServerSnapshot
  // read the resolver instead of a constant.
  test(`renderToStaticMarkup with a non-English resolver renders the resolver's locale, not "en"`, () => {
    const resolver = createStaticLocaleResolver({ locale: "de" });
    const bundles: TranslationsByLocale[] = [{ de: { greet: "Hallo" }, en: { greet: "Hello" } }];
    const html = renderToStaticMarkup(
      <LocaleProvider resolver={resolver} fallbackBundles={bundles}>
        <SpanGreetProbe />
      </LocaleProvider>,
    );
    expect(html).toContain("Hallo");
    expect(html).not.toContain("Hello");
  });

  test(`renderToStaticMarkup via useOptionalTranslation resolves the resolver's locale, not "en"`, () => {
    const resolver = createStaticLocaleResolver({ locale: "de" });
    const bundles: TranslationsByLocale[] = [{ de: { greet: "Hallo" }, en: { greet: "Hello" } }];
    const html = renderToStaticMarkup(
      <LocaleProvider resolver={resolver} fallbackBundles={bundles}>
        <OptionalGreetProbe />
      </LocaleProvider>,
    );
    expect(html).toContain("Hallo");
    expect(html).not.toContain("Hello");
  });
});
