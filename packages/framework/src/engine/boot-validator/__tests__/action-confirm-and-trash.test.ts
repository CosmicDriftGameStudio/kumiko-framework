import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { registerStubQueryHandler } from "../../__tests__/stub-query-handler.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import type { EntityListScreenDefinition } from "../../types/screen.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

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
      r.writeHandler({
        name,
        schema: z.object({}),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
        handler: async () => ({ isSuccess: true as const, data: {} }),
      });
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

describe("row action label ref", () => {
  const refLabel = { key: "actions.archive-named", params: { name: "name" } };

  test("a { key, params } label on a list row action fails boot", () => {
    expect(() =>
      validateBoot([listFeature({ rowActions: [{ ...archive, label: refLabel }] })]),
    ).toThrow(/sets a \{ key, params \} label/);
  });

  test("a plain string label boots", () => {
    expect(() => validateBoot([listFeature({ rowActions: [archive] })])).not.toThrow();
  });
});

describe("disabledReason", () => {
  test("with disabled → boots", () => {
    expect(() =>
      validateBoot([
        listFeature({
          rowActions: [{ ...archive, disabled: { field: "name", eq: "x" }, disabledReason: "why" }],
        }),
      ]),
    ).not.toThrow();
  });

  test("without disabled → boot error", () => {
    expect(() =>
      validateBoot([listFeature({ rowActions: [{ ...archive, disabledReason: "why" }] })]),
    ).toThrow(/sets disabledReason without disabled/);
  });
});

describe("disabledReason on section actions", () => {
  const detailFeature = (
    entry: Record<string, unknown>,
    place: "rowActions" | "toolbarActions" | "actions",
  ) =>
    defineFeature("shop", (r) => {
      registerStubQueryHandler(r, "order-detail");
      registerStubQueryHandler(r, "order-positions");
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order-detail",
        layout: {
          sections: [
            {
              kind: "relatedList",
              title: "Positions",
              query: "shop:query:order-positions",
              columns: [{ field: "name" }],
              [place]: [
                {
                  kind: "navigate",
                  id: "open",
                  label: "actions.open",
                  screen: "order-detail",
                  ...entry,
                },
              ],
            },
          ],
        },
      } as never);
    });

  for (const place of ["rowActions", "toolbarActions", "actions"] as const) {
    test(`relatedList ${place}: disabledReason without disabled → boot error`, () => {
      expect(() => validateBoot([detailFeature({ disabledReason: "why" }, place)])).toThrow(
        /ction "open" sets disabledReason without disabled/,
      );
    });
  }

  test("relatedList rowActions: disabledReason with disabled → boots", () => {
    expect(() =>
      validateBoot([
        detailFeature(
          { disabled: { field: "name", eq: "x" }, disabledReason: "why" },
          "rowActions",
        ),
      ]),
    ).not.toThrow();
  });
});

describe("typeToConfirm on section actions", () => {
  const sectionFeature = (place: "rowActions" | "toolbarActions" | "actions", entry: object) =>
    defineFeature("shop", (r) => {
      registerStubQueryHandler(r, "order-detail");
      registerStubQueryHandler(r, "order-positions");
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order-detail",
        layout: {
          sections: [
            {
              kind: "relatedList",
              title: "Positions",
              query: "shop:query:order-positions",
              columns: [{ field: "name" }],
              [place]: [
                {
                  kind: "navigate",
                  id: "open",
                  label: "actions.open",
                  screen: "order-detail",
                  ...entry,
                },
              ],
            },
          ],
        },
      } as never);
    });

  for (const place of ["rowActions", "toolbarActions", "actions"] as const) {
    test(`relatedList ${place}: typeToConfirm without confirm → boot error`, () => {
      expect(() =>
        validateBoot([sectionFeature(place, { typeToConfirm: { value: "x" } })]),
      ).toThrow(/sets typeToConfirm without confirm/);
    });
  }

  test("relatedList toolbarActions: { field } → boot error", () => {
    expect(() =>
      validateBoot([
        sectionFeature("toolbarActions", { confirm: "c", typeToConfirm: { field: "name" } }),
      ]),
    ).toThrow(/typeToConfirm: \{ field \} but a toolbar action has no row/);
  });

  test("relatedList rowActions: confirm + { field } → boots", () => {
    expect(() =>
      validateBoot([
        sectionFeature("rowActions", { confirm: "c", typeToConfirm: { field: "name" } }),
      ]),
    ).not.toThrow();
  });

  test("field-section action: typeToConfirm without confirm → boot error", () => {
    const fieldFeature = defineFeature("shop", (r) => {
      registerStubQueryHandler(r, "order-detail");
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order-detail",
        layout: {
          sections: [
            {
              kind: "fields",
              title: "Main",
              fields: [
                {
                  field: "name",
                  actions: [
                    {
                      kind: "navigate",
                      id: "open",
                      label: "actions.open",
                      screen: "order-detail",
                      typeToConfirm: { value: "x" },
                    },
                  ],
                },
              ],
            },
          ],
        },
      } as never);
    });
    expect(() => validateBoot([fieldFeature])).toThrow(/sets typeToConfirm without confirm/);
  });
});

describe("typeToConfirm", () => {
  test("row action with confirm and field → boots", () => {
    expect(() =>
      validateBoot([
        listFeature({
          rowActions: [{ ...archive, confirm: "c", typeToConfirm: { field: "name" } }],
        }),
      ]),
    ).not.toThrow();
  });

  test("row action with { field } naming no entity field → boot error", () => {
    expect(() =>
      validateBoot([
        listFeature({
          rowActions: [{ ...archive, confirm: "c", typeToConfirm: { field: "nmae" } }],
        }),
      ]),
    ).toThrow(/typeToConfirm\.field references unknown field "nmae"/);
  });

  test("row action without confirm → boot error", () => {
    expect(() =>
      validateBoot([listFeature({ rowActions: [{ ...archive, typeToConfirm: { value: "x" } }] })]),
    ).toThrow(/sets typeToConfirm without confirm/);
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

  test("bulk action: value + confirm boots, field or missing confirm fails", () => {
    const bulk = (entry: Record<string, unknown>) =>
      listFeature({
        rowActions: [archive],
        bulkActions: [{ id: "archive", rowAction: "archive", ...entry }] as never,
      });
    expect(() =>
      validateBoot([bulk({ confirm: "c", typeToConfirm: { value: "DELETE" } })]),
    ).not.toThrow();
    expect(() => validateBoot([bulk({ confirm: "c", typeToConfirm: { field: "name" } })])).toThrow(
      /needs typeToConfirm: \{ value \}/,
    );
    expect(() => validateBoot([bulk({ typeToConfirm: { value: "DELETE" } })])).toThrow(
      /sets typeToConfirm without confirm/,
    );
  });

  test("bulk action on a typeToConfirm row action without its own typeToConfirm → boot error", () => {
    const guarded = { ...archive, confirm: "c", typeToConfirm: { field: "name" } } as const;
    const bulk = (entry: Record<string, unknown>) =>
      listFeature({
        rowActions: [guarded],
        bulkActions: [{ id: "archive", rowAction: "archive", ...entry }] as never,
      });
    expect(() => validateBoot([bulk({})])).toThrow(
      /would skip the typed confirmation\. Set typeToConfirm: \{ value \} and confirm on the bulk action/,
    );
    expect(() =>
      validateBoot([bulk({ confirm: "c", typeToConfirm: { value: "DELETE" } })]),
    ).not.toThrow();
  });
});

describe("entityList trash", () => {
  test("softDelete entity with its restore handler → boots", () => {
    expect(() =>
      validateBoot([listFeature({ softDelete: true, withRestoreHandler: true, trash: {} })]),
    ).not.toThrow();
  });

  test("softDelete entity without a restore handler → boot error with fix hint", () => {
    expect(() => validateBoot([listFeature({ softDelete: true, trash: {} })])).toThrow(
      /restore write handler "shop:write:product:restore" is not registered[\s\S]*r\.crud/,
    );
  });

  test("entity without softDelete → boot error with fix hint", () => {
    expect(() => validateBoot([listFeature({ trash: {} })])).toThrow(
      /has no softDelete[\s\S]*Set softDelete: true/,
    );
  });
});

describe("confirmTitle", () => {
  test("row action: with confirm boots, with style danger boots, bare confirmTitle fails", () => {
    const withTitle = { ...archive, confirmTitle: "actions.archive-title" };
    expect(() =>
      validateBoot([listFeature({ rowActions: [{ ...withTitle, confirm: "actions.sure" }] })]),
    ).not.toThrow();
    expect(() =>
      validateBoot([listFeature({ rowActions: [{ ...withTitle, style: "danger" }] })]),
    ).not.toThrow();
    expect(() => validateBoot([listFeature({ rowActions: [withTitle] })])).toThrow(
      /sets confirmTitle without confirm/,
    );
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
      r.entity(
        createEntity({
          name: "product",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.screen({ id: "product-form", type: "custom", renderer: { react: "stub" } });
      r.screen({
        id: "product-list",
        type: "entityList",
        entity: "product",
        columns: ["name"],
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
      });
    });
    expect(() => validateBoot([feature])).toThrow(/sets headingFields on a list toolbar/);
  });
});
