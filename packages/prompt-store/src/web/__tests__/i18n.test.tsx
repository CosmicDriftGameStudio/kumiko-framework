import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { promptStoreClient } from "../client-plugin.ts";

const LOCALES = ["de", "es"] as const;
const translations = promptStoreClient().translations ?? {};

const wrap =
  (locale: string) =>
  ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale })}
      fallbackBundles={[translations]}
    >
      {children}
    </LocaleProvider>
  );

describe("prompt-store web translations (production path) — de/es coverage", () => {
  const enKeys = Object.keys(translations["en"] ?? {});

  for (const locale of LOCALES) {
    test(`has every English key in ${locale}`, () => {
      const bundle = translations[locale] ?? {};
      const missing = enKeys.filter((key) => bundle[key] === undefined);
      expect(missing).toEqual([]);
    });

    test(`useTranslation resolves ${locale} without falling back to English`, () => {
      const bundle = translations[locale] ?? {};
      const { result } = renderHook(() => useTranslation(), { wrapper: wrap(locale) });
      for (const key of enKeys) {
        const resolved = result.current(key);
        const expected = bundle[key];
        if (typeof expected !== "string") throw new Error(`${key} is not a plain string`);
        expect(resolved).not.toBe(key);
        expect(resolved).toBe(expected);
      }
    });
  }
});
