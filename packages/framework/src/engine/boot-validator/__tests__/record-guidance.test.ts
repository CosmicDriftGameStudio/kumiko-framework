// Boot rules of the guidance in list rows (tone, hint columns, links with params, typed
// confirmation) on every kind of list that shows rows.
import { describe, expect, test } from "bun:test";
import {
  booting,
  ruleIdsOf,
  stubQuery,
  stubWrite,
  textEntity,
} from "../../__tests__/boot-fixtures.ts";
import { type Loose, recordOf, rowsOf, screenFrom } from "./_screen-fixtures.ts";

const query = "shop:query:order:list";
const shop = (screen: Loose) =>
  booting("shop", (r) => {
    r.entity(textEntity("product", ["name"]));
    r.queryHandler(
      stubQuery("order:list", { outputSchema: rowsOf("name", "tone", "hint", "why") }),
    );
    r.queryHandler(stubQuery("order:detail", { outputSchema: recordOf("title") }));
    r.writeHandler(stubWrite("purge"));
    r.screen(screenFrom(screen));
  });

const projectionList = (rest: Loose) =>
  shop({ id: "orders", type: "projectionList", query, columns: ["name"], ...rest });
const listPanel = (rest: Loose) => {
  const panel = { kind: "list", id: "latest", label: "shop:latest", query, columns: ["name"] };
  return shop({ id: "overview", type: "dashboard", panels: [{ ...panel, ...rest }] });
};
const relatedList = (rest: Loose) => {
  const open = { kind: "relatedList", title: "Open", query, columns: ["name"], ...rest };
  return shop({
    id: "order-detail",
    type: "projectionDetail",
    query: "shop:query:order:detail",
    layout: { sections: [{ title: "s", fields: ["title"] }, open] },
  });
};
const entityList = (rest: Loose) =>
  shop({ id: "product-list", type: "entityList", entity: "product", columns: ["name"], ...rest });

const column = (rest: Loose) => ({ columns: [{ field: "hint", ...rest }] });
const typedConfirm = (field: string) => ({
  rowActions: [
    {
      id: "purge",
      label: "actions.purge",
      handler: "shop:write:purge",
      confirm: "c",
      typeToConfirm: { field },
    },
  ],
});

describe.each([
  ["projectionList", projectionList],
  ["dashboard list panel", listPanel],
  ["relatedList", relatedList],
] as const)("row guidance of a %s", (_kind, list) => {
  test.each<[string, Loose]>([
    [
      "a hint column",
      column({ hint: { toneField: "tone", reasonField: "why", detailField: "why" } }),
    ],
    ["a link with params", column({ linkScreenField: "tone", linkParamsField: "name" })],
  ])("accepts %s", (_name, rest) => {
    expect(ruleIdsOf(list(rest))).toEqual([]);
  });

  test.each<[string, string, Loose]>([
    ["an empty rowToneField", "list/guidance-field-empty", { rowToneField: "" }],
    [
      "hint with a renderer",
      "list/hint-column-renderer",
      column({ hint: {}, renderer: { format: "date" } }),
    ],
    ["hint with display", "list/hint-column-display", column({ hint: {}, display: "badge" })],
    [
      "hint with linkScreenField",
      "list/hint-column-link",
      column({ hint: {}, linkScreenField: "why" }),
    ],
    ["hint with badgeDot", "list/hint-column-link", column({ hint: {}, badgeDot: false })],
    [
      "linkParamsField without linkScreenField",
      "list/link-params-without-screen-field",
      column({ linkParamsField: "why" }),
    ],
    [
      "a linkParamsField the query does not return",
      "query/output-field-missing",
      column({ linkScreenField: "tone", linkParamsField: "ghost" }),
    ],
    [
      "a hint.reasonField the query does not return",
      "query/output-field-missing",
      column({ hint: { reasonField: "ghost" } }),
    ],
    [
      "a hint.detailField the query does not return",
      "query/output-field-missing",
      column({ hint: { detailField: "ghost" } }),
    ],
  ])("rejects %s: %s", (_name, rule, rest) => {
    expect(ruleIdsOf(list(rest))).toContain(rule);
  });
});

test("the message names the dashboard list panel", () => {
  const boot = listPanel(column({ hint: {}, display: "badge" }));
  expect(boot).toThrow('(dashboard) list-panel "latest"');
});

test.each([
  ["projectionList", projectionList],
  ["dashboard list panel", listPanel],
] as const)("rowToneField of a %s names a field of the row", (_kind, list) => {
  expect(ruleIdsOf(list({ rowToneField: "tone" }))).toEqual([]);
  expect(ruleIdsOf(list({ rowToneField: "ghost" }))).toContain("query/output-field-missing");
});

test.each([
  ["relatedList", relatedList],
  ["projectionList", projectionList],
] as const)("typeToConfirm.field of a %s names a field of the row", (_kind, list) => {
  expect(ruleIdsOf(list(typedConfirm("name")))).toEqual([]);
  expect(ruleIdsOf(list(typedConfirm("ghost")))).toContain("query/output-field-missing");
});

test("an entityList takes the guidance fields from the entity", () => {
  const hint = (detailField: string) => ({ columns: [{ field: "name", hint: { detailField } }] });
  const unknown = "screen/unknown-field-reference";
  expect(ruleIdsOf(entityList({ rowToneField: "name", ...hint("name") }))).toEqual([]);
  expect(ruleIdsOf(entityList({ rowToneField: "tone" }))).toContain(unknown);
  expect(ruleIdsOf(entityList(hint("ghost")))).toContain(unknown);
});
