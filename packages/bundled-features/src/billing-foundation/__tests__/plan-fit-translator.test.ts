import { describe, expect, test } from "bun:test";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { translatorFor } from "../plan-fit.ts";

function countingRegistry(): { registry: Registry; collections: () => number } {
  let collections = 0;
  const features = new Map([
    ["billing-foundation", { translations: { "plans.x": { en: "Plan X", de: "Plan X (de)" } } }],
  ]);
  const registry = {
    get features() {
      collections += 1;
      return features;
    },
  } as unknown as Registry; // test double: only `features` is read
  return { registry, collections: () => collections };
}

describe("translatorFor", () => {
  test("collects the declared translations once per registry, translating per locale", () => {
    const { registry, collections } = countingRegistry();
    const en = translatorFor(registry, "en");
    const de = translatorFor(registry, "de");
    translatorFor(registry, "en");
    expect(en("plans.x")).toBe("Plan X");
    expect(de("plans.x")).toBe("Plan X (de)");
    expect(collections()).toBe(1);
  });

  test("a second registry gets its own translator", () => {
    const first = countingRegistry();
    const second = countingRegistry();
    translatorFor(first.registry, "en");
    translatorFor(second.registry, "en");
    expect(first.collections()).toBe(1);
    expect(second.collections()).toBe(1);
  });
});
