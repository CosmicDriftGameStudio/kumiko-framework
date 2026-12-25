import { describe, expect, test } from "bun:test";
import { CONSENT_REFUSAL_I18N_KEYS } from "../constants.ts";
import { failureTextKey } from "../web/consent-texts.ts";
import { defaultTranslations } from "../web/i18n.ts";

describe("consent refusal texts", () => {
  test.each(Object.values(CONSENT_REFUSAL_I18N_KEYS))("%s is shown as itself", (key) => {
    expect(failureTextKey(key)).toBe(key);
    expect(defaultTranslations["en"]?.[key]).toBeTruthy();
  });

  test.each(["de", "es", "fr", "it"])("%s has every text the English defaults have", (locale) => {
    expect(Object.keys(defaultTranslations[locale] ?? {}).sort()).toEqual(
      Object.keys(defaultTranslations["en"] ?? {}).sort(),
    );
  });

  test("an unknown server key falls back to the general failure text", () => {
    expect(failureTextKey("something.else")).toBe("oauth-server.consent.failed");
  });
});
