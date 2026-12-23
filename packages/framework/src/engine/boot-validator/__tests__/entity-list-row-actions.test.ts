import { describe, expect, test } from "bun:test";
import * as z from "zod";
import {
  listScreen,
  stubQuery,
  stubWrite,
  textEntity,
  validateBoot,
} from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { createDerivedField, createEntity, createTextField } from "../../factories.ts";
import type { EntityDefinition } from "../../types/fields.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];
type RowActions = NonNullable<NonNullable<Parameters<typeof listScreen>[3]>["rowActions"]>;

// Feature "shop" with a product list carrying `rowActions`; `setup` adds what they point at.
function shopList(
  rowActions: RowActions,
  setup: (r: Registrar) => void = () => {},
  entity: EntityDefinition = textEntity("product", ["name"]),
) {
  return defineFeature("shop", (r) => {
    r.entity(entity);
    r.screen(listScreen("product-list", "product", ["name"], { rowActions }));
    setup(r);
  });
}

const addEditorScreen = (r: Registrar) => {
  r.screen({ id: "product-editor", type: "custom", renderer: { react: "stub" } });
};

const addArchiveHandler = (r: Registrar) => {
  r.writeHandler(stubWrite("archive", { access: { roles: ["Admin"] }, data: null }));
};

type ArchiveExtra = {
  payload?: { pick: string[] } | { map: Record<string, string> };
  visible?: { field: string; eq: boolean };
};

const pick = (...fields: string[]): ArchiveExtra => ({ payload: { pick: fields } });
const map = (target: string): ArchiveExtra => ({ payload: { map: { target } } });
const visibleOn = (field: string): ArchiveExtra => ({ visible: { field, eq: true } });

const archiveAction = (extra: ArchiveExtra): RowActions => [
  { id: "archive", label: "actions.archive", handler: "shop:write:archive", ...extra },
];

describe("clientAction row actions", () => {
  function listWithClientAction(action: string) {
    return defineFeature("shop", (r) => {
      r.queryHandler(stubQuery("orders"));
      r.screen({
        id: "order-list",
        type: "projectionList",
        query: "shop:query:orders",
        columns: [{ field: "name", label: "shop:col:name" }],
        rowActions: [{ kind: "clientAction", id: "send", label: "shop:action:send", action }],
      });
    });
  }

  test("accepts <feature>:<kebab>", () => {
    expect(() =>
      validateBoot([listWithClientAction("auth-email-password:request-password-reset")]),
    ).not.toThrow();
  });

  test.each(["resetPassword", "shop:", "shop:Reset", "a:b:c", "reset"])(
    "rejects the malformed name %s",
    (name) => {
      expect(() => validateBoot([listWithClientAction(name)])).toThrow(
        /is not a client action name — expected "<feature>:<kebab-name>"/,
      );
    },
  );

  test("projectionDetail header action is checked too", () => {
    const feature = defineFeature("shop", (r) => {
      r.queryHandler(stubQuery("order-detail", { result: { id: "o1" } }));
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order-detail",
        layout: { sections: [{ fields: ["total"] }] },
        actions: [
          { kind: "clientAction", id: "send", label: "shop:action:send", action: "Not Valid" },
        ],
      });
    });
    expect(() => validateBoot([feature])).toThrow(/action "send" action "Not Valid"/);
  });
});

describe("entityList rowAction rowClick", () => {
  function withRowClickActions(count: number) {
    const actions = Array.from({ length: count }, (_, i) => ({
      kind: "navigate" as const,
      id: `open-${i}`,
      label: "actions.edit",
      screen: "product-editor",
      rowClick: true,
    }));
    return shopList(actions, addEditorScreen);
  }

  test("one rowClick navigate action passes boot", () => {
    expect(() => validateBoot([withRowClickActions(1)])).not.toThrow();
  });

  test("more than one rowClick action per list is rejected", () => {
    expect(() => validateBoot([withRowClickActions(2)])).toThrow(
      /at most one may fire on a row-body click/i,
    );
  });
});

describe("entityList rowAction kind=writeHandler handler-QN", () => {
  const deleteVia = (handler: string): RowActions => [
    { id: "delete", label: "actions.delete", handler },
  ];

  test("handler → registered → no throw", () => {
    const feature = shopList(deleteVia("shop:write:delete"), (r) => {
      r.writeHandler(stubWrite("delete", { access: { roles: ["Admin"] }, data: null }));
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("handler → not registered → throws with a clear message", () => {
    expect(() => validateBoot([shopList(deleteVia("shop:write:ghost"))])).toThrow(
      /rowAction "delete" .*handler "shop:write:ghost" is not a registered write-handler/,
    );
  });
});

// Row metadata (id, version) is no entity field but sits on every row; pick ["id", "version"] is the
// optimistic-lock standard (the 0.40 validator rejected it: CrashLoopBackOff in production).
describe("entityList rowAction payload pick", () => {
  const withPick = (...fields: string[]) =>
    shopList(archiveAction(pick(...fields)), addArchiveHandler);

  test("pick with row metadata id + version → no throw (optimistic-lock standard)", () => {
    expect(() => validateBoot([withPick("id", "version")])).not.toThrow();
  });

  test("pick with an entity field → no throw", () => {
    expect(() => validateBoot([withPick("id", "name")])).not.toThrow();
  });

  test("pick with an unknown field → throws with a clear message", () => {
    expect(() => validateBoot([withPick("id", "ghost")])).toThrow(
      /rowAction "archive" payload references unknown field "ghost"/,
    );
  });
});

// Base columns (tenantId, …) exist on every row; soft-delete columns (isDeleted, …) exist only on
// soft-delete entities and must still fail validation when absent.
describe("entityList rowAction row-meta allowlist", () => {
  function withDerived(extra: ArchiveExtra, softDelete: boolean) {
    const entity = createEntity({
      name: "product",
      fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
      softDelete,
      derivedFields: {
        archivable: createDerivedField({
          valueType: "boolean",
          derive: (row) => row["name"] !== "",
        }),
        displayName: createDerivedField({
          valueType: "text",
          sql: { kind: "coalesce", fields: ["name"] },
        }),
      },
    });
    return shopList(archiveAction(extra), addArchiveHandler, entity);
  }

  test.each<[string, ArchiveExtra, boolean]>([
    ["pick with base column tenantId", pick("id", "tenantId"), false],
    ["visible.field on row metadata (version)", visibleOn("version"), false],
    ["visible.field on id (aggregate id is always present)", visibleOn("id"), false],
    ["visible.field on a JS derived field", visibleOn("archivable"), false],
    ["visible.field on a SQL derived field", visibleOn("displayName"), false],
    ["map extractor with base column tenantId", map("tenantId"), false],
    ["softDelete entity: pick isDeleted", pick("id", "isDeleted"), true],
  ])("%s → no throw", (_label, extra, softDelete) => {
    expect(() => validateBoot([withDerived(extra, softDelete)])).not.toThrow();
  });

  test.each<[string, ArchiveExtra, RegExp]>([
    [
      "visible.field on unknown field lists the derived fields as known",
      visibleOn("ghost"),
      /visible\.field references unknown field "ghost"\. Known fields: archivable, displayName, name\./,
    ],
    [
      "payload pick of a derived field (derived values are display-only)",
      pick("id", "archivable"),
      /payload references unknown field "archivable"/,
    ],
    [
      "map extractor with an unknown field",
      map("ghost"),
      /payload references unknown field "ghost"/,
    ],
    [
      "non-softDelete entity: pick isDeleted (column does not exist)",
      pick("id", "isDeleted"),
      /references unknown field "isDeleted"/,
    ],
  ])("%s → throws", (_label, extra, message) => {
    expect(() => validateBoot([withDerived(extra, false)])).toThrow(message);
  });
});

describe("entityList rowAction inMenu", () => {
  function withOpenAction(action: Record<string, unknown>) {
    const open = { kind: "navigate", id: "open", label: "actions.edit", screen: "product-editor" };
    return shopList([{ ...open, ...action }] as never, addEditorScreen);
  }

  test.each([true, false])("inMenu %p on the rowClick action passes boot", (inMenu) => {
    expect(() => validateBoot([withOpenAction({ rowClick: true, inMenu })])).not.toThrow();
  });

  test.each([
    [false, /inMenu: false/],
    [true, /inMenu: true/],
  ])("inMenu %p without rowClick is rejected", (inMenu, message) => {
    expect(() => validateBoot([withOpenAction({ inMenu })])).toThrow(message);
  });
});

describe("entityList drawer rowAction headingFields", () => {
  function withHeadingFields(headingFields: readonly string[]) {
    const drawer: RowActions = [
      { kind: "drawer", id: "note", label: "actions.note", screen: "product-note", headingFields },
    ];
    return shopList(drawer, (r) => {
      r.writeHandler(
        stubWrite("note", {
          schema: z.object({ note: z.string() }),
          access: { roles: ["Admin"] },
          data: null,
        }),
      );
      r.screen({
        id: "product-note",
        type: "actionForm",
        handler: "shop:write:note",
        fields: { note: { type: "text" } },
        layout: { sections: [{ fields: ["note"] }] },
      });
    });
  }

  test("a field the row carries is accepted although the form does not declare it", () => {
    expect(() => validateBoot([withHeadingFields(["name"])])).not.toThrow();
  });

  test("an unknown row field is rejected", () => {
    expect(() => validateBoot([withHeadingFields(["ghost"])])).toThrow(
      /headingFields references unknown field "ghost"/,
    );
  });
});
