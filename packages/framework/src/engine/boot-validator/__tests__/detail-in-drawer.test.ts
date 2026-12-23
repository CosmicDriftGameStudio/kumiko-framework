import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type {
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
  RowActionDrawer,
} from "@cosmicdrift/kumiko-types/screen";
import { listScreen, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { registerStubQueryHandler } from "../../__tests__/stub-query-handler.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { validateEntityListScreens } from "../entity-list-screens.ts";

describe("projectionDetail as a drawer target", () => {
  const detail = (
    id: string,
    rest: Partial<ProjectionDetailScreenDefinition> = {},
  ): ProjectionDetailScreenDefinition => ({
    id,
    type: "projectionDetail",
    query: "shop:query:order-detail",
    layout: { sections: [{ fields: ["total"] }] },
    ...rest,
  });
  const orderList = (
    r: FeatureRegistrar<string>,
    rest: Partial<ProjectionListScreenDefinition>,
  ) => {
    registerStubQueryHandler(r, "orders");
    r.screen({
      id: "order-list",
      type: "projectionList",
      query: "shop:query:orders",
      columns: [{ field: "name", label: "shop:col:name" }],
      ...rest,
    });
  };
  const open = {
    kind: "drawer",
    id: "open",
    label: "shop:action:open",
    screen: "order-detail",
  } as const;

  test("a rowAction may open a projectionDetail in the drawer", () => {
    const feature = defineFeature("shop", (r) => {
      orderList(r, { rowActions: [{ ...open, rowClick: true, width: "wide" as const }] });
      registerStubQueryHandler(r, "order-detail");
      r.screen(detail("order-detail"));
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("a projectionDetail header action cannot open a projectionDetail in the drawer", () => {
    const feature = defineFeature("shop", (r) => {
      registerStubQueryHandler(r, "order-detail");
      r.screen(
        detail("order-detail", {
          actions: [{ kind: "drawer", id: "view", label: "shop:action:again", screen: "other" }],
        }),
      );
      r.screen(detail("other"));
    });
    expect(() => validateBoot([feature])).toThrow(
      /action "view" drawer-target "other" is a "projectionDetail" screen, not an actionForm/,
    );
  });

  test("a toolbarAction cannot open a projectionDetail (no row id)", () => {
    const feature = defineFeature("shop", (r) => {
      orderList(r, { toolbarActions: [open] });
      registerStubQueryHandler(r, "order-detail");
      r.screen(detail("order-detail"));
    });
    expect(() => validateBoot([feature])).toThrow(
      /toolbarAction "open" drawer-target "order-detail" is a "projectionDetail" screen/,
    );
  });
});

describe("entity-list/detail-without-navigate with a drawer detail", () => {
  function featureWith(rowActions: readonly RowActionDrawer[], detailFor?: string) {
    return defineFeature("shop", (r) => {
      r.entity(
        createEntity({
          name: "product",
          fields: {
            name: createTextField({ personal: false, reason: "test_fixture", sortable: true }),
          },
        }),
      );
      registerStubQueryHandler(r, "product-detail");
      r.screen({
        id: "product-edit",
        type: "entityEdit",
        entity: "product",
        layout: { sections: [{ title: "Basics", fields: ["name"] }] },
      });
      r.screen({
        id: "product-detail",
        type: "projectionDetail",
        ...(detailFor === undefined ? {} : { detailFor }),
        query: "shop:query:product-detail",
        layout: { sections: [{ fields: ["name"] }] },
      });
      r.screen(
        listScreen("product-list", "product", ["name"], {
          defaultSort: { field: "name", dir: "asc" },
          rowActions: [...rowActions],
        }),
      );
    });
  }

  const rowClickDrawer: RowActionDrawer = {
    kind: "drawer",
    id: "open",
    label: "shop:action:open",
    screen: "product-detail",
    rowClick: true,
  };
  const { rowClick: _rowClick, ...withoutRowClick } = rowClickDrawer;

  test.each<[string, RowActionDrawer, string | undefined]>([
    ["onto the projectionDetail of the entity", rowClickDrawer, "product"],
    ["onto a projectionDetail without detailFor", rowClickDrawer, undefined],
  ])("a rowClick drawer %s satisfies the rule", (_name, action, detailFor) => {
    expect(() => validateEntityListScreens([featureWith([action], detailFor)])).not.toThrow();
  });

  test.each<[string, RowActionDrawer, string]>([
    ["a drawer without rowClick", withoutRowClick, "product"],
    ["a drawer onto a projectionDetail of another entity", rowClickDrawer, "order"],
  ])("%s does not satisfy the rule", (_name, action, detailFor) => {
    expect(() => validateEntityListScreens([featureWith([action], detailFor)])).toThrow(
      /detail screen exists/,
    );
  });
});
