import { describe, expect, test } from "bun:test";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { localeEsBundle } from "@cosmicdrift/kumiko-locale-es";
import { localeFrBundle } from "@cosmicdrift/kumiko-locale-fr";
import { localeItBundle } from "@cosmicdrift/kumiko-locale-it";
import { PAT_FEATURE_I18N } from "../web/i18n.ts";

const MENU_NAME_KEY = "screen:api-tokens.title";
const TEXTS_NAMING_THE_MENU = ["pat.admin.revoke.confirm", "pat.created.help.token"] as const;

const catalogs: Record<string, Readonly<Record<string, string>>> = {
  en: Object.fromEntries(Object.entries(PAT_FEATURE_I18N).map(([key, value]) => [key, value.en])),
  de: localeDeBundle,
  es: localeEsBundle,
  fr: localeFrBundle,
  it: localeItBundle,
};

describe("texts that send the user to the token menu entry", () => {
  for (const [language, catalog] of Object.entries(catalogs)) {
    for (const textKey of TEXTS_NAMING_THE_MENU) {
      test(`${language}: ${textKey} names the menu entry as it is titled`, () => {
        const menuName = catalog[MENU_NAME_KEY];
        expect(menuName).toBeDefined();
        expect(catalog[textKey]).toContain(menuName ?? "");
      });
    }
  }
});
