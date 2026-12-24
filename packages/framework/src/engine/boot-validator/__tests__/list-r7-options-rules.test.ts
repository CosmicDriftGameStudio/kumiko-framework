// Boot rules of the list options: reason box, toolbar placement and sort, narrow facets, row link,
// empty state of a named filter and row decoration.
import { describe, expect, test } from "bun:test";
import * as z from "zod";
import {
  booting,
  ruleIdsOf,
  stubQuery,
  stubWrite,
  textEntity,
} from "../../__tests__/boot-fixtures.ts";
import { type Loose, rowsOf, screenFrom } from "./_screen-fixtures.ts";

const LIST_SCHEMA = z.object({
  sort: z.string().optional(),
  sortDirection: z.string().optional(),
  namedFilter: z.string().optional(),
});
type Decoration = Parameters<typeof stubQuery>[1];
const DECORATED = { outputSchema: rowsOf("id", "stage", "tone") };

const shop = (screen: Loose, decoration: Decoration = DECORATED) =>
  booting("shop", (r) => {
    r.entity(textEntity("item", ["name"]));
    const outputSchema = rowsOf("id", "name");
    r.queryHandler(stubQuery("item:rows", { schema: LIST_SCHEMA, outputSchema }));
    r.queryHandler(stubQuery("item:next-due", { result: { name: "Meier" } }));
    const ids = z.object({ ids: z.array(z.string()) });
    r.queryHandler(stubQuery("item:decorate", { schema: ids, ...decoration }));
    r.writeHandler(stubWrite("close", { schema: z.object({ id: z.string() }) }));
    r.screen(screenFrom(screen));
  });
const entityList = (rest: Loose) =>
  shop({ id: "item-list", type: "entityList", entity: "item", columns: ["name"], ...rest });
const projection = (rest: Loose, decoration?: Decoration) =>
  shop(
    {
      id: "item-rows",
      type: "projectionList",
      query: "shop:query:item:rows",
      columns: ["name"],
      defaultSort: { field: "name", dir: "asc" },
      ...rest,
    },
    decoration,
  );

const sortOptions = [{ field: "name", dir: "asc", label: "shop:sort:name" }];
const hinted = (hint: Loose, rest: Loose = {}) =>
  entityList({ columns: [{ field: "name", hint, ...rest }] });
const rowLink = (link: Loose, rest: Loose = {}) => projection({ rowLink: link, ...rest });
const rowClick = {
  kind: "navigate",
  id: "open",
  label: "open",
  screen: "item-rows",
  rowClick: true,
};
const dueFilter = (emptyState: Loose) =>
  projection({
    namedFilters: [{ id: "due", label: "Due", emptyState: { title: "t", ...emptyState } }],
  });
const nextDue = "shop:query:item:next-due";
const rowDecoration = { query: "shop:query:item:decorate" };
const stage = ["name", { field: "stage", label: "shop:column:stage" }];
const rowActions = [
  {
    kind: "writeHandler",
    id: "close",
    label: "shop:action:close",
    handler: "shop:write:close",
    visible: { field: "stage", eq: "open" },
  },
];

type Case = readonly [string, string, () => void];

describe("options of entityList and projectionList", () => {
  test.each<[string, () => void]>([
    [
      "reasonTitleField with reasonField",
      hinted({ reasonField: "name", reasonTitleField: "name" }),
    ],
    [
      "emptyPlaceholder on a plain column",
      entityList({ columns: [{ field: "name", emptyPlaceholder: false }] }),
    ],
    ["createCap with a create button", entityList({ createCap: "tasks" })],
    ["createPlacement with a create button", entityList({ createPlacement: "toolbar" })],
    ["rowLink on fields of the query output", rowLink({ screenField: "name", paramsField: "id" })],
    [
      "an empty state query with a description",
      dueFilter({ description: "d", paramsQuery: nextDue }),
    ],
  ])("accept %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  test.each<Case>([
    [
      "reasonOpenField alone",
      "list/reason-option-without-reason-field",
      hinted({ reasonOpenField: "name" }),
    ],
    [
      "emptyPlaceholder on a hint column",
      "list/hint-column-empty-placeholder",
      hinted({ emptyLabel: "none" }, { emptyPlaceholder: false }),
    ],
    [
      "createCap without a create button",
      "entity-list/create-cap-without-create",
      entityList({ createCap: "tasks", allowCreate: false }),
    ],
    [
      "createPlacement without a create button",
      "entity-list/create-placement-without-create",
      entityList({ createPlacement: "toolbar", allowCreate: false }),
    ],
    [
      "rowLink with an empty screenField",
      "list/guidance-field-empty",
      rowLink({ screenField: "" }),
    ],
    [
      "rowLink with a blank paramsField",
      "list/guidance-field-empty",
      rowLink({ screenField: "name", paramsField: " " }),
    ],
    ["rowLink without a screenField", "list/guidance-field-empty", rowLink({})],
    [
      "rowLink next to a rowClick action",
      "list/row-link-with-row-click-action",
      rowLink({ screenField: "name" }, { rowActions: [rowClick] }),
    ],
    [
      "an empty paramsQuery",
      "list/named-filter-empty-state-params-query-empty",
      dueFilter({ description: "d", paramsQuery: "" }),
    ],
    [
      "an unregistered paramsQuery",
      "query/not-registered",
      dueFilter({ description: "d", paramsQuery: "shop:query:ghost" }),
    ],
    [
      "paramsQuery without a description",
      "list/named-filter-empty-state-params-query-without-description",
      dueFilter({ paramsQuery: nextDue }),
    ],
  ])("reject %s: %s", (_name, rule, boot) => {
    expect(ruleIdsOf(boot)).toContain(rule);
  });

  test.each<[RegExp, () => void]>([
    [
      /rowLink\.screenField references field "nope" which is not present in query/,
      rowLink({ screenField: "nope" }),
    ],
    [
      /rowLink\.paramsField references field "nope" which is not present in query/,
      rowLink({ screenField: "name", paramsField: "nope" }),
    ],
  ])("reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });

  describe.each([
    ["entityList", entityList],
    ["projectionList", projection],
  ] as const)("on both kinds: %s", (_kind, list) => {
    test.each<[string, Loose]>([
      ["no option", {}],
      ["toolbarSort with sortOptions", { toolbarSort: true, sortOptions }],
      ["toolbarActionsPlacement header", { toolbarActionsPlacement: "header" }],
      ["narrowFacets pills", { narrowFacets: "pills" }],
    ])("accepts %s", (_name, rest) => {
      expect(ruleIdsOf(list(rest))).toEqual([]);
    });

    test.each<[string, Loose]>([
      ["entity-list/toolbar-sort-without-sort-options", { toolbarSort: true }],
      ["list/toolbar-actions-placement-without-actions", { toolbarActionsPlacement: "toolbar" }],
      ["list/toolbar-actions-placement-invalid", { toolbarActionsPlacement: "footer" }],
      ["list/narrow-facets-invalid", { narrowFacets: "chips" }],
    ])("rejects %s", (rule, rest) => {
      expect(ruleIdsOf(list(rest))).toContain(rule);
    });
  });
});

describe("rowDecoration", () => {
  const tone = { rowDecoration, rowToneField: "tone" };
  const ghost = { rowDecoration, rowToneField: "ghost" };

  test.each<[string, () => void]>([
    [
      "decoration fields in columns and rowToneField of a projectionList",
      projection({ ...tone, columns: ["name", "tone"] }),
    ],
    // Without an outputSchema there is nothing to check the field against.
    ["any field when the decoration query has no outputSchema", projection(ghost, {})],
    [
      "decoration fields in columns and rowToneField of an entityList",
      entityList({ ...tone, columns: stage }),
    ],
    ["a rowAction visible on a decoration field", entityList({ rowDecoration, rowActions })],
  ])("accepts %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  test.each<Case>([
    ["a field in neither outputSchema", "query/output-field-missing", projection(ghost)],
    [
      "an unregistered query",
      "query/not-registered",
      projection({ rowDecoration: { query: "shop:query:ghost" } }),
    ],
    [
      "an empty query",
      "list/row-decoration-query-empty",
      projection({ rowDecoration: { query: "" } }),
    ],
    [
      "an input schema without ids",
      "list/row-decoration-ids-missing",
      projection({ rowDecoration }, { schema: z.object({ scope: z.string() }) }),
    ],
    [
      "an entityList column without rowDecoration",
      "screen/unknown-field-reference",
      entityList({ columns: stage }),
    ],
    [
      "an entityList column in neither the entity nor the decoration",
      "screen/unknown-field-reference",
      entityList({ rowDecoration, columns: ["name", { field: "ghost" }] }),
    ],
    [
      "a rowAction visible on a decoration field without rowDecoration",
      "screen/action-visible-unknown-field",
      entityList({ rowActions }),
    ],
  ])("rejects %s: %s", (_name, rule, boot) => {
    expect(ruleIdsOf(boot)).toContain(rule);
  });
});
