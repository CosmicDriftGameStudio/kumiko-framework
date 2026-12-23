import { describe, expect, test } from "bun:test";
import { listScreen, stubWrite, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { registerStubQueryHandler } from "../../__tests__/stub-query-handler.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import type { EntityListScreenDefinition, RowActionWriteHandler } from "../../types/screen.ts";

function listFeature(
  options: { readonly softDelete?: boolean; readonly withRestoreHandler?: boolean } & Partial<
    Pick<EntityListScreenDefinition, "rowActions" | "toolbarActions" | "bulkActions" | "trash">
  >,
) {
  const { softDelete = false, withRestoreHandler = false, ...screenOptions } = options;
  return defineFeature("shop", (r) => {
    r.entity(
      createEntity({
        name: "product",
        softDelete,
        fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
    for (const name of withRestoreHandler
      ? ["archive", "purge", "product:restore"]
      : ["archive", "purge"]) {
      r.writeHandler(stubWrite(name));
    }
    r.screen({
      id: "product-list",
      type: "entityList",
      entity: "product",
      columns: ["name"],
      ...screenOptions,
    });
  });
}

const archive = { id: "archive", label: "actions.archive", handler: "shop:write:archive" } as const;

const listBoot = (options: Parameters<typeof listFeature>[0]) => () =>
  validateBoot([listFeature(options)]);
const rowBoot = (extra: Partial<RowActionWriteHandler>) =>
  listBoot({ rowActions: [{ ...archive, ...extra }] });

describe("row action label ref", () => {
  test("a { key, params } label on a list row action fails boot", () => {
    const label = { key: "actions.archive-named", params: { name: "name" } };
    expect(rowBoot({ label })).toThrow(/sets a \{ key, params \} label/);
  });

  test("a plain string label boots", () => {
    expect(rowBoot({})).not.toThrow();
  });
});

describe("disabledReason", () => {
  test("with disabled → boots", () => {
    const disabled = { field: "name", eq: "x" };
    expect(rowBoot({ disabled, disabledReason: "why" })).not.toThrow();
  });

  test("without disabled → boot error", () => {
    expect(rowBoot({ disabledReason: "why" })).toThrow(/sets disabledReason without disabled/);
  });
});

type ActionPlace = "rowActions" | "toolbarActions" | "actions";
const PLACES: readonly ActionPlace[] = ["rowActions", "toolbarActions", "actions"];
const openAction = (entry: object) => ({
  kind: "navigate",
  id: "open",
  label: "actions.open",
  screen: "order-detail",
  ...entry,
});

const detailScreen = (section: Record<string, unknown>) =>
  ({
    id: "order-detail",
    type: "projectionDetail",
    query: "shop:query:order-detail",
    layout: { sections: [section] },
  }) as never;

const sectionFeature = (place: ActionPlace, entry: object) =>
  defineFeature("shop", (r) => {
    registerStubQueryHandler(r, "order-detail");
    registerStubQueryHandler(r, "order-positions");
    r.screen(
      detailScreen({
        kind: "relatedList",
        title: "Positions",
        query: "shop:query:order-positions",
        columns: [{ field: "name" }],
        [place]: [openAction(entry)],
      }),
    );
  });

describe("disabledReason on section actions", () => {
  test.each(PLACES)("relatedList %s: disabledReason without disabled → boot error", (place) => {
    expect(() => validateBoot([sectionFeature(place, { disabledReason: "why" })])).toThrow(
      /ction "open" sets disabledReason without disabled/,
    );
  });

  test("relatedList rowActions: disabledReason with disabled → boots", () => {
    const entry = { disabled: { field: "name", eq: "x" }, disabledReason: "why" };
    expect(() => validateBoot([sectionFeature("rowActions", entry)])).not.toThrow();
  });
});

describe("typeToConfirm on section actions", () => {
  test.each(PLACES)("relatedList %s: typeToConfirm without confirm → boot error", (place) => {
    expect(() => validateBoot([sectionFeature(place, { typeToConfirm: { value: "x" } })])).toThrow(
      /sets typeToConfirm without confirm/,
    );
  });

  const byField = { confirm: "c", typeToConfirm: { field: "name" } };

  test("relatedList toolbarActions: { field } → boot error", () => {
    expect(() => validateBoot([sectionFeature("toolbarActions", byField)])).toThrow(
      /typeToConfirm: \{ field \} but a toolbar action has no row/,
    );
  });

  test("relatedList rowActions: confirm + { field } → boots", () => {
    expect(() => validateBoot([sectionFeature("rowActions", byField)])).not.toThrow();
  });

  test("field-section action: typeToConfirm without confirm → boot error", () => {
    const actions = [openAction({ typeToConfirm: { value: "x" } })];
    const fieldFeature = defineFeature("shop", (r) => {
      registerStubQueryHandler(r, "order-detail");
      r.screen(
        detailScreen({ kind: "fields", title: "Main", fields: [{ field: "name", actions }] }),
      );
    });
    expect(() => validateBoot([fieldFeature])).toThrow(/sets typeToConfirm without confirm/);
  });
});

describe("typeToConfirm", () => {
  test("row action with confirm and field → boots", () => {
    expect(rowBoot({ confirm: "c", typeToConfirm: { field: "name" } })).not.toThrow();
  });

  test("row action with { field } naming no entity field → boot error", () => {
    expect(rowBoot({ confirm: "c", typeToConfirm: { field: "nmae" } })).toThrow(
      /typeToConfirm\.field references unknown field "nmae"/,
    );
  });

  test("row action without confirm → boot error", () => {
    expect(rowBoot({ typeToConfirm: { value: "x" } })).toThrow(
      /sets typeToConfirm without confirm/,
    );
  });

  test("toolbar action with { field } → boot error", () => {
    expect(() =>
      validateBoot([
        listFeature({
          toolbarActions: [
            {
              id: "purge",
              label: "actions.purge",
              handler: "shop:write:purge",
              confirm: "c",
              // Designer-generated schemas reach boot without a type check; the boot rule is their guard.
              // @ts-expect-error toolbar actions only accept { value }
              typeToConfirm: { field: "name" },
            },
          ],
        }),
      ]),
    ).toThrow(/typeToConfirm: \{ field \} but a toolbar action has no row/);
  });

  const bulkBoot = (entry: object, rowAction: object = archive) =>
    listBoot({
      rowActions: [rowAction],
      bulkActions: [{ id: "archive", rowAction: "archive", ...entry }],
    } as never);
  const typed = { confirm: "c", typeToConfirm: { value: "DELETE" } };

  test("bulk action: value + confirm boots, field or missing confirm fails", () => {
    expect(bulkBoot(typed)).not.toThrow();
    expect(bulkBoot({ confirm: "c", typeToConfirm: { field: "name" } })).toThrow(
      /needs typeToConfirm: \{ value \}/,
    );
    expect(bulkBoot({ typeToConfirm: { value: "DELETE" } })).toThrow(
      /sets typeToConfirm without confirm/,
    );
  });

  test("bulk action on a typeToConfirm row action without its own typeToConfirm → boot error", () => {
    const guarded = { ...archive, confirm: "c", typeToConfirm: { field: "name" } };
    expect(bulkBoot({}, guarded)).toThrow(
      /would skip the typed confirmation\. Set typeToConfirm: \{ value \} and confirm on the bulk action/,
    );
    expect(bulkBoot(typed, guarded)).not.toThrow();
  });
});

describe("entityList trash", () => {
  test("softDelete entity with its restore handler → boots", () => {
    expect(listBoot({ softDelete: true, withRestoreHandler: true, trash: {} })).not.toThrow();
  });

  test("softDelete entity without a restore handler → boot error with fix hint", () => {
    expect(listBoot({ softDelete: true, trash: {} })).toThrow(
      /restore write handler "shop:write:product:restore" is not registered[\s\S]*r\.crud/,
    );
  });

  test("entity without softDelete → boot error with fix hint", () => {
    expect(listBoot({ trash: {} })).toThrow(/has no softDelete[\s\S]*Set softDelete: true/);
  });
});

describe("confirmTitle", () => {
  test("row action: with confirm boots, with style danger boots, bare confirmTitle fails", () => {
    const confirmTitle = "actions.archive-title";
    expect(rowBoot({ confirmTitle, confirm: "actions.sure" })).not.toThrow();
    expect(rowBoot({ confirmTitle, style: "danger" })).not.toThrow();
    expect(rowBoot({ confirmTitle })).toThrow(/sets confirmTitle without confirm/);
  });

  test("toolbar action: bare confirmTitle fails", () => {
    expect(() =>
      validateBoot([
        listFeature({
          toolbarActions: [
            {
              kind: "writeHandler",
              id: "purge",
              label: "actions.purge",
              handler: "shop:write:purge",
              confirmTitle: "actions.purge-title",
            },
          ],
        }),
      ]),
    ).toThrow(/sets confirmTitle without confirm/);
  });
});

describe("headingFields on a list toolbar", () => {
  test("a top-level entityList toolbar drawer action with headingFields fails boot", () => {
    const feature = defineFeature("shop", (r) => {
      r.entity(textEntity("product", ["name"]));
      r.screen({ id: "product-form", type: "custom", renderer: { react: "stub" } });
      r.screen(
        listScreen("product-list", "product", ["name"], {
          toolbarActions: [
            {
              kind: "navigate",
              id: "open-form",
              label: "actions.open",
              screen: "product-form",
              subtitle: "{name}",
              headingFields: ["name"],
            },
          ] as never,
        }),
      );
    });
    expect(() => validateBoot([feature])).toThrow(/sets headingFields on a list toolbar/);
  });
});
