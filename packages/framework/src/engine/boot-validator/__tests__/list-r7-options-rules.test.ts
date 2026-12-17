// Boot rules of the board-gap options: reason box fields, toolbar create placement, toolbar sort.
import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { BootValidationError } from "../boot-rule.ts";

function ruleIdsOf(features: Parameters<typeof validateBootRaw>[0]): readonly string[] {
  try {
    validateBootRaw(withBootValidatorFixture(features));
  } catch (e) {
    if (e instanceof BootValidationError) return e.violations.map((v) => v.ruleId);
    throw e;
  }
  return [];
}

function entityListFeature(screen: Record<string, unknown>) {
  return defineFeature("shop", (r) => {
    r.entity(
      createEntity({
        name: "item",
        fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
    r.screen({
      id: "item-list",
      type: "entityList",
      entity: "item",
      columns: ["name"],
      defaultSort: { field: "name", dir: "asc" },
      ...screen,
    } as never);
  });
}

describe("reason box options", () => {
  test("reasonOpenField and reasonTitleField need reasonField", () => {
    const ids = ruleIdsOf([
      entityListFeature({ columns: [{ field: "name", hint: { reasonOpenField: "name" } }] }),
    ]);
    expect(ids).toContain("list/reason-option-without-reason-field");
    const ok = ruleIdsOf([
      entityListFeature({
        columns: [{ field: "name", hint: { reasonField: "name", reasonTitleField: "name" } }],
      }),
    ]);
    expect(ok).not.toContain("list/reason-option-without-reason-field");
  });
});

function projectionListFeature(screen: Record<string, unknown>) {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "item:rows",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      outputSchema: z.object({
        rows: z.array(z.object({ id: z.string(), name: z.string() })),
        nextCursor: z.string().nullable(),
      }),
    });
    r.screen({
      id: "item-rows",
      type: "projectionList",
      query: "shop:query:item:rows",
      columns: ["name"],
      ...screen,
    } as never);
  });
}

describe("projection list toolbar options", () => {
  test("createCap needs a create button", () => {
    expect(ruleIdsOf([entityListFeature({ createCap: "tasks", allowCreate: false })])).toContain(
      "entity-list/create-cap-without-create",
    );
    expect(ruleIdsOf([entityListFeature({ createCap: "tasks" })])).not.toContain(
      "entity-list/create-cap-without-create",
    );
  });

  test("toolbarSort needs sortOptions", () => {
    expect(ruleIdsOf([projectionListFeature({ toolbarSort: true })])).toContain(
      "entity-list/toolbar-sort-without-sort-options",
    );
    expect(
      ruleIdsOf([
        projectionListFeature({
          toolbarSort: true,
          sortOptions: [{ field: "name", dir: "asc", label: "shop:sort:name" }],
        }),
      ]),
    ).not.toContain("entity-list/toolbar-sort-without-sort-options");
  });

  test("toolbarActionsPlacement toolbar needs toolbarActions", () => {
    expect(ruleIdsOf([projectionListFeature({ toolbarActionsPlacement: "toolbar" })])).toContain(
      "list/toolbar-actions-placement-without-actions",
    );
    expect(() =>
      ruleIdsOf([projectionListFeature({ toolbarActionsPlacement: "header" })]),
    ).not.toThrow();
    expect(ruleIdsOf([projectionListFeature({ toolbarActionsPlacement: "header" })])).toEqual([]);
  });

  test("toolbarActionsPlacement rejects values outside header and toolbar", () => {
    expect(ruleIdsOf([projectionListFeature({ toolbarActionsPlacement: "footer" })])).toContain(
      "list/toolbar-actions-placement-invalid",
    );
  });
});

describe("narrowFacets", () => {
  test("accepts pills and rejects other values on both list kinds", () => {
    expect(ruleIdsOf([projectionListFeature({ narrowFacets: "pills" })])).toEqual([]);
    expect(ruleIdsOf([entityListFeature({ narrowFacets: "pills" })])).toEqual([]);
    expect(ruleIdsOf([projectionListFeature({ narrowFacets: "chips" })])).toContain(
      "list/narrow-facets-invalid",
    );
    expect(ruleIdsOf([entityListFeature({ narrowFacets: "chips" })])).toContain(
      "list/narrow-facets-invalid",
    );
  });
});

describe("entity list toolbar options", () => {
  test("toolbarActionsPlacement needs toolbarActions", () => {
    expect(ruleIdsOf([entityListFeature({ toolbarActionsPlacement: "toolbar" })])).toContain(
      "list/toolbar-actions-placement-without-actions",
    );
    expect(ruleIdsOf([entityListFeature({ toolbarActionsPlacement: "header" })])).toEqual([]);
    expect(ruleIdsOf([entityListFeature({ toolbarActionsPlacement: "footer" })])).toContain(
      "list/toolbar-actions-placement-invalid",
    );
    expect(ruleIdsOf([entityListFeature({})])).toEqual([]);
  });

  test("createPlacement toolbar needs a create button", () => {
    expect(
      ruleIdsOf([entityListFeature({ createPlacement: "toolbar", allowCreate: false })]),
    ).toContain("entity-list/create-placement-without-create");
    expect(ruleIdsOf([entityListFeature({ createPlacement: "toolbar" })])).not.toContain(
      "entity-list/create-placement-without-create",
    );
  });

  test("toolbarSort needs sortOptions", () => {
    expect(ruleIdsOf([entityListFeature({ toolbarSort: true })])).toContain(
      "entity-list/toolbar-sort-without-sort-options",
    );
    expect(
      ruleIdsOf([
        entityListFeature({
          toolbarSort: true,
          sortOptions: [{ field: "name", dir: "asc", label: "shop:sort:name" }],
        }),
      ]),
    ).not.toContain("entity-list/toolbar-sort-without-sort-options");
  });
});

describe("column emptyPlaceholder", () => {
  test("is rejected on a hint column, allowed on a plain column", () => {
    expect(
      ruleIdsOf([
        entityListFeature({
          columns: [{ field: "name", emptyPlaceholder: false, hint: { emptyLabel: "none" } }],
        }),
      ]),
    ).toContain("list/hint-column-empty-placeholder");
    expect(
      ruleIdsOf([entityListFeature({ columns: [{ field: "name", emptyPlaceholder: false }] })]),
    ).toEqual([]);
  });
});

describe("projection list rowLink", () => {
  const withRowLink = (rowLink: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    projectionListFeature({ rowLink, ...extra });

  test("two row fields that exist in the query output boot", () => {
    expect(ruleIdsOf([withRowLink({ screenField: "name", paramsField: "id" })])).toEqual([]);
  });

  test("an empty or missing field name is rejected", () => {
    expect(ruleIdsOf([withRowLink({ screenField: "" })])).toContain("list/guidance-field-empty");
    expect(ruleIdsOf([withRowLink({ screenField: "name", paramsField: " " })])).toContain(
      "list/guidance-field-empty",
    );
    expect(ruleIdsOf([withRowLink({})])).toContain("list/guidance-field-empty");
  });

  test("together with a rowAction marked rowClick it is rejected", () => {
    const rowAction = {
      kind: "navigate",
      id: "open",
      label: "open",
      screen: "item-rows",
      rowClick: true,
    };
    expect(
      ruleIdsOf([withRowLink({ screenField: "name" }, { rowActions: [rowAction] })]),
    ).toContain("list/row-link-with-row-click-action");
  });

  test("a field missing from the query output names the option and the field", () => {
    const boot = (rowLink: Record<string, unknown>) => () =>
      validateBootRaw(withBootValidatorFixture([withRowLink(rowLink)]));
    expect(boot({ screenField: "nope" })).toThrow(
      /rowLink\.screenField references field "nope" which is not present in query/,
    );
    expect(boot({ screenField: "name", paramsField: "nope" })).toThrow(
      /rowLink\.paramsField references field "nope" which is not present in query/,
    );
  });
});
