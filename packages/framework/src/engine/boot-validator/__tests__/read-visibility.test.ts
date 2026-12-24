// At runtime the raw executor stays ungated unless a caller wires the visibility check, so that
// cascades and GDPR jobs keep working. Boot therefore has to reject hand-written handlers that
// would read or write around the parentRef or readGate of an entity.

import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import * as z from "zod";
import { fileRefEntity } from "../../../files/file-ref-entity.ts";
import { stubQuery, stubWrite, textEntity } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineEntityWriteHandler,
} from "../../entity-handlers.ts";
import { createEntity, createFileField } from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { validateParentRefs } from "../parent-ref.ts";
import { validateReadGates } from "../read-gate.ts";

const byAnyone = {
  access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
};
const withId = { schema: z.object({ id: z.uuid() }) };

const mapOf = (...features: FeatureDefinition[]) => new Map(features.map((f) => [f.name, f]));

const linkRef = {
  entityTypeField: "entityType",
  entityIdField: "entityId",
  allowedTypes: ["host"],
} as const;

const linkEntity = (
  parentRef: Partial<NonNullable<EntityDefinition["parentRef"]>> = {},
  rest: Partial<EntityDefinition> = {},
) =>
  createEntity({
    fields: { documentId: plaintextText, entityType: plaintextText, entityId: plaintextText },
    parentRef: { ...linkRef, ...parentRef },
    ...rest,
    name: "link",
  });

describe("parentRef", () => {
  const hostEntity = textEntity("host", ["name"]);
  const others = defineFeature("others", (r) => {
    r.entity(hostEntity);
    r.entity({ ...linkEntity(), name: "other-link" });
  });

  const validating =
    (entity: EntityDefinition, setup: (r: FeatureRegistrar) => void = () => {}) =>
    () => {
      const feature = defineFeature("links", (r) => {
        r.entity(entity);
        setup(r);
      });
      validateParentRefs(feature, mapOf(feature, others));
    };

  const link = linkEntity();
  const softDeleted = linkEntity({}, { softDelete: true });

  test.each<[string, () => void]>([
    [
      "convention list and detail handlers, for a host of another feature",
      validating(link, (r) => {
        r.queryHandler(defineEntityListHandler("link", link, byAnyone));
        r.queryHandler(defineEntityDetailHandler("link", link, byAnyone));
      }),
    ],
    [
      "convention update, delete and restore handlers",
      validating(softDeleted, (r) => {
        for (const verb of ["update", "delete", "restore"] as const) {
          r.writeHandler(defineEntityWriteHandler(`link:${verb}`, softDeleted, byAnyone));
        }
      }),
    ],
    ["no handler at all", validating(link)],
    [
      "a hand-written list on an entity without parentRef",
      validating({ ...hostEntity, name: "plain" }, (r) => r.queryHandler(stubQuery("plain:list"))),
    ],
  ])("accepts %s", (_name, validate) => {
    expect(validate).not.toThrow();
  });

  test.each<[string, Parameters<typeof linkEntity>[0], RegExp]>([
    [
      "an undeclared entityTypeField",
      { entityTypeField: "nope" },
      /entityTypeField references "nope"/,
    ],
    ["an undeclared entityIdField", { entityIdField: "nope" }, /entityIdField references "nope"/],
    ["an empty allowedTypes", { allowedTypes: [] }, /allowedTypes is empty/],
    ["an unregistered allowed type", { allowedTypes: ["ghost"] }, /names "ghost"/],
    [
      "a host that is itself a join row, gating is not recursive",
      { allowedTypes: ["other-link"] },
      /itself declares a parentRef/,
    ],
  ])("rejects %s", (_name, parentRef, message) => {
    expect(validating(linkEntity(parentRef))).toThrow(message);
  });

  test.each<[string, (r: FeatureRegistrar) => void, RegExp]>([
    ["list", (r) => r.queryHandler(stubQuery("link:list")), /link:list/],
    [
      "detail",
      (r) => r.queryHandler(stubQuery("link:detail", { ...withId, result: null })),
      /link:detail/,
    ],
    [
      "update",
      (r) => r.writeHandler(stubWrite("link:update", withId)),
      /link:update.*parentVisibilityFor/,
    ],
    [
      "delete",
      (r) => r.writeHandler(stubWrite("link:delete", withId)),
      /link:delete.*parentVisibilityFor/,
    ],
    [
      "restore",
      (r) => r.writeHandler(stubWrite("link:restore", withId)),
      /link:restore.*parentVisibilityFor/,
    ],
  ])("rejects a hand-written %s handler", (_verb, setup, message) => {
    expect(validating(link, setup)).toThrow(message);
  });
});

describe("readGate", () => {
  type ReadGate = NonNullable<EntityDefinition["readGate"]>;

  const files = defineFeature("files-stub", (r) => {
    r.entity(fileRefEntity);
  });
  const gatedDoc = (readGate: ReadGate, rest: Partial<EntityDefinition> = {}) =>
    createEntity({
      fields: { title: plaintextText, file: createFileField() },
      readGate,
      ...rest,
      name: "doc",
    });

  const validating =
    (doc: EntityDefinition, setup: (r: FeatureRegistrar) => void = () => {}, others = [files]) =>
    () => {
      const docs = defineFeature("docs", (r) => {
        r.entity(doc);
        r.entity(linkEntity());
        setup(r);
      });
      validateReadGates(docs, mapOf(docs, ...others));
    };

  const link = { entity: "link", field: "documentId" } as const;
  const fileOwner = { field: "file" };
  const byLinkOrFile = gatedDoc({ anyLink: link, fileOwner });

  test.each<[string, () => void]>([
    ["anyLink with a file owner", validating(byLinkOrFile)],
    ["allLinks with a file owner", validating(gatedDoc({ allLinks: link, fileOwner }))],
    [
      "the convention list handler",
      validating(byLinkOrFile, (r) =>
        r.queryHandler(defineEntityListHandler("doc", byLinkOrFile, byAnyone)),
      ),
    ],
  ])("accepts %s", (_name, validate) => {
    expect(validate).not.toThrow();
  });

  const titleRef = { entityTypeField: "title", entityIdField: "title", allowedTypes: ["host"] };
  test.each<[string, () => void, RegExp]>([
    [
      "a gate combined with parentRef",
      validating(gatedDoc({ anyLink: link, fileOwner }, { parentRef: titleRef })),
      /cannot be combined/,
    ],
    [
      "an unregistered link entity",
      validating(gatedDoc({ anyLink: { ...link, entity: "ghost" } })),
      /not registered/,
    ],
    [
      "a link entity without parentRef",
      validating(gatedDoc({ anyLink: { entity: "doc", field: "title" } })),
      /must declare a parentRef/,
    ],
    [
      "an unknown anyLink field",
      validating(gatedDoc({ anyLink: { ...link, field: "nope" } })),
      /not a field/,
    ],
    [
      "an unknown allLinks field",
      validating(gatedDoc({ allLinks: { ...link, field: "nope" } })),
      /readGate\.allLinks\.field "nope" is not a field/,
    ],
    [
      "anyLink together with allLinks",
      validating(gatedDoc({ anyLink: link, allLinks: link })),
      /both anyLink and allLinks/,
    ],
    [
      "a file owner that is no file field",
      validating(gatedDoc({ fileOwner: { field: "title" } })),
      /single file or image/,
    ],
    [
      "a file owner without the files feature",
      validating(gatedDoc({ fileOwner }), undefined, []),
      /files feature/,
    ],
    [
      "a hand-written list handler",
      validating(byLinkOrFile, (r) => r.queryHandler(stubQuery("doc:list", { result: [] }))),
      /bypass the readGate/,
    ],
  ])("rejects %s", (_name, validate, message) => {
    expect(validate).toThrow(message);
  });
});
