import { describe, expect, test } from "bun:test";
import { findNonJsonSafePath } from "../app-schema-json-safety.ts";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import { listScreen, stubQuery, textEntity } from "./boot-fixtures.ts";

describe("buildAppSchema: list export opt-out", () => {
  const unsetExportTable = { export: undefined, density: { default: "compact" } } as const;
  const exportListEntity = textEntity("export-listed", ["name"], "export_listed_things");
  const exportListFeatures = {
    projectionList: defineFeature("ledger", (r) => {
      r.queryHandler(stubQuery("schedule:list"));
      r.screen({
        id: "schedule-list",
        type: "projectionList",
        query: "ledger:query:schedule:list",
        columns: ["description"],
        table: unsetExportTable,
      });
    }),
    entityList: defineFeature("ledger", (r) => {
      r.entity(exportListEntity);
      r.screen(listScreen("schedule-list", "export-listed", ["name"], { table: unsetExportTable }));
    }),
  } as const;

  test.each(["projectionList", "entityList"] as const)(
    "%s: `table: { export: undefined }` leaves no undefined behind in the schema",
    (type) => {
      const app = buildAppSchema(createRegistry([exportListFeatures[type]]));
      const screen = app.features[0]?.screens[0];
      if (screen?.type !== type) throw new Error(`expected a ${type} screen`);
      expect(screen.table).toEqual({ density: { default: "compact" } });
      expect(screen.table !== undefined && "export" in screen.table).toBe(false);
      expect(findNonJsonSafePath(app, "schema")).toBeNull();
    },
  );
});
