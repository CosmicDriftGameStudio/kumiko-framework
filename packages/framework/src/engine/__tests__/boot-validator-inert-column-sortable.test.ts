import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import { listScreen, stubQuery, validateBoot } from "./boot-fixtures.ts";

describe("validateBoot — column sortable only applies to relatedList columns", () => {
  test("projectionList column with sortable → Throw", () => {
    const feature = defineFeature("shop", (r) => {
      r.queryHandler(stubQuery("products"));
      r.screen({
        id: "product-projection",
        type: "projectionList",
        query: "shop:query:products",
        columns: [{ field: "name", sortable: true }],
      });
    });
    expect(() => validateBoot([feature])).toThrow(/column "name" sets sortable/);
  });

  test("entityList column with sortable → Throw naming the entity-field flag", () => {
    const feature = defineFeature("shop", (r) => {
      r.entity(
        createEntity({
          name: "product",
          fields: {
            name: createTextField({ personal: false, reason: "test_fixture", sortable: true }),
          },
        }),
      );
      r.screen(
        listScreen("product-list", "product", [{ field: "name", sortable: true }], {
          defaultSort: { field: "name", dir: "asc" },
        }),
      );
    });
    expect(() => validateBoot([feature])).toThrow(/entity field instead/);
  });
});
