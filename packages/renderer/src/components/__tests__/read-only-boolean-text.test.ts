import { describe, expect, test } from "bun:test";
import type { EditFieldViewModel } from "../../headless/index.ts";
import { readOnlyDisplayText } from "../render-field-read-only.tsx";

const words = {
  de: { "kumiko.boolean.yes": "Ja", "kumiko.boolean.no": "Nein" },
  en: { "kumiko.boolean.yes": "Yes", "kumiko.boolean.no": "No" },
} as const;

const field = (value: boolean, type = "text") =>
  ({
    field: "excluded",
    label: "Excluded",
    type,
    visible: true,
    value,
  }) as EditFieldViewModel;

describe("a boolean in a read-only field typed text (projection detail)", () => {
  test.each([
    ["de", true, "Ja"],
    ["de", false, "Nein"],
    ["en", true, "Yes"],
    ["en", false, "No"],
  ] as const)("%s %s reads %s", (lang, value, text) => {
    const t = ((key: keyof (typeof words)["de"]) => words[lang][key]) as never;
    expect(readOnlyDisplayText(field(value), lang, t)).toBe(text);
  });
});

describe("a read-only boolean field", () => {
  test("reads Yes or No instead of a tick or nothing", () => {
    const t = ((key: keyof (typeof words)["en"]) => words.en[key]) as never;
    expect(readOnlyDisplayText(field(true, "boolean"), "en", t)).toBe("Yes");
    expect(readOnlyDisplayText(field(false, "boolean"), "en", t)).toBe("No");
  });
});
