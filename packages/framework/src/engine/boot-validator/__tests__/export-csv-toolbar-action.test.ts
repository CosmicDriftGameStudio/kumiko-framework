import { describe, expect, test } from "bun:test";
import { listScreen, stubQuery, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";

const toolbarActions = (query: string) =>
  [{ kind: "exportCsv", id: "export", label: "actions.export", query }] as const;

function makeFeature(screenType: "entityList" | "projectionList", query: string) {
  return defineFeature("shop", (r) => {
    r.entity(textEntity("product", ["name"]));
    r.queryHandler(
      stubQuery("product:export", {
        access: { roles: ["Admin"] },
        result: { fileName: "p.csv", csv: "" },
      }),
    );
    r.queryHandler(stubQuery("product:rows", { access: { roles: ["Admin"] } }));
    if (screenType === "entityList") {
      r.screen(
        listScreen("product-list", "product", ["name"], { toolbarActions: toolbarActions(query) }),
      );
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
