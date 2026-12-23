// Boot rules of the board-gap options: reason box fields, toolbar create placement, toolbar sort.
import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { textEntity } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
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
    r.entity(textEntity("item", ["name"]));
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

const SORT_OPTIONS = [{ field: "name", dir: "asc", label: "shop:sort:name" }];
const entityIds = (screen: Record<string, unknown>) => ruleIdsOf([entityListFeature(screen)]);
const projectionIds = (screen: Record<string, unknown>) =>
  ruleIdsOf([projectionListFeature(screen)]);

describe("reason box options", () => {
  test("reasonOpenField and reasonTitleField need reasonField", () => {
    const rule = "list/reason-option-without-reason-field";
    const hinted = (hint: Record<string, string>) =>
      entityIds({ columns: [{ field: "name", hint }] });
    expect(hinted({ reasonOpenField: "name" })).toContain(rule);
    expect(hinted({ reasonField: "name", reasonTitleField: "name" })).not.toContain(rule);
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
    const rule = "entity-list/create-cap-without-create";
    expect(entityIds({ createCap: "tasks", allowCreate: false })).toContain(rule);
    expect(entityIds({ createCap: "tasks" })).not.toContain(rule);
  });

  test("toolbarSort needs sortOptions", () => {
    const rule = "entity-list/toolbar-sort-without-sort-options";
    expect(projectionIds({ toolbarSort: true })).toContain(rule);
    expect(projectionIds({ toolbarSort: true, sortOptions: SORT_OPTIONS })).not.toContain(rule);
  });

  test("toolbarActionsPlacement toolbar needs toolbarActions", () => {
    expect(projectionIds({ toolbarActionsPlacement: "toolbar" })).toContain(
      "list/toolbar-actions-placement-without-actions",
    );
    expect(() => projectionIds({ toolbarActionsPlacement: "header" })).not.toThrow();
    expect(projectionIds({ toolbarActionsPlacement: "header" })).toEqual([]);
  });

  test("toolbarActionsPlacement rejects values outside header and toolbar", () => {
    expect(projectionIds({ toolbarActionsPlacement: "footer" })).toContain(
      "list/toolbar-actions-placement-invalid",
    );
  });
});

describe("narrowFacets", () => {
  test("accepts pills and rejects other values on both list kinds", () => {
    expect(projectionIds({ narrowFacets: "pills" })).toEqual([]);
    expect(entityIds({ narrowFacets: "pills" })).toEqual([]);
    expect(projectionIds({ narrowFacets: "chips" })).toContain("list/narrow-facets-invalid");
    expect(entityIds({ narrowFacets: "chips" })).toContain("list/narrow-facets-invalid");
  });
});

describe("entity list toolbar options", () => {
  test("toolbarActionsPlacement needs toolbarActions", () => {
    expect(entityIds({ toolbarActionsPlacement: "toolbar" })).toContain(
      "list/toolbar-actions-placement-without-actions",
    );
    expect(entityIds({ toolbarActionsPlacement: "header" })).toEqual([]);
    expect(entityIds({ toolbarActionsPlacement: "footer" })).toContain(
      "list/toolbar-actions-placement-invalid",
    );
    expect(entityIds({})).toEqual([]);
  });

  test("createPlacement toolbar needs a create button", () => {
    const rule = "entity-list/create-placement-without-create";
    expect(entityIds({ createPlacement: "toolbar", allowCreate: false })).toContain(rule);
    expect(entityIds({ createPlacement: "toolbar" })).not.toContain(rule);
  });

  test("toolbarSort needs sortOptions", () => {
    const rule = "entity-list/toolbar-sort-without-sort-options";
    expect(entityIds({ toolbarSort: true })).toContain(rule);
    expect(entityIds({ toolbarSort: true, sortOptions: SORT_OPTIONS })).not.toContain(rule);
  });
});

describe("column emptyPlaceholder", () => {
  test("is rejected on a hint column, allowed on a plain column", () => {
    const column = (rest: Record<string, unknown>) =>
      entityIds({ columns: [{ field: "name", emptyPlaceholder: false, ...rest }] });
    expect(column({ hint: { emptyLabel: "none" } })).toContain(
      "list/hint-column-empty-placeholder",
    );
    expect(column({})).toEqual([]);
  });
});

describe("projection list rowLink", () => {
  const EMPTY_RULE = "list/guidance-field-empty";
  const withRowLink = (rowLink: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    projectionListFeature({ rowLink, ...extra });

  test("two row fields that exist in the query output boot", () => {
    expect(ruleIdsOf([withRowLink({ screenField: "name", paramsField: "id" })])).toEqual([]);
  });

  test.each<[string, Record<string, string>]>([
    ["empty screenField", { screenField: "" }],
    ["blank paramsField", { screenField: "name", paramsField: " " }],
    ["missing screenField", {}],
  ])("%s is rejected", (_case, rowLink) => {
    expect(ruleIdsOf([withRowLink(rowLink)])).toContain(EMPTY_RULE);
  });

  test("together with a rowAction marked rowClick it is rejected", () => {
    const rowClick = {
      kind: "navigate",
      id: "open",
      label: "open",
      screen: "item-rows",
      rowClick: true,
    };
    const feature = withRowLink({ screenField: "name" }, { rowActions: [rowClick] });
    expect(ruleIdsOf([feature])).toContain("list/row-link-with-row-click-action");
  });

  test.each<[string, Record<string, string>]>([
    ["screenField", { screenField: "nope" }],
    ["paramsField", { screenField: "name", paramsField: "nope" }],
  ])("a %s missing from the query output names the option and the field", (option, rowLink) => {
    expect(() => validateBootRaw(withBootValidatorFixture([withRowLink(rowLink)]))).toThrow(
      new RegExp(`rowLink\\.${option} references field "nope" which is not present in query`),
    );
  });
});
