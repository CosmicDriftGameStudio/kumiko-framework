import { describe, expect, test } from "bun:test";
import type { ToolbarAction } from "@cosmicdrift/kumiko-types/screen";
import { booting } from "../../__tests__/boot-fixtures.ts";
import { createEntity, createTextField } from "../../factories.ts";
import {
  customScreen,
  type Loose,
  registerQueries,
  registerWrites,
  screenFrom,
} from "./_screen-fixtures.ts";

type World = { readonly softDelete?: boolean; readonly writes?: readonly string[] };

const shop = (screen: Loose, { softDelete = false, writes = [] }: World = {}) =>
  booting("shop", (r) => {
    const name = createTextField({ personal: false, reason: "test_fixture" });
    r.entity(createEntity({ name: "product", softDelete, fields: { name } }));
    registerWrites(r, "archive", ...writes);
    registerQueries(r, "order-detail", "order-positions");
    r.screen(customScreen("product-form"));
    r.screen(screenFrom(screen));
  });

const list = (rest: Loose, world?: World) =>
  shop(
    { id: "product-list", type: "entityList", entity: "product", columns: ["name"], ...rest },
    world,
  );
const archive = { id: "archive", label: "actions.archive", handler: "shop:write:archive" };
const row = (rest: Loose) => list({ rowActions: [{ ...archive, ...rest }] });
const toolbar = (action: Loose) => list({ toolbarActions: [{ ...archive, ...action }] });
const bulk = (entry: Loose, rowAction: Loose = {}) =>
  list({
    rowActions: [{ ...archive, ...rowAction }],
    bulkActions: [{ id: "archive", rowAction: "archive", ...entry }],
  });

const openAction = (rest: Loose) => ({
  kind: "navigate",
  id: "open",
  label: "actions.open",
  screen: "order-detail",
  ...rest,
});
const detail = (section: Loose) =>
  shop({
    id: "order-detail",
    type: "projectionDetail",
    query: "shop:query:order-detail",
    layout: { sections: [section] },
  });
type Place = "rowActions" | "toolbarActions" | "actions";
const related = (place: Place, action: Loose) =>
  detail({
    kind: "relatedList",
    title: "Positions",
    query: "shop:query:order-positions",
    columns: [{ field: "name" }],
    [place]: [openAction({ ...(place === "rowActions" && { entityId: "id" }), ...action })],
  });

const disabled = { field: "name", eq: "x" };
const disabledReason = "why";
const byField = { confirm: "c", typeToConfirm: { field: "name" } };
const byValue = { confirm: "c", typeToConfirm: { value: "DELETE" } };
const unconfirmed = { typeToConfirm: { value: "DELETE" } };
const confirmTitle = "actions.archive-title";
const trash = { trash: {} };

// Designer-generated schemas reach boot without a type check; the boot rule is their guard.
const _toolbarHasNoRow: ToolbarAction = {
  id: "purge",
  label: "actions.purge",
  handler: "shop:write:purge",
  confirm: "c",
  // @ts-expect-error toolbar actions only accept { value }
  typeToConfirm: { field: "name" },
};

describe("action labels, confirmation, disabledReason and trash", () => {
  test.each<[string, () => void]>([
    ["a plain string label", row({})],
    ["disabledReason with disabled", row({ disabled, disabledReason })],
    [
      "disabledReason with disabled in a section",
      related("rowActions", { disabled, disabledReason }),
    ],
    ["typeToConfirm by field on a row action", row(byField)],
    ["typeToConfirm by field on a section rowAction", related("rowActions", byField)],
    ["typeToConfirm by value on a bulk action", bulk(byValue)],
    ["its own typeToConfirm on a bulk action of a guarded row action", bulk(byValue, byField)],
    ["confirmTitle with confirm", row({ confirmTitle, confirm: "actions.sure" })],
    ["confirmTitle with style danger", row({ confirmTitle, style: "danger" })],
    [
      "trash on a softDelete entity with its restore handler",
      list(trash, { softDelete: true, writes: ["product:restore"] }),
    ],
  ])("accept %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /sets a \{ key, params \} label/,
      row({ label: { key: "actions.archive-named", params: { name: "name" } } }),
    ],
    [/sets disabledReason without disabled/, row({ disabledReason })],
    [
      /typeToConfirm\.field references unknown field "nmae"/,
      row({ confirm: "c", typeToConfirm: { field: "nmae" } }),
    ],
    [/sets typeToConfirm without confirm/, row(unconfirmed)],
    [/sets typeToConfirm without confirm/, bulk(unconfirmed)],
    [
      /sets typeToConfirm without confirm/,
      detail({
        kind: "fields",
        title: "Main",
        fields: [{ field: "name", actions: [openAction(unconfirmed)] }],
      }),
    ],
    [/typeToConfirm: \{ field \} but a toolbar action has no row/, toolbar(byField)],
    [
      /typeToConfirm: \{ field \} but a toolbar action has no row/,
      related("toolbarActions", byField),
    ],
    [/needs typeToConfirm: \{ value \}/, bulk(byField)],
    [
      /would skip the typed confirmation\. Set typeToConfirm: \{ value \} and confirm on the bulk action/,
      bulk({}, byField),
    ],
    [/sets confirmTitle without confirm/, row({ confirmTitle })],
    [/sets confirmTitle without confirm/, toolbar({ confirmTitle })],
    [
      /restore write handler "shop:write:product:restore" is not registered[\s\S]*r\.crud/,
      list(trash, { softDelete: true }),
    ],
    [/has no softDelete[\s\S]*Set softDelete: true/, list(trash)],
    [
      /sets headingFields on a list toolbar/,
      list({
        toolbarActions: [
          openAction({ screen: "product-form", subtitle: "{name}", headingFields: ["name"] }),
        ],
      }),
    ],
  ])("reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });

  test.each<Place>(["rowActions", "toolbarActions", "actions"])(
    "are checked in section %s",
    (place) => {
      expect(related(place, { disabledReason })).toThrow(
        /ction "open" sets disabledReason without disabled/,
      );
      expect(related(place, unconfirmed)).toThrow(/sets typeToConfirm without confirm/);
    },
  );
});
