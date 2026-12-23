import { describe, expect, test } from "bun:test";
import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import { stripDisabledFeaturesFromAppSchema } from "../strip-disabled-features-from-app-schema.ts";
import type { EntityDefinition } from "../types/fields.ts";
import { stubQuery } from "./boot-fixtures.ts";

const textLabelEntity = (name: string, table: string) =>
  ({ name, table, fields: { label: { type: "text" } } }) as unknown as EntityDefinition;

const bannerEntity = textLabelEntity("banner", "banners");
const openAccess = { openToAll: { reason: "test handler callable by any signed-in test user" } };

const rowsQuery = (name: string, rest: Partial<QueryHandlerDef> = {}) => ({
  name,
  schema: z.object({}),
  handler: async () => ({ rows: [] }),
  access: openAccess,
  ...rest,
});
const plainQuery = (name: string) => stubQuery(name, { access: openAccess, result: { rows: [] } });

function features() {
  const content = defineFeature("content", (r) => {
    r.entity(bannerEntity);
    r.queryHandler(rowsQuery("banner:overview", { liveEntities: ["banner"] }));
    r.queryHandler(plainQuery("banner:plain"));
  });
  const other = defineFeature("other", (r) => {
    r.queryHandler(plainQuery("thing:list"));
  });
  return [content, other];
}

const liveEntitiesOf = (app: ReturnType<typeof buildAppSchema>, featureName: string) =>
  app.features.find((f) => f.featureName === featureName)?.queryLiveEntities;

describe("buildAppSchema queryLiveEntities", () => {
  test("projects the handler's entity and its liveEntities, keyed by the dispatched query QN", () => {
    const app = buildAppSchema(createRegistry(features()));
    expect(liveEntitiesOf(app, "content")).toEqual({
      "content:query:banner:overview": ["banner"],
      "content:query:banner:plain": ["banner"],
    });
    expect(liveEntitiesOf(app, "other")).toBeUndefined();
  });

  test("a camelCase entity keeps its name, the QN is kebab", () => {
    const graph = defineFeature("graph", (r) => {
      r.entity(textLabelEntity("driverNode", "driver_nodes"));
      r.queryHandler(rowsQuery("driverNode:list", { liveEntities: ["scenario"] }));
      r.entity(textLabelEntity("scenario", "scenarios"));
    });
    const app = buildAppSchema(createRegistry([graph]));
    expect(liveEntitiesOf(app, "graph")).toEqual({
      "graph:query:driver-node:list": ["scenario", "driverNode"],
    });
  });

  test("a dispatchOnly query stays out, a regular query of the same entity stays in", () => {
    const content = defineFeature("content", (r) => {
      r.entity(bannerEntity);
      r.queryHandler(
        rowsQuery("banner:internal", { dispatchOnly: true, liveEntities: ["banner"] }),
      );
      r.queryHandler(plainQuery("banner:overview"));
    });
    const projected = liveEntitiesOf(buildAppSchema(createRegistry([content])), "content");
    expect(projected).toEqual({ "content:query:banner:overview": ["banner"] });
    expect(Object.keys(projected ?? {})).not.toContain("content:query:banner:internal");
  });

  test("the tenant feature strip drops the projection of a disabled feature", () => {
    const registry = createRegistry(features());
    const app = buildAppSchema(registry);
    const stripped = stripDisabledFeaturesFromAppSchema(app, registry, ["content"]);
    expect(liveEntitiesOf(stripped, "content")).toBeUndefined();
  });
});
