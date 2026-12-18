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

  test("held translation objects do not keep their index once another one has been used", () => {
    const held = Array.from({ length: 20 }, (_, index) => makeTranslations(String(index)));
    // Only the index owns the returned labels object, so its lifetime is the lifetime of the index.
    const indexedLabels = held.map(
      (translations) => new WeakRef(labelsForSuffix(translations, ":entity:ticket:field:title")),
    );
    Bun.gc(true);
    // The collector scans the stack conservatively, so single stragglers may survive a correct run.
    expect(indexedLabels.filter((ref) => ref.deref() !== undefined).length).toBeLessThan(5);
    expect(held).toHaveLength(20);
  });
});
