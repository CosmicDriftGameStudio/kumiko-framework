import { describe, expect, test } from "bun:test";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import type { EntityDefinition } from "../types/fields.ts";

describe("buildAppSchema select optionIcons", () => {
  test("optionIcons survive the projection", () => {
    const entity = {
      name: "thing",
      fields: {
        status: {
          type: "select",
          options: ["open", "closed"],
          optionIcons: { closed: "dashboard" },
        },
        area: { type: "select", options: ["a", "b"] },
      },
    } as unknown as EntityDefinition;

    const f = defineFeature("ent", (r) => {
      r.entity(entity);
    });
    const app = buildAppSchema(createRegistry([f]));
    const fields = (
      app.features[0]!.entities["thing"] as unknown as {
        fields: Record<string, Record<string, unknown>>;
      }
    ).fields;

    expect(fields["status"]?.["optionIcons"]).toEqual({ closed: "dashboard" });
    expect(fields["area"]?.["optionIcons"]).toBeUndefined();
  });
});
