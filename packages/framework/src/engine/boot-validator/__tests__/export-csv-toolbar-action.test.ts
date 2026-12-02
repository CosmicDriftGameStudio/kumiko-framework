import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

const toolbarActions = (query: string) =>
  [{ kind: "exportCsv", id: "export", label: "actions.export", query }] as const;

function makeFeature(screenType: "entityList" | "projectionList", query: string) {
  return defineFeature("shop", (r) => {
    r.entity(
      createEntity({
        name: "product",
        fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
    r.queryHandler({
      name: "product:export",
      schema: z.object({}),
      handler: async () => ({ fileName: "p.csv", csv: "" }),
      access: { roles: ["Admin"] },
    });
    r.queryHandler({
      name: "product:rows",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: { roles: ["Admin"] },
    });
    if (screenType === "entityList") {
      r.screen({
        id: "product-list",
        type: "entityList",
        entity: "product",
        columns: ["name"],
        toolbarActions: toolbarActions(query),
      });
    } else {
      r.screen({
        id: "product-list",
        type: "projectionList",
        query: "shop:query:product:rows",
        columns: [{ field: "name", label: "shop:col:name" }],
        toolbarActions: toolbarActions(query),
      });
    }
  });
}

describe.each(["entityList", "projectionList"] as const)("%s toolbarAction exportCsv", (type) => {
  test("registered query → no throw", () => {
    expect(() => validateBoot([makeFeature(type, "shop:query:product:export")])).not.toThrow();
  });

  test("unknown query → throws naming the action and the query", () => {
    expect(() => validateBoot([makeFeature(type, "shop:query:ghost")])).toThrow(
      /exportCsv.*query "shop:query:ghost"/,
    );
  });
});
