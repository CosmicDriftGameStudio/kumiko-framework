import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  translationsByLocaleFromKeys,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { PROMPT_STORE_I18N } from "../i18n.ts";
import { defaultTranslations } from "../web/i18n.ts";

const LOCALES = ["de", "es"] as const;

const wrap =
  (locale: string) =>
  ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale })}
      fallbackBundles={[translationsByLocaleFromKeys(PROMPT_STORE_I18N)]}
    >
      {children}
    </LocaleProvider>
  );

describe("PROMPT_STORE_I18N — de/es resolution", () => {
  for (const locale of LOCALES) {
    test(`useTranslation resolves ${locale} without falling back to English`, () => {
      for (const [key, entry] of Object.entries(PROMPT_STORE_I18N)) {
        const { result } = renderHook(() => useTranslation(), { wrapper: wrap(locale) });
        const resolved = result.current(key);
        expect(resolved).not.toBe(key);
        expect(resolved).toBe(entry[locale]);
      }
    });
  }
});

describe("prompt-store.admin.content.description names the real history tab", () => {
  for (const locale of ["en", "de", "es"] as const) {
    test(`${locale}: web bundle and feature bundle mention the history tab label`, () => {
      const bundle = defaultTranslations[locale] ?? {};
      const tabLabel = bundle["prompt-store.admin.history"];
      expect(tabLabel).toBeTruthy();
      if (typeof tabLabel !== "string") throw new Error("history tab label is not a plain string");
      expect(bundle["prompt-store.admin.content.description"]).toContain(tabLabel);
      expect(PROMPT_STORE_I18N["prompt-store.admin.content.description"]?.[locale]).toContain(
        tabLabel,
      );
    });
  }
});
