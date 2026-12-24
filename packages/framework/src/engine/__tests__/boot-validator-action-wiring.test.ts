import { describe, expect, test } from "bun:test";
import { createEntity, createTextField } from "../factories.ts";
import type {
  EditSectionSpec,
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
} from "../types/screen.ts";
import {
  editScreen,
  listScreen,
  projectionDetail,
  projectionList,
  rawBooting,
  stubWrite,
  translate,
} from "./boot-fixtures.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

const product = createEntity({
  name: "product",
  fields: { name: createTextField({ sortable: true, personal: false, reason: "test_fixture" }) },
});

const shop = (...screens: ScreenDefinition[]) =>
  rawBooting("shop", (r) => {
    r.entity(product);
    r.writeHandler(stubWrite("archive", { access: { roles: ["Admin"] }, data: null }));
    for (const name of ["order:detail", "order:list", "order:payments"]) {
      registerStubQueryHandler(r, name);
    }
    r.screen({ id: "overview", type: "custom", renderer: { react: "stub" } });
    for (const screen of screens) r.screen(screen);
    const titles = [...screens.map(({ id }) => id), "overview"].map((id) => `screen:${id}.title`);
    translate(r, "shop:entity:product:field:name", ...titles);
    translate(r, "entity:__projection-detail__:field:total", "actions.archive");
  });

const productList = (rest: Partial<Parameters<typeof listScreen>[3]>) =>
  listScreen("product-list", "product", ["name"], {
    defaultSort: { field: "name", dir: "asc" },
    ...rest,
  });
const orderList = (rest: Parameters<typeof projectionList>[3]) =>
  projectionList("order-list", "shop:query:order:list", ["total"], rest);
const productEdit = (section: EditSectionSpec) =>
  editScreen("product-edit", "product", [], { layout: { sections: [section] } });
const orderDetail = (rest: Partial<ProjectionDetailScreenDefinition> = {}) =>
  projectionDetail("order-detail", "shop:query:order:detail", ["total"], rest);

const archive = (extra: object = {}) =>
  ({
    kind: "writeHandler",
    id: "archive",
    label: "actions.archive",
    handler: "shop:write:archive",
    ...extra,
  }) as const;
const open = (extra: object = {}) =>
  ({ kind: "navigate", id: "open", label: "actions.open", screen: "overview", ...extra }) as const;

describe("validateBoot — actions and renderers are data, never functions", () => {
  // Intentionally ill-typed: a function where the screen schema wants plain data.
  const fn = (() => ({})) as never;
  const payload = { payload: fn };
  const amount = { field: "amount", renderer: fn };
  const name = { field: "name", renderer: fn };

  test.each<[RegExp, ScreenDefinition]>([
    [/rowAction "archive" payload is a function/, productList({ rowActions: [archive(payload)] })],
    [/rowAction "archive" payload is a function/, orderList({ rowActions: [archive(payload)] })],
    [
      /toolbarAction "archive" payload is a function/,
      productList({ toolbarActions: [archive(payload)] }),
    ],
    [/action "archive" payload is a function/, orderDetail({ actions: [archive(payload)] })],
    [
      /rowAction "open" visible is a function/,
      productList({ rowActions: [open({ visible: fn })] }),
    ],
    [/column "name" renderer is a function/, productList({ columns: [name] })],
    [/column "amount" renderer is a function/, orderList({ columns: [amount] })],
    [
      /column "amount" renderer is a function/,
      orderDetail({
        layout: {
          sections: [
            {
              kind: "relatedList",
              title: "Payments",
              query: "shop:query:order:payments",
              columns: [amount],
            },
          ],
        },
      }),
    ],
    [
      /field "name" visible is a function/,
      productEdit({ columns: 1, fields: [{ field: "name", visible: fn }] }),
    ],
    [/field "name" renderer is a function/, productEdit({ columns: 1, fields: [name] })],
    [
      /field "name" renderer is a function/,
      productEdit({ columns: 1, groups: [{ title: "Basis", fields: [name] }] }),
    ],
  ])("%p: rejects %j", (message, screen) => {
    expect(shop(screen)).toThrow(message);
  });

  test.each<[ScreenDefinition]>([
    [productList({ rowActions: [archive({ payload: { pick: ["name"] } })] })],
    [
      productEdit({
        columns: 1,
        fields: [
          { field: "name", visible: { field: "name", ne: "" }, readOnly: false, required: true },
        ],
      }),
    ],
  ])("accepts the declarative form in %j", (screen) => {
    expect(shop(screen)).not.toThrow();
  });
});

describe("validateBoot — row actions of a list", () => {
  test.each<[RegExp, ScreenDefinition]>([
    [
      /rowAction "open" filter references unknown field "nmae"/,
      productList({ rowActions: [open({ filter: { field: "name", valueField: "nmae" } })] }),
    ],
    // List rows ignore redirect.
    [
      /rowAction "archive" sets redirect/,
      productList({ rowActions: [archive({ redirect: "overview" })] }),
    ],
    [
      /rowAction "archive" sets redirect/,
      orderList({ rowActions: [archive({ redirect: "overview" })] }),
    ],
  ])("%p: rejects %j", (message, screen) => {
    expect(shop(screen)).toThrow(message);
  });

  test("a target in a feature that may not be mounted needs optional: true", () => {
    const toMissing = (extra: object) => {
      const filter = { field: "id", valueField: "id" };
      const action = open({ screen: "missing:screen:log", filter, ...extra });
      return shop(productList({ rowActions: [action] }));
    };
    expect(toMissing({ optional: true })).not.toThrow();
    expect(toMissing({})).toThrow(/does not resolve to a registered screen/);
  });
});

type Action = ReturnType<typeof archive>;

describe.each<[string, (action: Action) => ScreenDefinition]>([
  ["projectionDetail header", (action) => orderDetail({ actions: [action] })],
  [
    "projectionDetail section",
    (action) =>
      orderDetail({ layout: { sections: [{ title: "s", fields: ["total"], actions: [action] }] } }),
  ],
  [
    "entityEdit header",
    (action) => editScreen("product-edit", "product", ["name"], { actions: [action] }),
  ],
  [
    "entityEdit section",
    (action) => productEdit({ columns: 1, fields: ["name"], actions: [action] }),
  ],
])("validateBoot — redirect of a record action on the %s", (_site, screenWith) => {
  const redirecting = (redirect: unknown) =>
    shop(
      productList({ rowActions: [open({ id: "view" })] }),
      projectionDetail("order-detail-target", "shop:query:order:detail", ["total"]),
      screenWith(archive({ redirect })),
    );

  test.each([
    [/redirect "ghost-screen" does not resolve to a registered screen/, "ghost-screen"],
    [
      /redirect "ghost-screen" does not resolve to a registered screen/,
      { screen: "ghost-screen", idFrom: "id" },
    ],
    [/redirect\.idFrom is empty or not a string/, { screen: "overview", idFrom: " " }],
    [
      /redirect\.idFrom is set but target screen "product-list" \(entityList\) carries no id/,
      { screen: "product-list", idFrom: "id" },
    ],
    [
      /redirect\.searchParams is only read for actionForm redirects/,
      { screen: "order-detail-target", searchParams: { cmd: "threadId" } },
    ],
  ])("%p: rejects %j", (message, redirect) => {
    expect(redirecting(redirect)).toThrow(message);
  });

  test.each([
    ["overview"],
    [{ screen: "overview", idFrom: "id" }],
    [{ screen: "order-detail-target", idFrom: "id" }],
  ])("accepts %j", (redirect) => {
    expect(redirecting(redirect)).not.toThrow();
  });
});
