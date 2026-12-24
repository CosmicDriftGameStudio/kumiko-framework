import { describe, expect, test } from "bun:test";
import type {
  EntityListExpandableRow,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { createDerivedField, createEntity, createTextField } from "../factories.ts";
import { listScreen, stubWrite, validateBoot } from "./boot-fixtures.ts";

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

const postsQuerySchema = z.object({
  rows: z.array(z.object({ id: z.string(), datum: z.string() })),
  nextCursor: z.string().nullable(),
});

function campaignFeature(
  expandableRow: EntityListExpandableRow,
  screen: Partial<EntityListScreenDefinition> = {},
) {
  return defineFeature("campaigns", (r) => {
    r.entity(
      createEntity({
        name: "campaign",
        fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        derivedFields: {
          launched: createDerivedField({
            valueType: "boolean",
            derive: (row) => row["name"] !== "",
          }),
        },
      }),
    );
    r.queryHandler({
      name: "post:list",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: OPEN_TO_ALL,
      outputSchema: postsQuerySchema,
    });
    r.writeHandler(stubWrite("mark-posted", { access: { roles: ["Admin"] }, data: null }));
    r.screen(listScreen("campaign-list", "campaign", ["name"], { ...screen, expandableRow }));
  });
}

const markPosted = {
  kind: "writeHandler",
  id: "mark-posted",
  label: "Mark posted",
  handler: "campaigns:write:mark-posted",
} as const;

const validRow: EntityListExpandableRow = {
  kind: "relatedList",
  title: "Posts",
  query: "campaigns:query:post:list",
  parentParam: "campaign",
  columns: ["datum"],
  rowActions: [markPosted],
};

const boot = (override: Partial<EntityListExpandableRow>) => () =>
  validateBoot([campaignFeature({ ...validRow, ...override })]);

describe("validateBoot — entityList.expandableRow", () => {
  test.each<[string, Partial<EntityListExpandableRow>]>([
    ["a valid expandableRow", {}],
    [
      "a toolbarAction visible condition on a derived field of the host entity",
      { toolbarActions: [{ ...markPosted, visible: { field: "launched", eq: true } }] },
    ],
    ["an entity that resolves to a registered entity", { entity: "campaign" }],
  ])("%s boots", (_name, override) => {
    expect(boot(override)).not.toThrow();
  });

  test.each<[string, Partial<EntityListExpandableRow>, RegExp]>([
    [
      "a dead query QN",
      { query: "campaigns:query:post:ghost" },
      /expandableRow "Posts" query "campaigns:query:post:ghost" is not a registered/,
    ],
    [
      "a column missing from the sub-list query's row shape",
      { columns: ["ghost-column"] },
      /expandableRow "Posts" column "ghost-column" is not present in query "campaigns:query:post:list"'s outputSchema/,
    ],
    [
      "a rowAction handler that is not registered",
      { rowActions: [{ ...markPosted, handler: "campaigns:write:ghost" }] },
      /expandableRow "Posts" rowAction "mark-posted" handler "campaigns:write:ghost"/,
    ],
    [
      "an entity navigate target without entityId (sub-list rows are query rows)",
      { rowActions: [{ kind: "navigate", id: "open", label: "Open", entity: "campaign" }] },
      /entityList expandableRow\) rowAction "open" navigate-target entity "campaign"/,
    ],
    [
      "parentFilter together with parentParam",
      { parentFilter: { field: "campaign" }, parentParam: "campaign" },
      /expandableRow "Posts": declares both parentFilter and parentParam/,
    ],
    [
      "a function column renderer",
      // kumiko-lint-ignore as-cast intentional type violation under test
      { columns: [{ field: "datum", renderer: ((v: unknown) => String(v)) as never }] },
      /column "datum" renderer is a function/,
    ],
    [
      "a toolbarAction visible condition on a field the host entity lacks",
      { toolbarActions: [{ ...markPosted, visible: { field: "ghost", eq: "x" } }] },
      /toolbarAction "mark-posted".*"ghost"/,
    ],
    [
      "an entity that is not registered",
      { entity: "ghost" },
      /expandableRow "Posts" entity targets entity "ghost"/,
    ],
  ])("%s throws", (_name, override, message) => {
    expect(boot(override)).toThrow(message);
  });
});

describe("validateBoot — entityList.expandableRow.arrange", () => {
  const arrange = { handler: "campaigns:write:mark-posted" };
  const bootArrange =
    (handler: string, screen: Partial<EntityListScreenDefinition> = {}) =>
    () =>
      validateBoot([campaignFeature({ ...validRow, arrange: { handler } }, screen)]);

  test("a registered write handler boots", () => {
    expect(bootArrange(arrange.handler)).not.toThrow();
  });

  test("an unregistered handler throws", () => {
    expect(bootArrange("campaigns:write:ghost")).toThrow(
      /expandableRow\.arrange handler "campaigns:write:ghost" is not a registered write-handler/,
    );
  });

  test('pagination "pages" throws', () => {
    expect(bootArrange(arrange.handler, { pagination: "pages" })).toThrow(
      /sets expandableRow\.arrange with pagination "pages"/,
    );
  });
});
