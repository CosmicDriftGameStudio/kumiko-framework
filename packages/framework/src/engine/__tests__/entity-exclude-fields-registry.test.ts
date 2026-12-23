import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import { createRegistry } from "../registry.ts";
import { editScreen, stubWrite, textEntity } from "./boot-fixtures.ts";

const carEntity = createEntity({
  name: "car",
  table: "exclude_registry_cars",
  fields: {
    vin: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    model: createTextField({ personal: false, reason: "test_fixture" }),
    internalNote: createTextField({ personal: false, reason: "test_fixture" }),
  },
});

const access = { roles: ["User"] };
const plainEntity = textEntity("plain", ["label"], "exclude_registry_plain");

const feature = defineFeature("exclude-registry", (r) => {
  const crud = { write: { access }, read: { access } };
  r.crud(carEntity, { ...crud, excludeFields: { create: ["internalNote"], update: ["vin"] } });
  r.crud(plainEntity, crud);
  r.screen(editScreen("car-edit", "car", ["vin", "model", "internalNote"]));
  r.screen(editScreen("plain-edit", "plain", ["label"]));
  r.screen(
    editScreen("plain-authored-edit", "plain", ["label"], {
      writeExcludedFields: { create: ["label"] },
    }),
  );
});

function screensOf(subject: typeof feature) {
  const screens = buildAppSchema(createRegistry([subject])).features[0]?.screens ?? [];
  return (id: string) => screens.find((s) => s.id.endsWith(id));
}

describe("excludeFields survives handler registration", () => {
  const registry = createRegistry([feature]);

  test("the registered create/update handler defs carry their own exclusion list", () => {
    expect(registry.getWriteHandler("exclude-registry:write:car:create")?.excludedFields).toEqual([
      "internalNote",
    ]);
    expect(registry.getWriteHandler("exclude-registry:write:car:update")?.excludedFields).toEqual([
      "vin",
    ]);
  });

  test("verbs without exclusions and other write verbs carry no list", () => {
    expect(registry.getWriteHandler("exclude-registry:write:car:delete")).toBeDefined();
    expect(registry.getWriteHandler("exclude-registry:write:car:delete")).not.toHaveProperty(
      "excludedFields",
    );
    expect(registry.getWriteHandler("exclude-registry:write:plain:create")).not.toHaveProperty(
      "excludedFields",
    );
  });
});

describe("buildAppSchema projects excludeFields onto entityEdit screens", () => {
  const screenById = screensOf(feature);

  test("the entityEdit screen carries the per-verb lists the renderer reads", () => {
    expect(screenById("car-edit")).toMatchObject({
      writeExcludedFields: { create: ["internalNote"], update: ["vin"] },
    });
  });

  test("a screen of an entity without exclusions gets no property", () => {
    expect(screenById("plain-edit")).not.toHaveProperty("writeExcludedFields");
  });

  test("an authored list never survives: the registry-derived value (or none) wins", () => {
    expect(screenById("plain-authored-edit")).not.toHaveProperty("writeExcludedFields");
  });
});

describe("buildAppSchema projects handler excludedFields onto actionForm screens", () => {
  const actionFeature = defineFeature("exclude-action", (r) => {
    r.writeHandler({
      name: "with-excluded",
      schema: z.object({ label: z.string() }),
      access: { roles: ["User"] },
      excludedFields: ["type"],
      handler: async () => ({ isSuccess: true as const, data: {} }),
    });
    r.writeHandler(
      stubWrite("plain", { schema: z.object({ label: z.string() }), access: { roles: ["User"] } }),
    );
    const fields = { label: createTextField({ personal: false, reason: "test_fixture" }) };
    r.screen({
      id: "excluded-form",
      type: "actionForm",
      handler: "exclude-action:write:with-excluded",
      fields,
      layout: { sections: [{ fields: ["label"] }] },
    });
    r.screen({
      id: "plain-form",
      type: "actionForm",
      handler: "exclude-action:write:plain",
      fields,
      layout: { sections: [{ fields: ["label"] }] },
      writeExcludedFields: ["label"],
    });
  });
  const screenById = screensOf(actionFeature);

  test("the called handler's excludedFields become the screen's flat list", () => {
    expect(screenById("excluded-form")).toMatchObject({ writeExcludedFields: ["type"] });
  });

  test("a handler without exclusions leaves no property, an authored list is dropped", () => {
    expect(screenById("plain-form")).not.toHaveProperty("writeExcludedFields");
  });
});
