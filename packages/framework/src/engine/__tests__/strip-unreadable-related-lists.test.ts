import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import { stripUnreadableRelatedLists } from "../strip-unreadable-related-lists.ts";
import { listScreen, screenOf, stubQuery, stubWrite } from "./boot-fixtures.ts";

const pagedHandler = async () => ({ rows: [], nextCursor: null });

const related = (name: "docs" | "notes") => ({
  kind: "relatedList" as const,
  query: `akte:query:unit:${name}`,
  columns: ["id"],
});

const feature = defineFeature("akte", (r) => {
  r.entity({
    name: "unit",
    fields: { name: { type: "text", allowPlaintext: "test fixture value, not personal data" } },
  });
  r.queryHandler(stubQuery("unit:detail", { result: { id: "1", name: "x", openCount: 1 } }));
  r.queryHandler({
    name: "unit:docs",
    schema: z.object({}),
    handler: pagedHandler,
    access: { roles: ["Admin"] },
  });
  r.queryHandler({
    name: "unit:notes",
    schema: z.object({}),
    handler: pagedHandler,
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });
  r.screen({
    id: "unit-detail",
    type: "projectionDetail",
    query: "akte:query:unit:detail",
    metrics: [
      { field: "openCount", label: "m.docs", navigate: { tab: "docs" } },
      { field: "openCount", label: "m.notes", navigate: { tab: "notes" } },
    ],
    layout: {
      mode: "tabs",
      sections: [
        { id: "main", title: "Main", fields: ["name"] },
        { id: "docs", title: "Docs", ...related("docs") },
        { id: "notes", title: "Notes", ...related("notes") },
      ],
    },
  });
  r.screen(
    listScreen("unit-list", "unit", ["name"], {
      expandableRow: { title: "Docs", ...related("docs") },
    }),
  );
});

const registry = createRegistry([feature]);
const schema = buildAppSchema(registry);
const queryAccess = (qn: string) => registry.getQueryHandler(qn)?.access;

const writeAccess = (qn: string) => registry.getWriteHandler(qn)?.access;

const screensOf = (app: typeof schema) => app.features.flatMap((f) => f.screens);
const detailOf = (app: typeof schema) =>
  screenOf(screensOf(app), "unit-detail", "projectionDetail");

describe("stripUnreadableRelatedLists", () => {
  test("a role that cannot run the section query loses the tab, its metric link and the expandable row", () => {
    const stripped = stripUnreadableRelatedLists(schema, ["User"], queryAccess, writeAccess);

    const detail = detailOf(stripped);
    expect(detail.layout.sections.map((s) => s.id)).toEqual(["main", "notes"]);
    expect(detail.metrics?.map((m) => m.navigate)).toEqual([undefined, { tab: "notes" }]);
    expect(screenOf(screensOf(stripped), "unit-list", "entityList").expandableRow).toBeUndefined();
  });

  test("a role that can run every query gets the same schema reference back", () => {
    expect(stripUnreadableRelatedLists(schema, ["Admin"], queryAccess, writeAccess)).toBe(schema);
  });

  test("an unknown query counts as not runnable", () => {
    const stripped = stripUnreadableRelatedLists(schema, ["Admin"], () => undefined, writeAccess);
    expect(detailOf(stripped).layout.sections.map((s) => s.id)).toEqual(["main"]);
  });

  test("does not mutate the input schema", () => {
    const before = JSON.stringify(schema);
    stripUnreadableRelatedLists(schema, ["User"], queryAccess, writeAccess);
    expect(JSON.stringify(schema)).toBe(before);
  });
});

describe("stripUnreadableRelatedLists, write actions", () => {
  const writing = defineFeature("akte", (r) => {
    r.entity({
      name: "unit",
      fields: { name: { type: "text", allowPlaintext: "test fixture value, not personal data" } },
    });
    r.queryHandler(stubQuery("unit:docs", { access: { roles: ["Admin", "User"] } }));
    r.writeHandler(stubWrite("unit:move", { access: { roles: ["Admin"] }, data: null }));
    r.screen(
      listScreen("unit-list", "unit", ["name"], {
        expandableRow: {
          title: "Docs",
          ...related("docs"),
          arrange: { handler: "akte:write:unit:move" },
        },
      }),
    );
    r.screen({
      id: "unit-move",
      type: "actionForm",
      handler: "akte:write:unit:move",
      fields: { note: { type: "text" } },
      layout: { sections: [{ title: "Move", fields: ["note"] }] },
      successMessage: "m.moved",
      undo: { handler: "akte:write:unit:move", payloadField: "id" },
    });
  });
  const writingRegistry = createRegistry([writing]);
  const app = buildAppSchema(writingRegistry);
  const strip = (role: string) =>
    stripUnreadableRelatedLists(
      app,
      [role],
      (qn) => writingRegistry.getQueryHandler(qn)?.access,
      (qn) => writingRegistry.getWriteHandler(qn)?.access,
    );

  test("a role that cannot run the write keeps the rows but loses arrange and undo", () => {
    const screens = screensOf(strip("User"));
    const list = screenOf(screens, "unit-list", "entityList");
    expect(list.expandableRow?.query).toBe("akte:query:unit:docs");
    expect(list.expandableRow?.arrange).toBeUndefined();
    expect(screenOf(screens, "unit-move", "actionForm").undo).toBeUndefined();
  });

  test("a role that can run the write gets the same schema reference back", () => {
    expect(strip("Admin")).toBe(app);
  });
});
