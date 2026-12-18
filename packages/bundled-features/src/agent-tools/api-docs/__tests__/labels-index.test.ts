import { describe, expect, test } from "bun:test";
import { labelsForSuffix, localizedLabels } from "../../labels.ts";

function makeTranslations(tag: string) {
  return {
    "owner:entity:ticket:field:title": { en: `Title ${tag}` },
    "locale-de:owner:entity:ticket:field:title": { de: `Titel ${tag}` },
  };
}

describe("labels index slot", () => {
  test("two translation objects queried alternately each keep their own texts", () => {
    const first = makeTranslations("A");
    const second = makeTranslations("B");
    for (const [translations, tag] of [
      [first, "A"],
      [second, "B"],
      [first, "A"],
      [second, "B"],
    ] as const) {
      expect(labelsForSuffix(translations, ":entity:ticket:field:title")).toEqual({
        en: `Title ${tag}`,
      });
      expect(localizedLabels(translations, "owner:entity:ticket:field:title")).toEqual({
        en: `Title ${tag}`,
        de: `Titel ${tag}`,
      });
    }
  });

  test("the first translation object is released once a second one has been used", () => {
    const second = makeTranslations("B");
    const firstRef = (() => {
      const first = makeTranslations("A");
      labelsForSuffix(first, ":entity:ticket:field:title");
      localizedLabels(first, "owner:entity:ticket:field:title");
      return new WeakRef(first);
    })();
    labelsForSuffix(second, ":entity:ticket:field:title");
    localizedLabels(second, "owner:entity:ticket:field:title");
    Bun.gc(true);
    expect(firstRef.deref()).toBeUndefined();
  });
});
