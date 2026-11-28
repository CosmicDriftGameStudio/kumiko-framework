import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import type { EntityListScreenDefinition } from "../../types/screen.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

function listFeature(
  options: { readonly softDelete?: boolean } & Partial<
    Pick<EntityListScreenDefinition, "rowActions" | "toolbarActions" | "bulkActions" | "trash">
  >,
) {
  const { softDelete = false, ...screenOptions } = options;
  return defineFeature("shop", (r) => {
    r.entity(
      createEntity({
        name: "product",
        softDelete,
        fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
    for (const name of ["archive", "purge"]) {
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
});

describe("entityList trash", () => {
  test("softDelete entity → boots", () => {
    expect(() =>
      validateBoot([listFeature({ softDelete: true, trash: { retentionDays: 30 } })]),
    ).not.toThrow();
  });

  test("entity without softDelete → boot error with fix hint", () => {
    expect(() => validateBoot([listFeature({ trash: {} })])).toThrow(
      /has no softDelete[\s\S]*Set softDelete: true/,
    );
  });
});
