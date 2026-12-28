import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { pagedListSchema } from "../paged-list.ts";
import { appSchemaOf, featureOf } from "./_schema-fixtures.ts";
import { projectionList, screenOf, stubQuery } from "./boot-fixtures.ts";

const SORTABLE = ["name"] as const;

describe("projectionList search box follows pagedListSchema", () => {
  test.each([
    ["without search", pagedListSchema(SORTABLE), false],
    ["searchable", pagedListSchema(SORTABLE, { searchable: true }), true],
    ["searchable and extended", pagedListSchema(SORTABLE, { searchable: true }).extend({}), true],
  ])("%s", (_name, schema, searchable) => {
    const app = appSchemaOf([
      defineFeature("ledger", (r) => {
        r.queryHandler(stubQuery("entry:list", { schema }));
        r.screen(projectionList("entry-list", "ledger:query:entry:list", ["name"]));
      }),
    ]);
    const list = screenOf(featureOf(app, "ledger").screens, "entry-list", "projectionList");
    expect(list.searchable).toBe(searchable);
  });
});
