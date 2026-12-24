import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import {
  listScreen,
  rawBooting,
  ruleIdsOf,
  textEntity,
  violationsOf,
} from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { validateCardMetaOverflow } from "../card-meta-overflow.ts";
import { validateActionHasIcon } from "../screens.ts";
import { ruleIdOf } from "./_access-fixtures.ts";

const byName = { defaultSort: { field: "name", dir: "asc" as const } };

const demoItem = (setup: (r: FeatureRegistrar) => void) =>
  rawBooting("demo", (r) => {
    r.entity(textEntity("item", ["name"], "Items"));
    setup(r);
  });

describe("pii rules", () => {
  const sortableSubjectKey = createTextField({ personal: "self", sortable: true, find: "none" });
  const vaultWith = (fields: Parameters<typeof createEntity>[0]["fields"]) =>
    rawBooting("demo", (r) => {
      r.entity(createEntity({ name: "vault", table: "Vaults", fields }));
    });

  test("the rule id and its fix reach the violation, one per field", () => {
    const violations = violationsOf(
      vaultWith({ a: sortableSubjectKey, b: sortableSubjectKey }),
    ).filter((v) => v.ruleId === "pii/subject-key-sortable");
    expect(violations).toHaveLength(2);
    expect(violations[0]?.fix).toBeString();
    expect(violations[0]?.message).toContain("combines a subject-key annotation");
  });

  test("two different rules on one field are both reported", () => {
    const token = { ...plaintextText, sensitive: true, lookupable: true };
    const ruleIds = ruleIdsOf(vaultWith({ token }));
    expect(ruleIds).toContain("pii/sensitive-without-ciphertext");
    expect(ruleIds).toContain("pii/lookupable-without-subject");
  });
});

describe("entity-list rules", () => {
  test("searchable:false without defaultSort on a filterable field reports both rules", () => {
    const name = createTextField({ filterable: true, personal: false, reason: "test_fixture" });
    const ruleIds = ruleIdsOf(
      rawBooting("demo", (r) => {
        r.entity(createEntity({ name: "item", table: "Items", fields: { name } }));
        r.screen(listScreen("item-list", "item", ["name"], { searchable: false }));
        r.translations({
          keys: {
            "screen:item-list.title": { de: "Liste", en: "List" },
            "demo:entity:item:field:name": { de: "Name", en: "Name" },
          },
        });
      }),
    );
    expect(ruleIds).toContain("entity-list/searchable-false");
    expect(ruleIds).toContain("entity-list/default-sort-required");
  });

  test("unknown columns are collected per column", () => {
    const boot = demoItem((r) => {
      r.screen(listScreen("item-list", "item", ["name", "ghost-one", "ghost-two"], byName));
    });
    const unknownColumns = ruleIdsOf(boot).filter((id) => id === "entity-list/unknown-column");
    expect(unknownColumns).toHaveLength(2);
  });
});

test("every missing i18n key is its own violation", () => {
  const boot = demoItem((r) => {
    r.screen(listScreen("item-list", "item", ["name"], byName));
  });
  const messages = violationsOf(boot)
    .filter((v) => v.ruleId === "i18n/missing-feature-key")
    .map((v) => v.message);
  expect(messages.length).toBeGreaterThanOrEqual(2);
  expect(new Set(messages).size).toBe(messages.length);
});

describe("api and extension rules", () => {
  test("two unknown API usages in one feature are both reported", () => {
    const boot = rawBooting("demo", (r) => {
      r.usesApi("ghost.one");
      r.usesApi("ghost.two");
    });
    expect(ruleIdsOf(boot)).toEqual(["api/unknown-api", "api/unknown-api"]);
  });

  test("an API exposed by a feature that is not required is classified", () => {
    const provider = defineFeature("provider", (r) => r.exposesApi("shared.api"));
    const consumer = defineFeature("consumer", (r) => r.usesApi("shared.api"));
    expect(ruleIdsOf(() => validateBoot([provider, consumer]))).toEqual([
      "api/provider-not-required",
    ]);
  });

  test("an unknown extension usage is classified", () => {
    const boot = demoItem((r) => r.applyExtension({ name: "ghost-extension", entity: "item" }));
    expect(ruleIdsOf(boot)).toContain("extension/unknown-extension");
  });
});

test("card meta overflow is classified", () => {
  const columns = ["name", "a", "b", "c", "d"];
  const feature = defineFeature("cards", (r) => {
    r.entity(textEntity("item", columns));
    r.screen(listScreen("item-list", "item", columns));
  });
  expect(ruleIdOf(() => validateCardMetaOverflow([feature]))).toBe("list/card-meta-overflow");
});

test("an action without a resolvable icon is classified", () => {
  const action = { id: "custom-thing" };
  expect(
    ruleIdOf(() =>
      validateActionHasIcon("orders", "order-detail", "projectionDetail", "action", action),
    ),
  ).toBe("screen/action-icon");
});
