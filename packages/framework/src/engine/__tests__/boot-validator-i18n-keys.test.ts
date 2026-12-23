import { describe, expect, test } from "bun:test";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import { listScreen } from "./boot-fixtures.ts";

type Keys = Record<string, { de: string; en?: string }>;

const itemEntity = createEntity({
  name: "item",
  table: "Items",
  fields: {
    name: createTextField({ sortable: true, personal: false, reason: "test_fixture" }),
  },
});
const itemList = listScreen("item-list", "item", ["name"], {
  defaultSort: { field: "name", dir: "asc" },
});
const fieldLabel = { "demo:entity:item:field:name": { de: "Name", en: "Name" } };

function listFeature(name: string, keys?: Keys) {
  return defineFeature(name, (r) => {
    r.entity(itemEntity);
    r.screen(itemList);
    if (keys) r.translations({ keys });
  });
}

describe("validateBoot — i18n surface keys", () => {
  test("passes when screen-derived keys are in r.translations", () => {
    const keys = { "screen:item-list.title": { de: "Liste", en: "List" }, ...fieldLabel };
    expect(() => validateBoot([listFeature("demo", keys)])).not.toThrow();
  });

  test.each<[string, string, Keys | undefined, RegExp]>([
    [
      "screen title key is missing",
      "demo",
      fieldLabel,
      /required translation key missing: "screen:item-list.title"/,
    ],
    [
      "feature has screens but no r.translations",
      "legacy",
      undefined,
      /required translation key missing/,
    ],
  ])("throws when %s", (_case, name, keys, message) => {
    expect(() => validateBoot([listFeature(name, keys)])).toThrow(message);
  });

  test("does not require every locale on every key", () => {
    const feature = defineFeature("demo", (r) => {
      r.nav({ id: "home", label: "demo:nav.home" });
      r.translations({ keys: { "demo:nav.home": { de: "Start" } } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});

// requiredKeysFromScreen read only section.fields, so a field declared through section.groups,
// and every groups[].title, slipped past this guard.
describe("validateBoot — i18n surface keys from section.groups", () => {
  function groupsFeature(keys: Keys) {
    return defineFeature("demo", (r) => {
      r.entity(itemEntity);
      r.screen({
        id: "item-edit",
        type: "entityEdit",
        entity: "item",
        layout: { sections: [{ groups: [{ title: "demo:group.basics", fields: ["name"] }] }] },
      });
      r.translations({ keys });
    });
  }

  const complete: Keys = {
    "screen:item-edit.title": { de: "Bearbeiten", en: "Edit" },
    "demo:group.basics": { de: "Basis", en: "Basics" },
    ...fieldLabel,
  };

  test("passes when the group title and the group's field label are translated", () => {
    expect(() => validateBoot([groupsFeature(complete)])).not.toThrow();
  });

  test.each<[string, string, RegExp]>([
    [
      "label of a field declared only in groups",
      "demo:entity:item:field:name",
      /required translation key missing: "demo:entity:item:field:name"/,
    ],
    [
      "groups[].title translation",
      "demo:group.basics",
      /required translation key missing: "demo:group\.basics"/,
    ],
  ])("throws for a missing %s", (_case, dropped, message) => {
    const { [dropped]: _dropped, ...rest } = complete;
    expect(() => validateBoot([groupsFeature(rest)])).toThrow(message);
  });
});
