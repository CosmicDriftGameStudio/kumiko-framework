import { describe, expect, test } from "bun:test";
import { editScreen, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { validateEntityListScreens } from "../entity-list-screens.ts";
import { type Loose, registerQueries, registerWrites, screenFrom } from "./_screen-fixtures.ts";

const drawer = (screen: string, rest: Loose = {}) => ({
  kind: "drawer",
  id: "open-drawer",
  label: "actions.addNote",
  screen,
  ...rest,
});

const TEXT = { type: "text" };
const restockForm = (feature: string) => ({
  id: "restock-form",
  type: "actionForm",
  handler: `${feature}:write:restock`,
  fields: {
    qty: { type: "number" },
    secret: { ...TEXT, sensitive: true },
    pw: { ...TEXT, format: "password" },
    hidden: TEXT,
  },
  layout: { sections: [{ fields: ["qty", "secret", "pw"] }] },
});
const detail = (id: string, rest: Loose = {}) => ({
  id,
  type: "projectionDetail",
  query: "shop:query:order-detail",
  layout: { sections: [{ fields: ["total"] }] },
  ...rest,
});

/** Boots `screen` in feature "shop" next to an actionForm, a list and a detail as targets. */
const shop = (screen: Loose) => () =>
  validateBoot([
    defineFeature("shop", (r) => {
      r.entity(textEntity("product", ["name"]));
      registerQueries(r, "products", "order-detail", "order-positions");
      registerWrites(r, "restock");
      r.screen(screenFrom(restockForm("shop")));
      r.screen(screenFrom(detail("order-detail")));
      r.screen(screenFrom({ ...entityList, id: "product-list-2" }));
      r.screen(screenFrom(screen));
    }),
    defineFeature("app", (r) => {
      registerWrites(r, "restock");
      r.screen(screenFrom({ ...restockForm("app"), id: "app-form" }));
    }),
  ]);

const entityList = { type: "entityList", entity: "product", columns: ["name"] };
const list = (rest: Loose) => shop({ ...entityList, id: "product-list", ...rest });
const projection = (rest: Loose) =>
  shop({
    id: "product-projection",
    type: "projectionList",
    query: "shop:query:products",
    columns: ["name"],
    ...rest,
  });
const edit = (action: Loose) =>
  shop({
    id: "product-edit",
    type: "entityEdit",
    entity: "product",
    layout: { sections: [{ fields: ["name"] }] },
    actions: [action],
  });
const detailAction = (action: Loose) => shop(detail("shown", { actions: [action] }));
const positions = (rest: Loose) => ({
  kind: "relatedList",
  title: "Positions",
  query: "shop:query:order-positions",
  columns: [{ field: "name" }],
  ...rest,
});
const related = (rest: Loose) => shop(detail("shown", { layout: { sections: [positions(rest)] } }));
const prefill = (params: Loose) => projection({ rowActions: [drawer("restock-form", { params })] });

const sortable = [{ field: "name", sortable: true }];
const byName = { field: "name", dir: "asc" };
const rowClick = { rowClick: true, width: "wide" };

describe("drawer actions", () => {
  test.each<[string, () => void]>([
    ["entityEdit.actions onto an actionForm", edit(drawer("restock-form"))],
    [
      "entityList.toolbarActions onto an actionForm",
      list({ toolbarActions: [drawer("restock-form")] }),
    ],
    ["entityList.rowActions onto an actionForm", list({ rowActions: [drawer("restock-form")] })],
    [
      "projectionList.rowActions onto an actionForm",
      projection({ rowActions: [drawer("restock-form")] }),
    ],
    [
      "a rowAction onto a projectionDetail",
      projection({ rowActions: [drawer("order-detail", rowClick)] }),
    ],
    ["params picking a field the target declares", prefill({ pick: ["qty"] })],
    ["params mapping to a declared target key", prefill({ map: { qty: "productQty" } })],
    [
      "a relatedList sorted by a sortable column",
      related({ columns: sortable, defaultSort: byName }),
    ],
  ])("accept %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  // The drawer branch must be reached at every call site, not skipped or mis-nested. A params key
  // the target does not declare is dropped by the renderer, so it has to fail at boot instead.
  test.each<[RegExp, () => void]>([
    [
      / action "open-drawer" drawer-target "ghost-form" does not resolve to a registered screen/,
      detailAction(drawer("ghost-form")),
    ],
    [
      / action "open-drawer" drawer-target "ghost-form" does not resolve to a registered screen/,
      edit(drawer("ghost-form")),
    ],
    [
      /rowAction "open-drawer" drawer-target "ghost-form" does not resolve to a registered screen/,
      related({ rowActions: [drawer("ghost-form")] }),
    ],
    [
      /rowAction "open-drawer" drawer-target "ghost-form" does not resolve to a registered screen/,
      list({ rowActions: [drawer("ghost-form")] }),
    ],
    [
      /rowAction "open-drawer" drawer-target "ghost-form" does not resolve to a registered screen/,
      projection({ rowActions: [drawer("ghost-form")] }),
    ],
    [
      /toolbarAction "open-drawer" drawer-target "ghost-form" does not resolve to a registered screen/,
      list({ toolbarActions: [drawer("ghost-form")] }),
    ],
    // A form of another feature does not count.
    [
      /toolbarAction "open-drawer" drawer-target "app-form" does not resolve to a registered screen in this feature/,
      list({ toolbarActions: [drawer("app-form")] }),
    ],
    [
      /toolbarAction "open-drawer" drawer-target "product-list-2" is a "entityList" screen, not an actionForm/,
      list({ toolbarActions: [drawer("product-list-2")] }),
    ],
    [
      /rowAction "open-drawer" drawer-target "product-list-2" is a "entityList" screen, not an actionForm/,
      list({ rowActions: [drawer("product-list-2")] }),
    ],
    [
      / action "open-drawer" drawer-target "order-detail" is a "projectionDetail" screen, not an actionForm/,
      detailAction(drawer("order-detail")),
    ],
    // A toolbar has no row id.
    [
      /toolbarAction "open-drawer" drawer-target "order-detail" is a "projectionDetail" screen/,
      projection({ toolbarActions: [drawer("order-detail")] }),
    ],
    [
      /rowAction "open-drawer" params prefills "nope", which drawer-target "restock-form" does not declare as a field/,
      prefill({ pick: ["nope"] }),
    ],
    [
      /params prefills "nope", which drawer-target "restock-form" does not declare/,
      prefill({ map: { nope: "productQty" } }),
    ],
    [
      /params prefills "secret", which drawer-target "restock-form" marks as sensitive/,
      prefill({ pick: ["secret"] }),
    ],
    [
      /params prefills "pw", which drawer-target "restock-form" marks as sensitive/,
      prefill({ pick: ["pw"] }),
    ],
    [
      /params prefills "hidden", which drawer-target "restock-form" does not render/,
      prefill({ pick: ["hidden"] }),
    ],
  ])("reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });

  test.each<[RegExp, () => void]>([
    [
      /\(entityEdit\) action "send" action "Not Valid" is not a client action name/,
      edit({ kind: "clientAction", id: "send", label: "actions.send", action: "Not Valid" }),
    ],
    [
      /section "billing" declares both groups and actions in tabs mode/,
      shop(
        detail("shown", {
          layout: {
            mode: "tabs",
            sections: [
              {
                id: "billing",
                title: "Billing",
                groups: [{ title: "Amounts", fields: ["name"] }],
                actions: [{ kind: "navigate", id: "edit", label: "actions.edit", screen: "shown" }],
              },
              positions({ id: "positions" }),
            ],
          },
        }),
      ),
    ],
    [
      /defaultSort\.field "price" is not a listed column/,
      related({ columns: sortable, defaultSort: { field: "price", dir: "asc" } }),
    ],
    [/defaultSort\.field "name" is not sortable/, related({ defaultSort: byName })],
  ])("their screens reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("entity-list/detail-without-navigate with a drawer detail", () => {
  /** The raw rule: `validateBoot` of the fixtures would add the missing row navigation. */
  const listNextToDetail = (rest: Loose, detailFor?: string) => () =>
    validateEntityListScreens([
      defineFeature("shop", (r) => {
        const name = createTextField({ personal: false, reason: "test_fixture", sortable: true });
        r.entity(createEntity({ name: "product", fields: { name } }));
        r.screen(editScreen("product-edit", "product", ["name"]));
        r.screen(
          screenFrom(detail("product-detail", detailFor === undefined ? {} : { detailFor })),
        );
        const rowActions = [drawer("product-detail", rest)];
        r.screen(
          screenFrom({ ...entityList, id: "product-list", defaultSort: byName, rowActions }),
        );
      }),
    ]);

  test.each<[string, () => void]>([
    ["onto the projectionDetail of the entity", listNextToDetail(rowClick, "product")],
    ["onto a projectionDetail without detailFor", listNextToDetail(rowClick)],
  ])("a rowClick drawer %s satisfies the rule", (_name, check) => {
    expect(check).not.toThrow();
  });

  test.each<[string, () => void]>([
    ["a drawer without rowClick", listNextToDetail({}, "product")],
    ["a drawer onto a projectionDetail of another entity", listNextToDetail(rowClick, "order")],
  ])("%s does not satisfy the rule", (_name, check) => {
    expect(check).toThrow(/detail screen exists/);
  });
});
