import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { listScreen, textEntity, validateBoot } from "./boot-fixtures.ts";

function productEntity() {
  return textEntity("product", ["name"], "products");
}

function featureWithDefaultSort(field: string, columns: readonly string[]) {
  return defineFeature("shop", (r) => {
    r.entity(productEntity());
    r.screen(listScreen("list", "product", columns, { defaultSort: { field, dir: "desc" } }));
  });
}

describe("validateBoot — entityList defaultSort on base columns", () => {
  test("entityList defaultSort on the insertedAt base column boots", () => {
    expect(() =>
      validateBoot([featureWithDefaultSort("insertedAt", ["name", "insertedAt"])]),
    ).not.toThrow();
  });

  test("entityList defaultSort on a name that is neither field nor base column fails boot", () => {
    expect(() => validateBoot([featureWithDefaultSort("createdAt", ["name"])])).toThrow(
      /defaultSort references unknown field "createdAt"/,
    );
  });
});
