import { describe, expect, test } from "bun:test";
import type { TranslationsByLocale } from "../../i18n.tsx";
import { localesOfBundles, pickSupportedLocale, resolveNativeLocale } from "../device-locale.ts";

const BUNDLES: readonly TranslationsByLocale[] = [
  { fr: {} },
  { en: {}, de: {} },
  { "de-x-formal": {} },
];

describe("pickSupportedLocale", () => {
  test("a regional device tag reduces to its language", () => {
    expect(pickSupportedLocale("de-DE", ["en", "de"])).toBe("de");
  });

  test("an exact regional match wins over the language", () => {
    expect(pickSupportedLocale("pt-BR", ["pt", "pt-BR"])).toBe("pt-BR");
  });

  test("a language without translations is undefined", () => {
    expect(pickSupportedLocale("ja-JP", ["en", "de"])).toBeUndefined();
  });
});

describe("localesOfBundles", () => {
  test("lists every locale once and skips formal variants", () => {
    expect([...localesOfBundles(BUNDLES)].sort()).toEqual(["de", "en", "fr"]);
  });
});

describe("resolveNativeLocale", () => {
  test("the device language is used where translations exist", () => {
    expect(resolveNativeLocale({ explicit: undefined, deviceTag: "de-AT", bundles: BUNDLES })).toBe(
      "de",
    );
  });

  test("an unsupported device language falls back to English", () => {
    expect(resolveNativeLocale({ explicit: undefined, deviceTag: "ja-JP", bundles: BUNDLES })).toBe(
      "en",
    );
  });

  test("the explicit locale wins over the device", () => {
    expect(resolveNativeLocale({ explicit: "en", deviceTag: "de-DE", bundles: BUNDLES })).toBe(
      "en",
    );
  });

  test("a language pack the app brings makes its device language selectable", () => {
    const schemaAndDefaults = [{ en: {} }];
    const withPack = [...schemaAndDefaults, { es: { "kumiko.native.menu": "Menú" } }];
    const deviceTag = "es-ES";
    expect(
      resolveNativeLocale({ explicit: undefined, deviceTag, bundles: schemaAndDefaults }),
    ).toBe("en");
    expect(resolveNativeLocale({ explicit: undefined, deviceTag, bundles: withPack })).toBe("es");
  });
});
