import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { ListRowAction } from "@cosmicdrift/kumiko-types/screen";
import {
  editScreen,
  listScreen,
  stubQuery,
  textEntity,
  validateBoot,
} from "../../__tests__/boot-fixtures.ts";
import { registerStubQueryHandler } from "../../__tests__/stub-query-handler.ts";
import { defineFeature } from "../../define-feature.ts";

type Setup = (r: FeatureRegistrar) => void;
type Target = {
  readonly screen?: string;
  readonly entity?: string;
  readonly entityId?: string;
};

// Generic, so that a call keeps which of the keys it set.
const navigate = <TTarget extends Target>(target: TTarget, id = "edit") => ({
  kind: "navigate" as const,
  id,
  label: `actions.${id}`,
  ...target,
});

const view = <TTarget extends Target>(target: TTarget) => navigate(target, "view");

function shop(
  action: ListRowAction,
  setup: Setup = () => {},
  fields: readonly string[] = ["name"],
) {
  return defineFeature("shop", (r) => {
    r.entity(textEntity("product", [...fields]));
    r.screen(listScreen("product-list", "product", ["name"], { rowActions: [action] }));
    setup(r);
  });
}

const custom = (r: FeatureRegistrar, id: string, detailFor?: string) =>
  r.screen({
    id,
    type: "custom",
    renderer: { react: "stub" },
    ...(detailFor && { detailFor }),
  });

const productDetail: Setup = (r) => custom(r, "product-detail", "product");

const billing = (detailFor?: string) =>
  defineFeature("billing", (r) => {
    r.entity(textEntity("invoice", ["name"]));
    r.screen(editScreen("invoice-edit", "invoice", ["name"], detailFor ? { detailFor } : {}));
  });

function projection(action: ListRowAction) {
  return defineFeature("shop", (r) => {
    r.entity(textEntity("product", ["name"]));
    r.queryHandler(stubQuery("products"));
    r.screen({
      id: "product-projection",
      type: "projectionList",
      query: "shop:query:products",
      columns: ["name"],
      rowActions: [action],
    });
    productDetail(r);
  });
}

describe("entityList rowAction kind=navigate", () => {
  test.each([
    [
      "a registered screen",
      [shop(navigate({ screen: "product-edit" }), (r) => custom(r, "product-edit"))],
    ],
    // The runtime resolves bare ids application-wide, e.g. a consumer app's custom editor.
    [
      "a screen in ANOTHER feature",
      [
        shop(navigate({ screen: "product-editor" })),
        defineFeature("app", (r) => custom(r, "product-editor")),
      ],
    ],
    [
      "a cross-feature entityEdit screen with entityId",
      [
        shop(navigate({ screen: "invoice-edit", entityId: "invoiceId" }), () => {}, [
          "name",
          "invoiceId",
        ]),
        billing(),
      ],
    ],
    [
      'a same-feature entityEdit screen without entityId (row["id"] fallback applies)',
      [
        shop(navigate({ screen: "product-edit" }), (r) =>
          r.screen(editScreen("product-edit", "product", ["name"])),
        ),
      ],
    ],
  ])("accepts %s as navigate-target", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test.each([
    [
      "an unknown screen",
      [shop(navigate({ screen: "ghost-screen" }))],
      /rowAction "edit" navigate-target "ghost-screen" does not resolve/,
    ],
    // The same-feature row["id"] fallback never fires across features, so the edit screen
    // would silently open without an entity.
    [
      "a cross-feature entityEdit screen without entityId",
      [shop(navigate({ screen: "invoice-edit" })), billing()],
      /rowAction "edit".*cross-feature to entityEdit screen "invoice-edit".*without an explicit entityId/,
    ],
  ])("rejects %s as navigate-target", (_name, features, message) => {
    expect(() => validateBoot(features)).toThrow(message);
  });
});

describe("entityList rowAction kind=navigate entity-target", () => {
  test.each([
    ["a same-feature detailFor screen", [shop(view({ entity: "product" }), productDetail)]],
    [
      "a cross-feature non-entityEdit detailFor screen",
      [
        shop(view({ entity: "product" })),
        defineFeature("app", (r) => custom(r, "product-detail", "product")),
      ],
    ],
    // Entity-targets always get an id (entityId, else row["id"]), so the cross-feature
    // entityEdit rule of screen-targets must not fire here.
    [
      "a cross-feature entityEdit detailFor screen without entityId",
      [shop(navigate({ entity: "invoice" })), billing("invoice")],
    ],
    [
      "a projectionList entity-target with explicit entityId",
      [projection(view({ entity: "product", entityId: "productId" }))],
    ],
  ])("accepts %s", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test.each([
    [
      "an entity without any detailFor screen",
      shop(view({ entity: "product" })),
      /rowAction "view" navigate-target entity "product" has no screen declaring detailFor: "product"/,
    ],
    [
      "both screen and entity set",
      shop(view({ screen: "product-detail", entity: "product" }) as never, productDetail),
      /rowAction "view" sets both "screen" and "entity"/,
    ],
    [
      "neither screen nor entity set",
      shop(view({}) as never),
      /rowAction "view" sets neither "screen" nor "entity"/,
    ],
    // Projection rows have no guaranteed "id", so the field to read must be named.
    [
      "a projectionList entity-target without explicit entityId",
      projection(view({ entity: "product" })),
      /rowAction "view" navigate-target entity "product" needs an explicit "entityId"/,
    ],
    [
      "a projectionDetail action entity-target without explicit entityId",
      defineFeature("shop", (r) => {
        registerStubQueryHandler(r, "order-detail");
        r.entity(textEntity("product", ["name"]));
        r.screen({
          id: "order-detail",
          type: "projectionDetail",
          query: "shop:query:order-detail",
          layout: { sections: [{ fields: ["total"] }] },
          actions: [navigate({ entity: "product" }, "view-product")],
        });
        productDetail(r);
      }),
      /action "view-product" navigate-target entity "product" needs an explicit "entityId"/,
    ],
  ])("rejects %s", (_name, feature, message) => {
    expect(() => validateBoot([feature])).toThrow(message);
  });
});
