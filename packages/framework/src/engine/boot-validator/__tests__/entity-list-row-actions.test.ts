import { describe, expect, test } from "bun:test";
import { validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { createDerivedField, createEntity, createTextField } from "../../factories.ts";
import {
  customScreen,
  customScreenFeature,
  type Loose,
  registerQueries,
  registerWrites,
  screenFrom,
} from "./_screen-fixtures.ts";

const product = (softDelete: boolean) =>
  createEntity({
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

/** Boots `screen` in feature "shop" next to everything the actions may point at. */
const shop = (screen: Loose, softDelete = false) => {
  const feature = defineFeature("shop", (r) => {
    r.entity(product(softDelete));
    registerWrites(r, "archive", "note");
    registerQueries(r, "orders", "product:export", "product:download");
    r.screen(customScreen("product-editor"));
    r.screen({
      id: "product-note",
      type: "actionForm",
      handler: "shop:write:note",
      fields: { note: { type: "text" } },
      layout: { sections: [{ fields: ["note"] }] },
    });
    r.screen(screenFrom(screen));
  });
  return () => validateBoot([feature, customScreenFeature("app", "app-editor")]);
};
const list = (rest: Loose, softDelete = false) =>
  shop(
    { id: "product-list", type: "entityList", entity: "product", columns: ["name"], ...rest },
    softDelete,
  );
const projection = (rest: Loose) =>
  shop({
    id: "order-list",
    type: "projectionList",
    query: "shop:query:orders",
    columns: ["name"],
    ...rest,
  });
const row = (...rowActions: Loose[]) => list({ rowActions });
const toolbar = (action: Loose) => list({ toolbarActions: [action] });

const write = (handler: string, rest: Loose = {}) => ({
  kind: "writeHandler",
  id: "archive",
  label: "actions.archive",
  handler,
  ...rest,
});
const archive = (rest: Loose, softDelete = false) =>
  list({ rowActions: [write("shop:write:archive", rest)] }, softDelete);
const pick = (...fields: string[]) => ({ payload: { pick: fields } });
const map = (target: string) => ({ payload: { map: { target } } });
const visibleOn = (field: string) => ({ visible: { field, eq: true } });
const navigate = (rest: Loose) => ({
  kind: "navigate",
  id: "open",
  label: "actions.edit",
  screen: "product-editor",
  ...rest,
});
const rowClick = navigate({ rowClick: true });
const clientAction = (action: string) => ({
  kind: "clientAction",
  id: "send",
  label: "shop:action:send",
  action,
});
const note = (...headingFields: string[]) => ({
  kind: "drawer",
  id: "note",
  label: "actions.note",
  screen: "product-note",
  headingFields,
});
const exportCsv = (query: string) => ({
  toolbarActions: [{ kind: "exportCsv", id: "export", label: "actions.export", query }],
});
const download = (query: string, rest: Loose = {}) => ({
  rowActions: [{ kind: "download", id: "fetch", label: "shop.fetch", query, ...rest }],
});

describe("list actions", () => {
  test.each<[string, () => void]>([
    [
      "a clientAction named <feature>:<kebab>",
      projection({ rowActions: [clientAction("auth-email-password:request-password-reset")] }),
    ],
    ["one rowClick action", row(rowClick)],
    ["inMenu true on the rowClick action", row({ ...rowClick, inMenu: true })],
    ["inMenu false on the rowClick action", row({ ...rowClick, inMenu: false })],
    ["a row action on a registered write handler", archive({})],
    ["a toolbar action on a registered write handler", toolbar(write("shop:write:archive"))],
    ["a toolbar navigate to a screen of the feature", toolbar(navigate({}))],
    [
      "a toolbar navigate to a screen of ANOTHER feature",
      toolbar(navigate({ screen: "app-editor" })),
    ],
    ["exportCsv on an entityList", list(exportCsv("shop:query:product:export"))],
    ["exportCsv on a projectionList", projection(exportCsv("shop:query:product:export"))],
    ["a download on a registered query", projection(download("shop:query:product:download"))],
    [
      "a download payload of an entity field",
      list(download("shop:query:product:download", pick("name"))),
    ],
    // The form behind the drawer does not declare the field; the row carries it.
    ["drawer headingFields naming a row field", row(note("name"))],
    // Row metadata (id, version, tenantId) is no entity field but sits on every row; pick
    // ["id", "version"] is the optimistic-lock standard (0.40 rejected it: CrashLoopBackOff).
    ["pick of the row metadata id + version", archive(pick("id", "version"))],
    ["pick of the base column tenantId", archive(pick("id", "tenantId"))],
    ["pick of an entity field", archive(pick("id", "name"))],
    ["map from the base column tenantId", archive(map("tenantId"))],
    ["pick isDeleted on a softDelete entity", archive(pick("id", "isDeleted"), true)],
    ["visible on row metadata (version)", archive(visibleOn("version"))],
    ["visible on the aggregate id", archive(visibleOn("id"))],
    ["visible on a JS derived field", archive(visibleOn("archivable"))],
    ["visible on a SQL derived field", archive(visibleOn("displayName"))],
  ])("accept %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [/at most one may fire on a row-body click/i, row(rowClick, { ...rowClick, id: "open-2" })],
    [/inMenu: false/, row(navigate({ inMenu: false }))],
    [/inMenu: true/, row(navigate({ inMenu: true }))],
    [
      /rowAction "archive" .*handler "shop:write:ghost" is not a registered write-handler/,
      row(write("shop:write:ghost")),
    ],
    [
      /toolbarAction "archive" .*handler "shop:write:ghost" is not a registered write-handler/,
      toolbar(write("shop:write:ghost")),
    ],
    [
      /toolbarAction "open" navigate-target "ghost-form" does not resolve/,
      toolbar(navigate({ screen: "ghost-form" })),
    ],
    [/exportCsv.*query "shop:query:ghost"/, list(exportCsv("shop:query:ghost"))],
    [/exportCsv.*query "shop:query:ghost"/, projection(exportCsv("shop:query:ghost"))],
    [
      /rowAction "fetch" download.*not a registered query-handler/s,
      projection(download("shop:query:ghost")),
    ],
    [/"ghost"/, list(download("shop:query:product:download", pick("ghost")))],
    [/headingFields references unknown field "ghost"/, row(note("ghost"))],
    [/rowAction "archive" payload references unknown field "ghost"/, archive(pick("id", "ghost"))],
    [/payload references unknown field "ghost"/, archive(map("ghost"))],
    // Derived values are display-only.
    [/payload references unknown field "archivable"/, archive(pick("id", "archivable"))],
    // Without softDelete the column does not exist.
    [/references unknown field "isDeleted"/, archive(pick("id", "isDeleted"))],
    [
      /visible\.field references unknown field "ghost"\. Known fields: archivable, displayName, name\./,
      archive(visibleOn("ghost")),
    ],
    [
      /action "send" action "Not Valid"/,
      shop({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:orders",
        layout: { sections: [{ fields: ["total"] }] },
        actions: [clientAction("Not Valid")],
      }),
    ],
  ])("reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });

  test.each(["resetPassword", "shop:", "shop:Reset", "a:b:c", "reset"])(
    "reject the malformed clientAction name %s",
    (name) => {
      expect(projection({ rowActions: [clientAction(name)] })).toThrow(
        /is not a client action name — expected "<feature>:<kebab-name>"/,
      );
    },
  );
});
