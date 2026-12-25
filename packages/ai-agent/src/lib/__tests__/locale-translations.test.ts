import { describe, expect, test } from "bun:test";
import { toLocaleTranslations } from "../locale-translations.ts";

describe("toLocaleTranslations", () => {
  test("pivots key -> locale -> text into locale -> key -> text", () => {
    expect(
      toLocaleTranslations({
        "a:one": { de: "Eins", en: "One" },
        "a:two": { de: "Zwei", en: "Two", es: "Dos" },
      }),
    ).toEqual({
      de: { "a:one": "Eins", "a:two": "Zwei" },
      en: { "a:one": "One", "a:two": "Two" },
      es: { "a:two": "Dos" },
    });
  });

  test("an empty table yields no locales", () => {
    expect(toLocaleTranslations({})).toEqual({});
  });
});
