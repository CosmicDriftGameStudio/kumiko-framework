import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../../define-feature.ts";
import { listQuery, OPEN_TO_ALL, ruleIdsOf } from "./record-guidance-fixtures.ts";

describe("relatedList section guidance", () => {
  function relatedListFeature(
    columns: readonly unknown[],
    rowFields = ["name", "next", "due"],
    sectionExtras: Record<string, unknown> = {},
  ) {
    return defineFeature("shop", (r) => {
      listQuery(r, rowFields);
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
            {
              kind: "relatedList",
              title: "Open",
              query: "shop:query:order:list",
              columns,
              ...sectionExtras,
            },
          ],
        },
      } as never);
    });
  }

  test("a valid hint column in a relatedList boots", () => {
    const feature = relatedListFeature(["name", { field: "next", hint: { detailField: "due" } }]);
    expect(ruleIdsOf([feature])).toEqual([]);
  });

  test("table.summaryRow on a relatedList is list/summary-row-on-related-list", () => {
    const feature = relatedListFeature(["name"], undefined, {
      table: { summaryRow: { query: "shop:query:order:list" } },
    });
    expect(ruleIdsOf([feature])).toContain("list/summary-row-on-related-list");
  });

  test("hint together with a renderer is list/hint-column-renderer", () => {
    const feature = relatedListFeature([{ field: "next", hint: {}, renderer: { format: "date" } }]);
    expect(ruleIdsOf([feature])).toContain("list/hint-column-renderer");
  });

  test("a hint.detailField missing from the section query is query/output-field-missing", () => {
    const feature = relatedListFeature([{ field: "next", hint: { detailField: "ghost" } }]);
    expect(ruleIdsOf([feature])).toContain("query/output-field-missing");
  });

  test("linkParamsField without linkScreenField is list/link-params-without-screen-field", () => {
    const feature = relatedListFeature([{ field: "name", linkParamsField: "due" }]);
    expect(ruleIdsOf([feature])).toContain("list/link-params-without-screen-field");
  });
});

describe("rowAction typeToConfirm.field against the query row", () => {
  function purgeAction(field: string) {
    return {
      id: "purge",
      label: "actions.purge",
      handler: "shop:write:purge",
      confirm: "c",
      typeToConfirm: { field },
    };
  }

  function withPurgeHandler(r: Parameters<Parameters<typeof defineFeature>[1]>[0]) {
    r.writeHandler({
      name: "purge",
      schema: z.object({}),
      handler: async () => ({ isSuccess: true as const, data: {} }),
      access: OPEN_TO_ALL,
    });
  }

  function relatedListFeature(field: string) {
    return defineFeature("shop", (r) => {
      withPurgeHandler(r);
      listQuery(r, ["name"]);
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
            {
              kind: "relatedList",
              title: "Open",
              query: "shop:query:order:list",
              columns: ["name"],
              rowActions: [purgeAction(field)],
            },
          ],
        },
      } as never);
    });
  }

  function projectionListFeature(field: string) {
    return defineFeature("shop", (r) => {
      withPurgeHandler(r);
      listQuery(r, ["name"]);
      r.screen({
        id: "orders",
        type: "projectionList",
        query: "shop:query:order:list",
        columns: ["name"],
        rowActions: [purgeAction(field)],
      } as never);
    });
  }

  test.each([
    ["relatedList", relatedListFeature],
    ["projectionList", projectionListFeature],
  ] as const)("%s: a field of the row boots, an unknown field fails", (_kind, build) => {
    expect(ruleIdsOf([build("name")])).toEqual([]);
    expect(ruleIdsOf([build("ghost")])).toContain("query/output-field-missing");
  });
});
