import { describe, expect, test } from "bun:test";
import { listScreen } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { BootRuleViolation, BootValidationError, type BootViolation } from "../boot-rule.ts";
import { validateCardMetaOverflow } from "../card-meta-overflow.ts";
import { validateActionHasIcon } from "../screens.ts";

function thrownBy(fn: () => void): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("expected function to throw");
}

function violationsOf(...features: Parameters<typeof validateBoot>[0]): readonly BootViolation[] {
  const error = thrownBy(() => validateBoot(features));
  if (error instanceof BootValidationError) return error.violations;
  throw error;
}

const ruleIdsOf = (...features: Parameters<typeof validateBoot>[0]) =>
  violationsOf(...features).map((v) => v.ruleId);

const text = () => createTextField({ personal: false, reason: "test_fixture" });
const sortableSubjectKey = () =>
  createTextField({ personal: "self", sortable: true, find: "none" });
const byName = { defaultSort: { field: "name", dir: "asc" as const } };

const demo = (setup: Parameters<typeof defineFeature>[1]) => defineFeature("demo", setup);
const demoItem = (setup?: Parameters<typeof defineFeature>[1]) =>
  demo((r) => {
    r.entity(createEntity({ name: "item", table: "Items", fields: { name: text() } }));
    setup?.(r);
  });

describe("pii rules", () => {
  const vaultWith = (fields: Parameters<typeof createEntity>[0]["fields"]) =>
    demo((r) => {
      r.entity(createEntity({ name: "vault", table: "Vaults", fields }));
    });

  test("a classified rule id and its fix reach the violation", () => {
    const violations = violationsOf(vaultWith({ token: sortableSubjectKey() }));
    const violation = violations.find((v) => v.ruleId === "pii/subject-key-sortable");
    expect(violation?.fix).toBeString();
    expect(violation?.message).toContain("combines a subject-key annotation");
  });

  test("two different rules on one field are both reported", () => {
    const token = { ...plaintextText, sensitive: true, lookupable: true };
    const ruleIds = ruleIdsOf(vaultWith({ token }));
    expect(ruleIds).toContain("pii/sensitive-without-ciphertext");
    expect(ruleIds).toContain("pii/lookupable-without-subject");
  });

  test("violations on two fields of one entity are both reported", () => {
    const ruleIds = ruleIdsOf(vaultWith({ a: sortableSubjectKey(), b: sortableSubjectKey() }));
    expect(ruleIds.filter((id) => id === "pii/subject-key-sortable")).toHaveLength(2);
  });
});

describe("entity-list rules", () => {
  test("searchable:false without defaultSort on a filterable field reports both rules", () => {
    const feature = demo((r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: {
            name: createTextField({ filterable: true, personal: false, reason: "test_fixture" }),
          },
        }),
      );
      r.screen(listScreen("item-list", "item", ["name"], { searchable: false }));
      r.translations({
        keys: {
          "screen:item-list.title": { de: "Liste", en: "List" },
          "demo:entity:item:field:name": { de: "Name", en: "Name" },
        },
      });
    });
    const ruleIds = ruleIdsOf(feature);
    expect(ruleIds).toContain("entity-list/searchable-false");
    expect(ruleIds).toContain("entity-list/default-sort-required");
  });

  test("unknown columns are collected per column", () => {
    const feature = demoItem((r) => {
      r.screen(listScreen("item-list", "item", ["name", "ghost-one", "ghost-two"], byName));
    });
    const ruleIds = ruleIdsOf(feature);
    expect(ruleIds.filter((id) => id === "entity-list/unknown-column")).toHaveLength(2);
  });
});

describe("i18n rules", () => {
  test("two missing keys give two violations", () => {
    const feature = demoItem((r) => {
      r.screen(listScreen("item-list", "item", ["name"], byName));
    });
    const missing = violationsOf(feature).filter((v) => v.ruleId === "i18n/missing-feature-key");
    expect(missing.length).toBeGreaterThanOrEqual(2);
    expect(new Set(missing.map((v) => v.message)).size).toBe(missing.length);
  });
});

describe("api and extension rules", () => {
  test("two unknown API usages in one feature are both reported", () => {
    const feature = demo((r) => {
      r.usesApi("ghost.one");
      r.usesApi("ghost.two");
    });
    expect(ruleIdsOf(feature)).toEqual(["api/unknown-api", "api/unknown-api"]);
  });

  test("an API exposed by a feature that is not required is classified", () => {
    const provider = defineFeature("provider", (r) => {
      r.exposesApi("shared.api");
    });
    const consumer = defineFeature("consumer", (r) => {
      r.usesApi("shared.api");
    });
    expect(ruleIdsOf(provider, consumer)).toEqual(["api/provider-not-required"]);
  });

  test("an unknown extension usage is classified", () => {
    const feature = demoItem((r) => {
      r.applyExtension({ name: "ghost-extension", entity: "item" });
    });
    expect(ruleIdsOf(feature)).toContain("extension/unknown-extension");
  });
});

describe("list and action rules", () => {
  test("card meta overflow is one classified violation", () => {
    const feature = defineFeature("cards", (r) => {
      r.entity(
        createEntity({
          name: "item",
          fields: { name: text(), a: text(), b: text(), c: text(), d: text() },
        }),
      );
      r.screen(listScreen("item-list", "item", ["name", "a", "b", "c", "d"]));
    });
    const error = thrownBy(() => validateCardMetaOverflow([feature]));
    expect(error).toBeInstanceOf(BootRuleViolation);
    expect(error instanceof BootRuleViolation && error.rule.id).toBe("list/card-meta-overflow");
  });

  test("an action without a resolvable icon is classified", () => {
    const error = thrownBy(() =>
      validateActionHasIcon("orders", "order-detail", "projectionDetail", "action", {
        id: "custom-thing",
      }),
    );
    expect(error instanceof BootRuleViolation && error.rule.id).toBe("screen/action-icon");
  });
});
