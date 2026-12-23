import { describe, expect, test } from "bun:test";
import { stubQuery, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { registerStubQueryHandler } from "../../__tests__/stub-query-handler.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEmbeddedListField, createEntity } from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";

type Fields = Parameters<typeof createEntity>[0]["fields"];
type ReferenceExtra = {
  readonly labelField?: string;
  readonly multiple?: boolean;
  readonly optionsQuery?: string;
};

const reference = (entity: string, extra: ReferenceExtra = {}) => ({
  type: "reference" as const,
  entity,
  ...extra,
});

// `listed: false` leaves out the target's list query-handler on purpose.
function feature(
  name: string,
  spec: {
    readonly target?: readonly [entity: string, field: string];
    readonly listed?: boolean;
    readonly options?: boolean;
    readonly entity?: string;
    readonly fields?: Fields;
  },
): FeatureDefinition {
  return defineFeature(name, (r) => {
    if (spec.target) {
      const [entity, field] = spec.target;
      r.entity(textEntity(entity, [field]));
      if (spec.listed !== false) registerStubQueryHandler(r, `${entity}:list`);
    }
    if (spec.options) {
      r.queryHandler(stubQuery("customer:options", { result: { rows: [] } }));
    }
    if (spec.fields) {
      r.entity(createEntity({ name: spec.entity ?? "order", fields: spec.fields }));
    }
  });
}

const customer = ["customer", "name"] as const;
const product = ["product", "name"] as const;
const user = ["user", "email"] as const;

const orderWith = (customerId: ReturnType<typeof reference>, spec = {}) => [
  feature("shop", { ...spec, fields: { customerId } }),
];

const invoiceWith = (productId: ReturnType<typeof reference>, spec = {}) => [
  feature("shop", {
    target: product,
    ...spec,
    entity: "invoice",
    fields: { lines: createEmbeddedListField({ productId }) },
  }),
];

describe("reference field", () => {
  test.each([
    [
      "an existing entity",
      orderWith(reference("customer", { labelField: "name" }), { target: customer }),
    ],
    [
      "labelField=id (PK, always valid)",
      orderWith(reference("customer", { labelField: "id" }), { target: customer }),
    ],
    [
      "a self-reference",
      [
        defineFeature("shop", (r) => {
          r.entity(
            createEntity({
              name: "category",
              fields: {
                name: plaintextText,
                parentId: reference("category", { labelField: "name" }),
              },
            }),
          );
          registerStubQueryHandler(r, "category:list");
        }),
      ],
    ],
    [
      "multiple: true",
      [
        feature("shop", {
          target: ["tag", "name"],
          entity: "post",
          fields: {
            title: plaintextText,
            tagIds: reference("tag", { labelField: "name", multiple: true }),
          },
        }),
      ],
    ],
    [
      'the cross-feature "feature:entity" form',
      [
        feature("users", { target: user }),
        ...orderWith(reference("users:user", { labelField: "email" })),
      ],
    ],
    [
      "an optionsQuery naming a registered handler",
      orderWith(reference("customer", { optionsQuery: "shop:query:customer:options" }), {
        target: customer,
        options: true,
      }),
    ],
  ])("accepts %s", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test.each([
    [
      "an unknown target entity",
      orderWith(reference("ghost-entity")),
      /Reference field "customerId" on entity "order" targets unknown entity "ghost-entity"/,
    ],
    [
      "a labelField that is no field of the target",
      orderWith(reference("customer", { labelField: "ghost-field" }), {
        target: customer,
        listed: false,
      }),
      /references labelField "ghost-field" which does not exist on entity "customer"/,
    ],
    [
      "a cross-feature target without a list-handler",
      [feature("users", { target: user, listed: false }), ...orderWith(reference("users:user"))],
      /no list-query-handler is registered there\. Add r\.queryHandler\(defineEntityListHandler\("user"/,
    ],
    [
      "a cross-feature target in an unknown feature",
      orderWith(reference("ghost-feature:user")),
      /targets unknown feature "ghost-feature" via "ghost-feature:user"/,
    ],
    [
      "an unknown entity in a known feature",
      [
        feature("users", { target: user, listed: false }),
        ...orderWith(reference("users:ghost-entity")),
      ],
      /targets unknown entity "ghost-entity" in feature "users"/,
    ],
    [
      "a cross-feature labelField that is no field of the target",
      [
        feature("users", { target: user, listed: false }),
        ...orderWith(reference("users:user", { labelField: "ghost-field" })),
      ],
      /references labelField "ghost-field" which does not exist on entity "user"/,
    ],
    [
      "an optionsQuery on an unregistered handler",
      orderWith(reference("customer", { optionsQuery: "shop:query:customer:typo" }), {
        target: customer,
      }),
      /Reference field "customerId" on entity "order" declares optionsQuery "shop:query:customer:typo" which is not a registered query-handler/,
    ],
    [
      "an empty optionsQuery",
      orderWith(reference("customer", { optionsQuery: "" }), { target: customer }),
      /has an empty optionsQuery/,
    ],
  ])("rejects %s", (_name, features, message) => {
    expect(() => validateBoot(features)).toThrow(message);
  });
});

// Embedded-list sub-fields get the same checks as top-level reference fields, so a bad
// "lines.productId" fails at boot instead of crashing the Combobox at runtime.
describe("embedded-list reference sub-field", () => {
  test("accepts a valid target with a registered list-handler", () => {
    const features = invoiceWith(reference("product", { labelField: "name" }));
    expect(() => validateBoot(features)).not.toThrow();
  });

  test.each([
    [
      "an unknown target entity",
      invoiceWith(reference("ghost-entity"), { target: undefined }),
      /Reference field "lines\.productId" on entity "invoice" targets unknown entity "ghost-entity"/,
    ],
    [
      "a valid target without a registered list-handler",
      invoiceWith(reference("product"), { listed: false }),
      /Reference field "lines\.productId" on entity "invoice" targets entity "product" but no list-query-handler is registered/,
    ],
    [
      "an optionsQuery on an unregistered handler",
      invoiceWith(reference("product", { optionsQuery: "shop:query:product:typo" })),
      /Reference field "lines\.productId" on entity "invoice" declares optionsQuery "shop:query:product:typo"/,
    ],
    [
      "a labelField that is no field of the target",
      invoiceWith(reference("product", { labelField: "ghost-field" })),
      /Reference field "lines\.productId" on entity "invoice" references labelField "ghost-field" which does not exist on entity "product"/,
    ],
  ])("rejects %s", (_name, features, message) => {
    expect(() => validateBoot(features)).toThrow(message);
  });
});
