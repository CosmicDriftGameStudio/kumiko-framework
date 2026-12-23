import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";

const noteEntity = createEntity({
  name: "note",
  table: "dfm_notes",
  fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const tagEntity = createEntity({
  name: "tag",
  table: "dfm_tags",
  fields: { label: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});

const bareCreate = {
  name: "create",
  schema: z.object({ title: z.string() }),
  access: { roles: ["User"] },
  handler: async () => ({ isSuccess: true as const, data: {} }),
};

describe("defineFeature — bare CRUD verb → entity mapping", () => {
  test("single-entity fallback maps when the feature name differs from the entity name", () => {
    const f = defineFeature("mynotes", (r) => {
      r.entity(noteEntity);
      r.writeHandler(bareCreate);
    });
    expect(f.handlerEntityMappings?.["create"]).toBe("note");
  });

  test("feature-name match wins (the fallback is the secondary path)", () => {
    // Two entities (516/1): with only "note" registered, this would also
    // pass via the single-entity fallback, proving nothing about the
    // name-match branch specifically. A second entity ("tag") disables the
    // fallback (entityKeys.length !== 1), so success here can only come
    // from entities[name] matching — the branch this test claims to cover.
    const f = defineFeature("note", (r) => {
      r.entity(noteEntity);
      r.entity(tagEntity);
      r.writeHandler(bareCreate);
    });
    expect(f.handlerEntityMappings?.["create"]).toBe("note");
  });

  test("no fallback when the feature owns more than one entity", () => {
    const f = defineFeature("mixed", (r) => {
      r.entity(noteEntity);
      r.entity(tagEntity);
      r.writeHandler(bareCreate);
    });
    expect(f.handlerEntityMappings?.["create"]).toBeUndefined();
  });
});

describe("defineFeature — a handler registered before its entity", () => {
  test("maps like one registered after it", () => {
    const f = defineFeature("mynotes", (r) => {
      r.writeHandler(bareCreate);
      r.writeHandler({ ...bareCreate, name: "note:archive" });
      r.queryHandler({
        name: "note:get",
        schema: z.object({}),
        access: { roles: ["User"] },
        handler: async () => null,
      });
      r.writeHandler({ ...bareCreate, name: "ghost:create" });
      r.entity(noteEntity);
    });
    expect(f.handlerEntityMappings).toEqual({
      create: "note",
      "note:archive": "note",
      "note:get": "note",
    });
  });

  test("keeps the entity a bare verb had when a second entity follows", () => {
    const f = defineFeature("mixed", (r) => {
      r.entity(noteEntity);
      r.writeHandler(bareCreate);
      r.entity(tagEntity);
    });
    expect(f.handlerEntityMappings).toEqual({ create: "note" });
  });
});
