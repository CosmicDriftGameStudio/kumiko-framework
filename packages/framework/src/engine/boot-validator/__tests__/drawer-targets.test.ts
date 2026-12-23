import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import {
  booting,
  editScreen,
  listScreen,
  stubQuery,
  stubWrite,
  textEntity,
  validateBoot,
} from "../../__tests__/boot-fixtures.ts";
import { registerStubQueryHandler } from "../../__tests__/stub-query-handler.ts";
import { defineFeature } from "../../define-feature.ts";
import type {
  EntityEditScreenDefinition,
  ProjectionDetailScreenDefinition,
  RowFieldExtractor,
} from "../../types/screen.ts";

const drawer = (screen: string, id = "add-note") => ({
  kind: "drawer" as const,
  id,
  label: "actions.addNote",
  screen,
});

function actionForm(
  r: FeatureRegistrar,
  form: {
    readonly id: string;
    readonly handler: string;
    readonly fields: Record<string, unknown>;
    readonly layoutFields?: readonly string[];
  },
): void {
  const [feature, , name = ""] = form.handler.split(":");
  r.writeHandler(
    stubWrite(name, { schema: z.object({}), access: { roles: ["Admin"] }, data: null }),
  );
  r.screen({
    id: form.id,
    type: "actionForm",
    handler: `${feature}:write:${name}`,
    fields: form.fields as never,
    layout: { sections: [{ fields: [...(form.layoutFields ?? Object.keys(form.fields))] }] },
  });
}

const restockForm = (r: FeatureRegistrar, id = "restock-form", feature = "shop") =>
  actionForm(r, { id, handler: `${feature}:write:restock`, fields: { qty: { type: "number" } } });

const productEdit = (action: EntityEditScreenDefinition["actions"]) =>
  booting("shop", (r) => {
    r.entity(textEntity("product", ["name"]));
    r.screen(editScreen("product-edit", "product", ["name"], { actions: action }));
  });

function orderDetail(screen: Pick<ProjectionDetailScreenDefinition, "layout" | "actions">) {
  return booting("shop", (r) => {
    registerStubQueryHandler(r, "order-detail");
    registerStubQueryHandler(r, "order-positions");
    r.screen({
      id: "order-detail",
      type: "projectionDetail",
      query: "shop:query:order-detail",
      ...screen,
    });
  });
}

const positions = <const TExtra extends object>(extra: TExtra) =>
  ({
    kind: "relatedList",
    title: "Positions",
    query: "shop:query:order-positions",
    columns: [{ field: "name" }],
    ...extra,
  }) as const;

// The list call sites are covered below; these pin that the drawer branch is
// reached (not skipped or mis-nested) at the other RowAction call sites too.
describe("drawer-target reachability at the remaining RowAction call sites", () => {
  test.each([
    [
      'projectionDetail.actions drawer-target unknown (actionLabel "action")',
      orderDetail({
        layout: { sections: [{ fields: ["total"] }] },
        actions: [drawer("ghost-form")],
      }),
      /action "add-note" drawer-target "ghost-form" does not resolve to a registered screen/,
    ],
    [
      'entityEdit.actions drawer-target unknown (actionLabel "action")',
      productEdit([drawer("ghost-form")]),
      /action "add-note" drawer-target "ghost-form" does not resolve to a registered screen/,
    ],
    [
      "entityEdit header action with a malformed clientAction name",
      productEdit([
        { kind: "clientAction", id: "send", label: "actions.send", action: "Not Valid" },
      ]),
      /\(entityEdit\) action "send" action "Not Valid" is not a client action name/,
    ],
    [
      'relatedList rowAction drawer-target unknown (actionLabel "rowAction")',
      orderDetail({ layout: { sections: [positions({ rowActions: [drawer("ghost-form")] })] } }),
      /rowAction "add-note" drawer-target "ghost-form" does not resolve to a registered screen/,
    ],
    [
      "projectionDetail tabs-mode fields section with both groups and actions",
      orderDetail({
        layout: {
          mode: "tabs",
          sections: [
            {
              id: "billing",
              title: "Billing",
              groups: [{ title: "Amounts", fields: ["name"] }],
              actions: [
                { kind: "navigate", id: "edit", label: "actions.edit", screen: "order-detail" },
              ],
            },
            positions({ id: "positions" }),
          ],
        },
      }),
      /section "billing" declares both groups and actions in tabs mode/,
    ],
    [
      "relatedList defaultSort.field that is not a listed column",
      orderDetail({
        layout: {
          sections: [
            positions({
              columns: [{ field: "name", sortable: true }],
              defaultSort: { field: "price", dir: "asc" },
            }),
          ],
        },
      }),
      /defaultSort\.field "price" is not a listed column/,
    ],
    [
      "relatedList defaultSort.field that is not sortable",
      orderDetail({
        layout: { sections: [positions({ defaultSort: { field: "name", dir: "asc" } })] },
      }),
      /defaultSort\.field "name" is not sortable/,
    ],
  ])("rejects %s", (_name, boot, message) => {
    expect(boot).toThrow(message);
  });

  test.each([
    [
      "entityEdit.actions drawer-target pointing at a registered actionForm",
      booting("shop", (r) => {
        r.entity(textEntity("product", ["name"]));
        r.screen(
          editScreen("product-edit", "product", ["name"], { actions: [drawer("note-form")] }),
        );
        actionForm(r, {
          id: "note-form",
          handler: "shop:write:add-note",
          fields: { note: { type: "text" } },
        });
      }),
    ],
    [
      "relatedList defaultSort.field that is sortable",
      orderDetail({
        layout: {
          sections: [
            positions({
              columns: [{ field: "name", sortable: true }],
              defaultSort: { field: "name", dir: "asc" },
            }),
          ],
        },
      }),
    ],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });
});

function productList(
  slot: "toolbarActions" | "rowActions",
  targetId: string,
  setup: (r: FeatureRegistrar) => void = () => {},
) {
  return defineFeature("shop", (r) => {
    r.entity(textEntity("product", ["name"]));
    r.screen(
      listScreen("product-list", "product", ["name"], {
        [slot]: [drawer(targetId, "open-drawer")],
      }),
    );
    setup(r);
  });
}

describe.each([
  [
    "toolbarActions" as const,
    /toolbarAction "open-drawer" drawer-target "ghost-form" does not resolve to a registered screen/,
    /toolbarAction "open-drawer" drawer-target "product-list-2" is a "entityList" screen, not an actionForm/,
  ],
  [
    "rowActions" as const,
    /rowAction "open-drawer" drawer-target "ghost-form" does not resolve to a registered screen/,
    /rowAction "open-drawer" drawer-target "product-list-2" is a "entityList" screen, not an actionForm/,
  ],
])("entityList %s drawer", (slot, unknownTarget, notAnActionForm) => {
  test("accepts a registered actionForm as target", () => {
    const shop = productList(slot, "restock-form", (r) => restockForm(r));
    expect(() => validateBoot([shop])).not.toThrow();
  });

  test("rejects an unknown target", () => {
    expect(() => validateBoot([productList(slot, "ghost-form")])).toThrow(unknownTarget);
  });

  test("rejects a target screen that is not an actionForm", () => {
    const shop = productList(slot, "product-list-2", (r) => {
      r.screen(listScreen("product-list-2", "product", ["name"]));
    });
    expect(() => validateBoot([shop])).toThrow(notAnActionForm);
  });
});

test("entityList toolbarAction drawer resolves same-feature only", () => {
  const consumer = defineFeature("app", (r) => restockForm(r, "restock-form", "app"));
  expect(() => validateBoot([productList("toolbarActions", "restock-form"), consumer])).toThrow(
    /toolbarAction "open-drawer" drawer-target "restock-form" does not resolve to a registered screen in this feature/,
  );
});

// projectionList rowActions run through a different branch of validateScreens
// than entityList's. A params key the target doesn't declare is dropped by the
// renderer, so it has to fail at boot instead.
describe("projectionList rowAction drawer", () => {
  interface Options {
    readonly targetId?: string;
    readonly params?: RowFieldExtractor;
    readonly targetFields?: Record<string, unknown>;
    readonly layoutFields?: readonly string[];
  }

  function bootProjection({ targetId = "restock-form", params, ...target }: Options) {
    return booting("shop", (r) => {
      r.queryHandler(stubQuery("products"));
      r.screen({
        id: "product-projection",
        type: "projectionList",
        query: "shop:query:products",
        columns: ["name"],
        rowActions: [{ ...drawer(targetId, "open-drawer"), ...(params && { params }) }],
      });
      actionForm(r, {
        id: "restock-form",
        handler: "shop:write:restock",
        fields: target.targetFields ?? { qty: { type: "number" } },
        layoutFields: target.layoutFields ?? ["qty"],
      });
    });
  }

  test.each<[string, Options]>([
    ["a registered actionForm as target", {}],
    ["params picking a field the target declares", { params: { pick: ["qty"] } }],
    ["params mapping to a declared target key", { params: { map: { qty: "productQty" } } }],
  ])("accepts %s", (_name, options) => {
    expect(bootProjection(options)).not.toThrow();
  });

  test.each<[string, Options, RegExp]>([
    [
      "an unknown target",
      { targetId: "ghost-form" },
      /rowAction "open-drawer" drawer-target "ghost-form" does not resolve to a registered screen/,
    ],
    [
      "params picking a field the target does not declare",
      { params: { pick: ["nope"] } },
      /rowAction "open-drawer" params prefills "nope", which drawer-target "restock-form" does not declare as a field/,
    ],
    [
      "params mapping to a key the target does not declare",
      { params: { map: { nope: "productQty" } } },
      /params prefills "nope", which drawer-target "restock-form" does not declare/,
    ],
    [
      "params prefilling a sensitive target field",
      {
        params: { pick: ["secret"] },
        targetFields: { secret: { type: "text", sensitive: true } },
        layoutFields: ["secret"],
      },
      /params prefills "secret", which drawer-target "restock-form" marks as sensitive/,
    ],
    [
      "params prefilling a password-format target field",
      {
        params: { pick: ["pw"] },
        targetFields: { pw: { type: "text", format: "password" } },
        layoutFields: ["pw"],
      },
      /params prefills "pw", which drawer-target "restock-form" marks as sensitive/,
    ],
    [
      "params prefilling a declared field the target layout does not render",
      {
        params: { pick: ["hidden"] },
        targetFields: { qty: { type: "number" }, hidden: { type: "text" } },
        layoutFields: ["qty"],
      },
      /params prefills "hidden", which drawer-target "restock-form" does not render/,
    ],
  ])("rejects %s", (_name, options, message) => {
    expect(bootProjection(options)).toThrow(message);
  });
});
