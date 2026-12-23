import { describe, expect, test } from "bun:test";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { textEntity } from "./boot-fixtures.ts";

const demo = (screens: Record<string, { detailFor: string; title: string }>) =>
  defineFeature("demo", (r) => {
    r.entity(textEntity("item", ["name"], "Items"));
    const titles: Record<string, { de: string; en: string }> = {};
    for (const [id, { detailFor, title }] of Object.entries(screens)) {
      r.screen({ id, type: "custom", renderer: { react: "stub" }, detailFor });
      titles[`screen:${id}.title`] = { de: title, en: title };
    }
    r.translations({
      keys: { ...titles, "demo:entity:item:field:name": { de: "Name", en: "Name" } },
    });
  });

describe("validateBoot — detailFor screens", () => {
  test("two screens with the same detailFor fail boot, naming both screen ids", () => {
    const feature = demo({
      "item-detail-a": { detailFor: "item", title: "A" },
      "item-detail-b": { detailFor: "item", title: "B" },
    });
    expect(() => validateBoot([feature])).toThrow(/detailFor: "item"/);
    expect(() => validateBoot([feature])).toThrow(/demo:screen:item-detail-a/);
    expect(() => validateBoot([feature])).toThrow(/demo:screen:item-detail-b/);
  });

  test("detailFor on an unknown entity fails boot", () => {
    const feature = demo({ "item-detail": { detailFor: "ghost", title: "Detail" } });
    expect(() => validateBoot([feature])).toThrow(/"ghost"/);
  });

  test("a valid detailFor on a custom screen passes boot", () => {
    const feature = demo({ "item-detail": { detailFor: "item", title: "Detail" } });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("an entity without any detail screen passes boot", () => {
    expect(() => validateBoot([demo({})])).not.toThrow();
  });
});
