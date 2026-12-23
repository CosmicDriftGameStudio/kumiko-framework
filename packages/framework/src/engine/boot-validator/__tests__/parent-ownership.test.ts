// Boot guard for fromParent ownership rules: the reference field must point at the named parent,
// parent and child must be tenant-bound, and the parent chain must be finite.

import { describe, expect, test } from "bun:test";
import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { ParentRule } from "@cosmicdrift/kumiko-types/ownership";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createReferenceField, createTextField } from "../../factories.ts";
import { fromParent } from "../../ownership.ts";
import { validateOwnershipRules } from "../ownership.ts";
import { validateParentOwnershipRules } from "../parent-ownership.ts";

const textField = () => createTextField({ personal: false, reason: "test_fixture" });
const referenceTo = (entity: string) =>
  createReferenceField({ entity, personal: false, reason: "test_fixture" });
const siteEntity = createEntity({
  name: "site",
  table: "read_sites",
  fields: { name: textField() },
});

function childEntity(table: string, fields: Record<string, FieldDefinition>, rule: ParentRule) {
  const access = { Admin: "all" as const, Manager: rule };
  return createEntity({ name: table, table, fields, access: { read: access, write: access } });
}

const childOf = (table: string, refField: string, parent: string) =>
  childEntity(table, { [refField]: referenceTo(parent) }, fromParent(refField, parent));

function featureWith(entities: Record<string, EntityDefinition>) {
  return defineFeature("facilities", (r) => {
    for (const [name, entity] of Object.entries(entities)) r.entity({ ...entity, name });
  });
}

function validate(entities: Record<string, EntityDefinition>): void {
  const feature = featureWith(entities);
  validateParentOwnershipRules(feature, new Map([[feature.name, feature]]));
}

const room = childOf("read_rooms", "siteId", "site");

describe("validateParentOwnershipRules", () => {
  test("accepts the chain site -> room -> fixture", () => {
    const fixture = childOf("read_fixtures", "roomId", "room");
    expect(() => validate({ site: siteEntity, room, fixture })).not.toThrow();
  });

  test("rejects a fromParent rule in field-level access", () => {
    const secret = createTextField({
      personal: false,
      reason: "test_fixture",
      access: { read: { Manager: fromParent("siteId", "site") } },
    });
    const feature = featureWith({
      site: siteEntity,
      room: createEntity({
        name: "room",
        table: "read_rooms",
        fields: { siteId: referenceTo("site"), secret },
      }),
    });
    expect(() => validateOwnershipRules(feature, undefined, undefined)).toThrow(
      /fromParent.*only valid in an entity-level access map/,
    );
  });

  test.each<[string, Record<string, EntityDefinition>, RegExp]>([
    [
      "a field that is not a reference to the named entity",
      {
        site: siteEntity,
        room: childEntity("read_rooms", { siteId: textField() }, fromParent("siteId", "site")),
      },
      /not a single reference field pointing at "site"/,
    ],
    ["an unknown parent entity", { room }, /no entity "site" is registered/],
    [
      "a global parent entity",
      {
        site: createEntity({
          name: "site",
          table: "read_sites",
          tenancy: "global",
          fields: { name: textField() },
        }),
        room,
      },
      /has tenancy "global"/,
    ],
    [
      "a cycle between two entities",
      {
        alpha: childOf("read_alphas", "betaId", "beta"),
        beta: childOf("read_betas", "alphaId", "alpha"),
      },
      /alpha -> beta -> alpha/,
    ],
    ["a self reference", { node: childOf("read_nodes", "parentId", "node") }, /node -> node/],
  ])("rejects %s", (_name, entities, message) => {
    expect(() => validate(entities)).toThrow(message);
  });
});
