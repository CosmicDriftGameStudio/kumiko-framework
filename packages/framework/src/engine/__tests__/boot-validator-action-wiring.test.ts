import { describe, expect, test } from "bun:test";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import type {
  EditSectionSpec,
  EntityEditScreenDefinition,
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
} from "../types/screen.ts";
import {
  listScreen,
  projectionDetail,
  projectionList,
  stubWrite,
  textEntity,
} from "./boot-fixtures.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

type ScreenWith<T> = (action: ReturnType<typeof archive>) => T;

const product = textEntity("product", ["name"]);
const sortableProduct = createEntity({
  name: "product",
  fields: { name: createTextField({ sortable: true, personal: false, reason: "test_fixture" }) },
});
const BY_NAME = { field: "name", dir: "asc" } as const;

// Intentionally ill-typed: a function where the screen schema wants plain data.
const functionValue = (impl: (input: unknown) => unknown) => impl as never;

const productList = (rest: Parameters<typeof listScreen>[3]) =>
  listScreen("product-list", "product", ["name"], rest);
const productEdit = (sections: EditSectionSpec[]): EntityEditScreenDefinition => ({
  id: "product-edit",
  type: "entityEdit",
  entity: "product",
  layout: { sections },
});
const editField = (spec: object) =>
  productEdit([{ columns: 1, fields: [{ field: "name", ...spec }] }]);
const orderDetail = (rest: Partial<ProjectionDetailScreenDefinition> = {}) =>
  projectionDetail("order-detail", "shop:query:order:detail", ["total"], rest);

const sync = (extra: object = {}) =>
  ({
    kind: "writeHandler",
    id: "sync",
    label: "actions.sync",
    handler: "shop:write:sync",
    ...extra,
  }) as const;
const archive = (extra: object = {}) =>
  ({
    kind: "writeHandler",
    id: "archive",
    label: "actions.archive",
    handler: "shop:write:archive",
    ...extra,
  }) as const;

function shopFeature(screens: ScreenDefinition[], entity: typeof product = product) {
  return defineFeature("shop", (r) => {
    r.entity(entity);
    const keys = [
      "screen:product-list.title",
      "screen:product-edit.title",
      "screen:overview.title",
      "shop:entity:product:field:name",
    ];
    r.translations({ keys: Object.fromEntries(keys.map((key) => [key, { de: key, en: key }])) });
    r.writeHandler(stubWrite("sync", { access: { roles: ["Admin"] }, data: null }));
    r.writeHandler(stubWrite("archive", { access: { roles: ["Admin"] }, data: null }));
    for (const name of ["order:detail", "order:list", "order:payments", "sales"]) {
      registerStubQueryHandler(r, name);
    }
    r.screen({ id: "overview", type: "custom", renderer: { react: "stub" } });
    for (const screen of screens) r.screen(screen);
  });
}

function bootError(screens: ScreenDefinition[]): string {
  try {
    validateBoot([shopFeature(screens)]);
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

describe("validateBoot — action wiring (no function values)", () => {
  test.each<[string, ScreenDefinition, RegExp]>([
    [
      "entityList rowAction payload as function",
      productList({ rowActions: [sync({ payload: functionValue((row) => ({ id: row })) })] }),
      /rowAction "sync" payload is a function/,
    ],
    [
      "entityList rowAction visible as function",
      productList({
        rowActions: [
          {
            kind: "navigate",
            id: "edit",
            label: "actions.edit",
            screen: "product-list",
            visible: functionValue(() => true),
          },
        ],
      }),
      /rowAction "edit" visible is a function/,
    ],
    [
      "entityList rowAction filter naming an unknown row field",
      productList({
        rowActions: [
          {
            kind: "navigate",
            id: "open",
            label: "actions.open",
            screen: "product-list",
            filter: { field: "name", valueField: "nmae" },
          },
        ],
      }),
      /rowAction "open" filter references unknown field "nmae"/,
    ],
    [
      "toolbarAction payload as function",
      productList({ toolbarActions: [sync({ payload: functionValue(() => ({})) })] }),
      /toolbarAction "sync" payload is a function/,
    ],
    [
      "projectionDetail action payload as function",
      orderDetail({
        actions: [archive({ payload: functionValue((row) => ({ id: row })) })],
      }),
      /action "archive" payload is a function/,
    ],
    [
      "entityList rowAction with redirect (ignored on list rows)",
      productList({ rowActions: [archive({ redirect: "overview" })] }),
      /rowAction "archive" sets redirect/,
    ],
    [
      "projectionList rowAction with redirect (ignored on list rows)",
      projectionList("order-list", "shop:query:order:list", ["total"], {
        rowActions: [archive({ redirect: "overview" })],
      }),
      /rowAction "archive" sets redirect/,
    ],
    [
      "entityList column renderer as function",
      listScreen("product-list", "product", [{ field: "name", renderer: functionValue(String) }]),
      /column "name" renderer is a function/,
    ],
    [
      "entityEdit field visible as function",
      editField({ visible: functionValue(() => true) }),
      /field "name" visible is a function/,
    ],
    [
      "entityEdit field renderer as function",
      editField({ renderer: functionValue(String) }),
      /field "name" renderer is a function/,
    ],
    [
      "entityEdit field renderer as function inside groups",
      productEdit([
        {
          columns: 1,
          groups: [
            { title: "Basis", fields: [{ field: "name", renderer: functionValue(String) }] },
          ],
        },
      ]),
      /field "name" renderer is a function/,
    ],
    [
      "projectionList column renderer as function",
      projectionList("sales-list", "shop:query:sales", [
        { field: "amount", renderer: functionValue(String) },
      ]),
      /column "amount" renderer is a function/,
    ],
    [
      "projectionDetail relatedList column renderer as function",
      orderDetail({
        layout: {
          sections: [
            {
              kind: "relatedList",
              title: "Payments",
              query: "shop:query:order:payments",
              columns: [{ field: "amount", renderer: functionValue(String) }],
            },
          ],
        },
      }),
      /column "amount" renderer is a function/,
    ],
    [
      "projectionList rowAction payload as function",
      projectionList("sales-list", "shop:query:sales", ["amount"], {
        rowActions: [sync({ payload: functionValue(() => ({})) })],
      }),
      /rowAction "sync" payload is a function/,
    ],
  ])("%s → Throw", (_name, screen, message) => {
    expect(() => validateBoot([shopFeature([screen])])).toThrow(message);
  });

  test("rowAction writeHandler payload as declarative pick → does not throw", () => {
    const screen = productList({
      defaultSort: BY_NAME,
      rowActions: [sync({ payload: { pick: ["name"] } })],
    });
    expect(() => validateBoot([shopFeature([screen], sortableProduct)])).not.toThrow();
  });

  test("entityEdit field with declarative visible/readOnly/required → does not throw", () => {
    const screen = editField({
      visible: { field: "name", ne: "" },
      readOnly: false,
      required: true,
    });
    expect(() => validateBoot([shopFeature([screen])])).not.toThrow();
  });

  describe("navigate row action to a screen of a feature that may not be mounted", () => {
    function boot(extra: { optional?: true }) {
      const screen = productList({
        defaultSort: BY_NAME,
        rowActions: [
          {
            kind: "navigate",
            id: "log",
            label: "actions.log",
            screen: "missing:screen:log",
            filter: { field: "id", valueField: "id" },
            ...extra,
          },
        ],
      });
      return () => validateBoot([shopFeature([screen], sortableProduct)]);
    }

    test("optional without a mounted target boots", () => {
      expect(boot({ optional: true })).not.toThrow();
    });

    test("without optional a missing target fails boot", () => {
      expect(boot({})).toThrow(/does not resolve to a registered screen/);
    });
  });
});

type Redirect = string | { screen: string; idFrom?: string; searchParams?: Record<string, string> };

describe.each<[string, ScreenWith<ScreenDefinition>]>([
  ["projectionDetail header", (action) => orderDetail({ actions: [action] })],
  [
    "projectionDetail section",
    (action) =>
      orderDetail({ layout: { sections: [{ title: "s", fields: ["total"], actions: [action] }] } }),
  ],
  [
    "entityEdit header",
    (action) => ({ ...productEdit([{ columns: 1, fields: ["name"] }]), actions: [action] }),
  ],
  [
    "entityEdit section",
    (action) => productEdit([{ columns: 1, fields: ["name"], actions: [action] }]),
  ],
])("validateBoot — record action redirect on %s", (_site, screenWith) => {
  const screens = (redirect: Redirect): ScreenDefinition[] => [
    listScreen("product-list", "product", [{ field: "name" }]),
    projectionDetail("order-detail-target", "shop:query:order:detail", ["total"]),
    screenWith(archive({ redirect })),
  ];

  test.each<[string, Redirect, RegExp]>([
    [
      "string redirect to an unknown screen",
      "ghost-screen",
      /redirect "ghost-screen" does not resolve to a registered screen/,
    ],
    [
      "object-form redirect to an unknown screen",
      { screen: "ghost-screen", idFrom: "id" },
      /redirect "ghost-screen" does not resolve to a registered screen/,
    ],
    [
      "object-form redirect with empty idFrom",
      { screen: "overview", idFrom: " " },
      /redirect\.idFrom is empty or not a string/,
    ],
    [
      "idFrom to a screen that carries no id",
      { screen: "product-list", idFrom: "id" },
      /redirect\.idFrom is set but target screen "product-list" \(entityList\) carries no id/,
    ],
    [
      "redirect searchParams on a record action",
      { screen: "order-detail-target", searchParams: { cmd: "threadId" } },
      /redirect\.searchParams is only read for actionForm redirects/,
    ],
  ])("%s → Throw", (_name, redirect, message) => {
    expect(() => validateBoot([shopFeature(screens(redirect))])).toThrow(message);
  });

  test.each<[string, Redirect, RegExp]>([
    [
      "idFrom to a custom screen → no idFrom throw",
      { screen: "overview", idFrom: "id" },
      /idFrom is set but target screen/,
    ],
    [
      "object-form redirect to a registered screen does not trip the redirect check",
      { screen: "order-detail-target", idFrom: "id" },
      /redirect/,
    ],
    [
      "string redirect to a registered screen does not trip the redirect check",
      "overview",
      /redirect/,
    ],
  ])("%s", (_name, redirect, forbidden) => {
    expect(bootError(screens(redirect))).not.toMatch(forbidden);
  });
});
