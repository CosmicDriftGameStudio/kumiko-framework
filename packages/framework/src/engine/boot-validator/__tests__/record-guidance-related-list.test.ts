import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { stubWrite } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { listQuery, OPEN_TO_ALL, ruleIdsOf } from "./record-guidance-fixtures.ts";

function detailWithRelatedList(
  r: Parameters<Parameters<typeof defineFeature>[1]>[0],
  section: Record<string, unknown>,
) {
  r.queryHandler({
    name: "order:detail",
    schema: z.object({}),
    handler: async () => ({}),
    access: OPEN_TO_ALL,
    outputSchema: z.object({ title: z.string() }),
  });
  r.screen({
    id: "order-detail",
    type: "projectionDetail",
    query: "shop:query:order:detail",
    layout: {
      sections: [
        { title: "s", fields: ["title"] },
        { kind: "relatedList", title: "Open", query: "shop:query:order:list", ...section },
      ],
    },
  } as never);
}

describe("relatedList section guidance", () => {
  const relatedList = (section: Record<string, unknown>) =>
    defineFeature("shop", (r) => {
      listQuery(r, ["name", "next", "due"]);
      detailWithRelatedList(r, section);
    });

  test("a valid hint column in a relatedList boots", () => {
    const columns = ["name", { field: "next", hint: { detailField: "due" } }];
    expect(ruleIdsOf([relatedList({ columns })])).toEqual([]);
  });

  test.each<[string, Record<string, unknown>, string]>([
    [
      "table.summaryRow on a relatedList",
      { columns: ["name"], table: { summaryRow: { query: "shop:query:order:list" } } },
      "list/summary-row-on-related-list",
    ],
    [
      "hint together with a renderer",
      { columns: [{ field: "next", hint: {}, renderer: { format: "date" } }] },
      "list/hint-column-renderer",
    ],
    [
      "a hint.detailField missing from the section query",
      { columns: [{ field: "next", hint: { detailField: "ghost" } }] },
      "query/output-field-missing",
    ],
    [
      "linkParamsField without linkScreenField",
      { columns: [{ field: "name", linkParamsField: "due" }] },
      "list/link-params-without-screen-field",
    ],
  ])("%s is rejected", (_name, section, ruleId) => {
    expect(ruleIdsOf([relatedList(section)])).toContain(ruleId);
  });
});

describe("rowAction typeToConfirm.field against the query row", () => {
  const purgeAction = (field: string) => ({
    id: "purge",
    label: "actions.purge",
    handler: "shop:write:purge",
    confirm: "c",
    typeToConfirm: { field },
  });

  const withPurge = (screen: (r: Parameters<typeof listQuery>[0]) => void) =>
    defineFeature("shop", (r) => {
      r.writeHandler(stubWrite("purge", { access: OPEN_TO_ALL }));
      listQuery(r, ["name"]);
      screen(r);
    });

  const relatedListFeature = (field: string) =>
    withPurge((r) => {
      detailWithRelatedList(r, { columns: ["name"], rowActions: [purgeAction(field)] });
    });

  const projectionListFeature = (field: string) =>
    withPurge((r) => {
      r.screen({
        id: "orders",
        type: "projectionList",
        query: "shop:query:order:list",
        columns: ["name"],
        rowActions: [purgeAction(field)],
      } as never);
    });

  test.each([
    ["relatedList", relatedListFeature],
    ["projectionList", projectionListFeature],
  ] as const)("%s: a field of the row boots, an unknown field fails", (_kind, build) => {
    expect(ruleIdsOf([build("name")])).toEqual([]);
    expect(ruleIdsOf([build("ghost")])).toContain("query/output-field-missing");
  });
});
