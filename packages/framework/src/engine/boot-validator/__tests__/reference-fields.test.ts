import { describe, expect, test } from "bun:test";
import type { FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { stubQuery, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { registerStubQueryHandler } from "../../__tests__/stub-query-handler.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEmbeddedListField, createEntity } from "../../factories.ts";

type Reference = Extract<FieldDefinition, { type: "reference" }>;

const users = defineFeature("users", (r) => {
  r.entity(textEntity("user", ["email"]));
  registerStubQueryHandler(r, "user:list");
  r.entity(textEntity("session", ["device"]));
});

/** Boots a shop whose order carries `fields`; its entity "draft" has no list query-handler. */
const bootingOrder = (fields: Record<string, FieldDefinition>) => () => {
  const shop = defineFeature("shop", (r) => {
    r.entity(textEntity("customer", ["name"]));
    registerStubQueryHandler(r, "customer:list");
    r.queryHandler(stubQuery("customer:options", { result: { rows: [] } }));
    r.entity(textEntity("draft", ["name"]));
    r.entity(createEntity({ name: "order", fields: { title: plaintextText, ...fields } }));
    registerStubQueryHandler(r, "order:list");
  });
  validateBoot([users, shop]);
};

const reference = (entity: string, extra: Partial<Reference> = {}) =>
  ({ type: "reference", entity, ...extra }) as const;
const field = (...target: Parameters<typeof reference>) =>
  bootingOrder({ customerId: reference(...target) });
const subField = (...target: Parameters<typeof reference>) =>
  bootingOrder({ lines: createEmbeddedListField({ customerId: reference(...target) }) });

describe("reference field", () => {
  test.each<[string, () => void]>([
    ["an existing entity", field("customer", { labelField: "name" })],
    ["labelField=id (PK, always valid)", field("customer", { labelField: "id" })],
    ["a self-reference", field("order", { labelField: "title" })],
    ["multiple: true", field("customer", { labelField: "name", multiple: true })],
    ['the cross-feature "feature:entity" form', field("users:user", { labelField: "email" })],
    [
      "an optionsQuery naming a registered handler",
      field("customer", { optionsQuery: "shop:query:customer:options" }),
    ],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[string, () => void, RegExp]>([
    [
      "an unknown target entity",
      field("ghost-entity"),
      /Reference field "customerId" on entity "order" targets unknown entity "ghost-entity"/,
    ],
    [
      "a labelField that is no field of the target",
      field("customer", { labelField: "ghost-field" }),
      /references labelField "ghost-field" which does not exist on entity "customer"/,
    ],
    [
      "a cross-feature target without a list-handler",
      field("users:session"),
      /no list-query-handler is registered there\. Add r\.queryHandler\(defineEntityListHandler\("session"/,
    ],
    [
      "a cross-feature target in an unknown feature",
      field("ghost-feature:user"),
      /targets unknown feature "ghost-feature" via "ghost-feature:user"/,
    ],
    [
      "an unknown entity in a known feature",
      field("users:ghost-entity"),
      /targets unknown entity "ghost-entity" in feature "users"/,
    ],
    [
      "a cross-feature labelField that is no field of the target",
      field("users:user", { labelField: "ghost-field" }),
      /references labelField "ghost-field" which does not exist on entity "user"/,
    ],
    [
      "an optionsQuery on an unregistered handler",
      field("customer", { optionsQuery: "shop:query:customer:typo" }),
      /Reference field "customerId" on entity "order" declares optionsQuery "shop:query:customer:typo" which is not a registered query-handler/,
    ],
    ["an empty optionsQuery", field("customer", { optionsQuery: "" }), /has an empty optionsQuery/],
  ])("rejects %s", (_name, boot, message) => {
    expect(boot).toThrow(message);
  });
});

// Embedded-list sub-fields get the same checks as top-level reference fields, so a bad
// "lines.customerId" fails at boot instead of crashing the Combobox at runtime.
describe("embedded-list reference sub-field", () => {
  test("accepts a valid target with a registered list-handler", () => {
    expect(subField("customer", { labelField: "name" })).not.toThrow();
  });

  test.each<[string, () => void, RegExp]>([
    [
      "an unknown target entity",
      subField("ghost-entity"),
      /Reference field "lines\.customerId" on entity "order" targets unknown entity "ghost-entity"/,
    ],
    [
      "a valid target without a registered list-handler",
      subField("draft"),
      /Reference field "lines\.customerId" on entity "order" targets entity "draft" but no list-query-handler is registered/,
    ],
    [
      "an optionsQuery on an unregistered handler",
      subField("customer", { optionsQuery: "shop:query:customer:typo" }),
      /Reference field "lines\.customerId" on entity "order" declares optionsQuery "shop:query:customer:typo"/,
    ],
    [
      "a labelField that is no field of the target",
      subField("customer", { labelField: "ghost-field" }),
      /Reference field "lines\.customerId" on entity "order" references labelField "ghost-field" which does not exist on entity "customer"/,
    ],
  ])("rejects %s", (_name, boot, message) => {
    expect(boot).toThrow(message);
  });
});
