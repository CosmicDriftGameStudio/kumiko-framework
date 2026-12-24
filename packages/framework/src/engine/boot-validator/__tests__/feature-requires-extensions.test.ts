import { describe, expect, test } from "bun:test";
import { stubWrite, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity } from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";

describe("requires", () => {
  const requiring = (graph: Record<string, string[]>) =>
    Object.entries(graph).map(([name, features]) =>
      defineFeature(name, (r) => {
        if (features.length > 0) r.requires({ features });
      }),
    );

  test.each<[string, FeatureDefinition[]]>([
    [
      "a single valid feature",
      [defineFeature("a", (r) => void r.entity(textEntity("user", ["name"], "Users")))],
    ],
    ["a diamond", requiring({ d: [], b: ["d"], c: ["d"], a: ["b", "c"] })],
  ])("accepts %s", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test.each<[string, FeatureDefinition[], RegExp]>([
    ["A → B → A", requiring({ a: ["b"], b: ["a"] }), /circular dependency.*a.*b/i],
    ["A → B → C → A", requiring({ a: ["b"], b: ["c"], c: ["a"] }), /circular dependency/i],
  ])("rejects the circle %s", (_name, features, message) => {
    expect(() => validateBoot(features)).toThrow(message);
  });
});

describe("applyExtension", () => {
  const tags = defineFeature("tags", (r) => {
    r.extendsRegistrar("tags", { onRegister: () => {} });
  });
  const fleetWith = (dependency?: "requires" | "optionalRequires") =>
    defineFeature("fleet", (r) => {
      if (dependency) r[dependency]({ features: ["tags"] });
      r.entity(createEntity({ name: "vehicle", table: "Vehicles", fields: {} }));
      r.applyExtension({ name: "tags", entity: "vehicle" });
    });

  test.each(["requires", "optionalRequires"] as const)("boots with %s", (dependency) => {
    expect(() => validateBoot([tags, fleetWith(dependency)])).not.toThrow();
  });

  test("is rejected without requires", () => {
    expect(() => validateBoot([tags, fleetWith()])).toThrow(
      /fleet.*uses extension "tags".*requires/i,
    );
  });

  // The tier-engine pattern: a feature ships the default plugin of its own extension point.
  // Demanding requires(self) there would be circular.
  test("boots without requires when the feature provides the extension itself", () => {
    const self = defineFeature("tier-stub", (r) => {
      r.extendsRegistrar("tenantTierResolver", { onRegister: () => {} });
      r.entity(createEntity({ name: "dummy", table: "Dummies", fields: {} }));
      r.applyExtension({
        name: "tenantTierResolver",
        entity: "dummy",
        build: async () => () => new Set<string>(),
      });
    });
    expect(() => validateBoot([self])).not.toThrow();
  });

  test("is rejected when its preSave targets an entity without a mapped write handler", () => {
    const cap = defineFeature("cap-ext", (r) => {
      r.extendsRegistrar("credit-cap", { hooks: { preSave: async (changes) => changes } });
    });
    const consumer = defineFeature("money-horse", (r) => {
      r.requires({ features: ["cap-ext"] });
      r.entity(textEntity("credit", ["name"], "Credits"));
      r.writeHandler(stubWrite("doSomething"));
      r.applyExtension({ name: "credit-cap", entity: "credit" });
    });
    expect(() => validateBoot([cap, consumer])).toThrow(
      /no write handler is entity-mapped to "credit"/i,
    );
  });
});
