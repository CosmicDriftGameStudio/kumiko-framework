// Boot guard for join-row entities. The read gate needs the registry,
// which only exists at request time, so the raw executor stays ungated when a
// caller doesn't wire `parentVisibility`. That keeps framework-internal cascade
// and GDPR paths working, and moves enforcement here: a hand-written list/detail
// handler on a parentRef entity must fail boot rather than leak silently.

import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { stubQuery, stubWrite } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineEntityWriteHandler,
} from "../../entity-handlers.ts";
import { createEntity, createTextField } from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { validateParentRefs } from "../parent-ref.ts";

const textField = () =>
  createTextField({
    required: true,
    maxLength: 64,
    personal: false,
    reason: "technical_reference",
  });

const hostEntity = createEntity({
  name: "host",
  table: "read_hosts",
  fields: { name: textField() },
});

function joinEntity(parentRef: {
  entityTypeField: string;
  entityIdField: string;
  allowedTypes: readonly string[];
}) {
  return createEntity({
    name: "join",
    table: "read_joins",
    fields: { entityType: textField(), entityId: textField() },
    parentRef,
  });
}

const validRef = {
  entityTypeField: "entityType",
  entityIdField: "entityId",
  allowedTypes: ["host"],
} as const;

const defaultHosts = defineFeature("default-hosts", (r) => {
  r.entity(hostEntity);
});

function featureMapOf(...features: readonly FeatureDefinition[]) {
  return new Map(features.map((f) => [f.name, f]));
}

function validate(feature: FeatureDefinition, extra: readonly FeatureDefinition[] = []): void {
  validateParentRefs(feature, featureMapOf(feature, defaultHosts, ...extra));
}

const openAccess = {
  access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
};
const joinsFeature = (setup: (r: FeatureRegistrar<"joins">) => void) =>
  defineFeature("joins", setup);
const joinsOf = (entity: ReturnType<typeof joinEntity>) =>
  joinsFeature((r) => {
    r.entity(entity);
  });
const idSchema = z.object({ id: z.uuid() });

describe("validateParentRefs", () => {
  test("accepts a parentRef whose fields exist and whose list/detail are convention handlers", () => {
    const entity = joinEntity(validRef);
    const feature = joinsFeature((r) => {
      r.entity(entity);
      r.queryHandler(defineEntityListHandler("join", entity, openAccess));
      r.queryHandler(defineEntityDetailHandler("join", entity, openAccess));
    });
    expect(() => validate(feature)).not.toThrow();
  });

  test("an entity with no parentRef is not checked at all", () => {
    const feature = defineFeature("plain", (r) => {
      r.entity(hostEntity);
      r.queryHandler(stubQuery("host:list"));
    });
    expect(() => validate(feature)).not.toThrow();
  });

  test.each<[string, Partial<typeof validRef> | { allowedTypes: string[] }, RegExp]>([
    [
      "an entityTypeField that is not a declared field",
      { entityTypeField: "nope" as "entityType" },
      /entityTypeField references "nope"/,
    ],
    [
      "an entityIdField that is not a declared field",
      { entityIdField: "nope" as "entityId" },
      /entityIdField references "nope"/,
    ],
    [
      "an empty allowedTypes",
      { allowedTypes: [] },
      /parent-ref\/allowed-types-empty|allowedTypes is empty/,
    ],
    [
      "an allowedTypes entry naming no registered entity",
      { allowedTypes: ["ghost"] },
      /names "ghost"/,
    ],
  ])("rejects %s", (_case, override, message) => {
    const feature = joinsOf(joinEntity({ ...validRef, ...override }));
    expect(() => validate(feature)).toThrow(message);
  });

  test("accepts an allowedTypes entry registered by another feature", () => {
    const hosts = defineFeature("hosts", (r) => {
      r.entity({ ...hostEntity, name: "foreign-host" });
    });
    const entity = joinEntity({ ...validRef, allowedTypes: ["foreign-host"] });
    const feature = joinsFeature((r) => {
      r.entity(entity);
      r.queryHandler(defineEntityListHandler("join", entity, openAccess));
    });
    expect(() => validate(feature, [hosts])).not.toThrow();
  });

  test("rejects an allowedTypes host that is itself a join row — no recursive gating", () => {
    const others = defineFeature("others", (r) => {
      r.entity({ ...joinEntity(validRef), name: "other" });
    });
    const feature = joinsOf(joinEntity({ ...validRef, allowedTypes: ["other"] }));
    expect(() => validate(feature, [others])).toThrow(/itself declares a parentRef/);
  });

  test.each<["list" | "detail", Parameters<typeof stubQuery>[1]]>([
    ["list", undefined],
    ["detail", { schema: idSchema, result: null }],
  ])("rejects a hand-written %s handler, which would bypass the read gate", (verb, stub) => {
    const feature = joinsFeature((r) => {
      r.entity(joinEntity(validRef));
      r.queryHandler(stubQuery(`join:${verb}`, stub));
    });
    expect(() => validate(feature)).toThrow(new RegExp(`join:${verb}`));
  });

  test("registering no list/detail handler at all is allowed", () => {
    expect(() => validate(joinsOf(joinEntity(validRef)))).not.toThrow();
  });

  test.each<["update" | "delete" | "restore"]>([["update"], ["delete"], ["restore"]])(
    "rejects a hand-written %s handler, which would bypass the parent visibility gate",
    (verb) => {
      const feature = joinsFeature((r) => {
        r.entity(joinEntity(validRef));
        r.writeHandler(stubWrite(`join:${verb}`, { schema: idSchema }));
      });
      expect(() => validate(feature)).toThrow(new RegExp(`join:${verb}.*parentVisibilityFor`));
    },
  );

  test("accepts update/delete/restore registered through defineEntityWriteHandler", () => {
    const entity = createEntity({
      name: "join",
      table: "read_joins_soft",
      softDelete: true,
      fields: { entityType: textField(), entityId: textField() },
      parentRef: validRef,
    });
    const feature = joinsFeature((r) => {
      r.entity(entity);
      for (const verb of ["update", "delete", "restore"] as const) {
        r.writeHandler(defineEntityWriteHandler(`join:${verb}`, entity, openAccess));
      }
    });
    expect(() => validate(feature)).not.toThrow();
  });
});
