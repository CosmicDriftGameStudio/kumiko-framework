import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import * as z from "zod";
import { buildEntityTable } from "../../../db/table-builder.ts";
import { stubQuery, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEmbeddedListField, createEntity, createFilesField } from "../../factories.ts";
import { createRegistry } from "../../registry.ts";
import { validateCrossTenantFileRead } from "../cross-tenant-file-read.ts";
import { buildQueryHandlerMap } from "../projection-list-screens.ts";

type Declaration = {
  readonly query?: string;
  readonly reason?: string;
  readonly fields?: Record<string, FieldDefinition>;
};

const adminsOnly = { access: { read: ["Admin"] } };
const openPhotos = { photos: createFilesField() };
const adminPhotos = { photos: createFilesField(adminsOnly) };

/** An entity whose files other tenants may read; by default the declaration is complete. */
function declaring(name: string, { query, reason, fields }: Declaration = {}) {
  return createEntity({
    name,
    table: `ctfr_${name}`,
    fields: { title: plaintextText, ...fields },
    crossTenantFileRead: {
      query: query ?? `requests:query:${name}:visible-to-me`,
      reason: reason ?? "buyers see their photos",
    },
  });
}

function visibleQuery(r: FeatureRegistrar<string>, name: string) {
  const schema = z.object({ id: z.string() });
  r.queryHandler(stubQuery(`${name}:visible-to-me`, { schema, result: null }));
}

function projectReceived(
  r: FeatureRegistrar<string>,
  source: string | string[],
  entity: EntityDefinition,
) {
  r.defineEvent("received", z.object({}), { piiFields: "none" });
  const apply = { "requests:event:received": async () => {} };
  r.projection({ name: entity.name, source, table: buildEntityTable(entity), entity, apply });
}

describe.each(["entity", "read-model"])("crossTenantFileRead on an %s", (kind) => {
  const checking = (declaration?: Declaration) => () => {
    const entity = declaring("request", declaration);
    const feature = defineFeature("requests", (r) => {
      visibleQuery(r, "request");
      if (kind === "entity") r.entity(entity);
      else projectReceived(r, "request", entity);
    });
    const entityNames = new Set(Object.keys(feature.entities ?? {}));
    validateCrossTenantFileRead(feature, buildQueryHandlerMap([feature]), entityNames);
  };

  test("accepts a registered query with a reason, also with an unrestricted file field", () => {
    expect(checking()).not.toThrow();
    expect(checking({ fields: openPhotos })).not.toThrow();
  });

  test.each<[string, Declaration, RegExp]>([
    [
      "an unregistered query",
      { query: "requests:query:ghost" },
      /entity "request" declares crossTenantFileRead.query "requests:query:ghost" which is not a registered query-handler/,
    ],
    [
      "an empty reason",
      { reason: "  " },
      /entity "request" declares crossTenantFileRead without a reason/,
    ],
    [
      "a file field with its own read access",
      { fields: adminPhotos },
      /entity "request" declares crossTenantFileRead, but its file field "photos"/,
    ],
    [
      "an embedded file sub-field with its own read access",
      {
        fields: {
          checks: createEmbeddedListField(
            { photos: { type: "files", ...adminsOnly } },
            { personal: false, reason: "is_business_data" },
          ),
        },
      },
      /entity "request" declares crossTenantFileRead, but its file field "checks"/,
    ],
  ])("rejects %s", (_name, declaration, message) => {
    expect(checking(declaration)).toThrow(message);
  });
});

// extendSchema fields reach the entity only in the registry, and the file check reads that entity.
describe("crossTenantFileRead with extendSchema fields", () => {
  const registering = (scan: ReturnType<typeof createFilesField>) => () => {
    const scans = defineFeature("scans", (r) => {
      r.extendsRegistrar("scans", { extendSchema: () => ({ scan }) });
    });
    const requests = defineFeature("requests", (r) => {
      r.entity(declaring("request"));
      r.applyExtension({ name: "scans", entity: "request" });
      const schema = z.object({ id: z.string() });
      const query = stubQuery("request:visible-to-me", { schema, result: null });
      r.queryHandler({ ...query, resultEntity: "request" });
    });
    createRegistry([scans, requests]);
  };

  test("rejects an extendSchema file field with its own read access", () => {
    expect(registering(createFilesField(adminsOnly))).toThrow(
      /entity "request" declares crossTenantFileRead, but its file field "scan"/,
    );
  });

  test("accepts an extendSchema file field without a read rule", () => {
    expect(registering(createFilesField())).not.toThrow();
  });
});

// The runtime finds crossTenantFileRead only on r.entity entities and on read models keyed by a
// single source stream that no r.entity registers; anywhere else the declaration does nothing.
describe("crossTenantFileRead on a projection entity the file check never sees", () => {
  const request = createEntity({ name: "request", fields: { title: plaintextText } });
  const digest = declaring("request-digest", { fields: openPhotos });
  const digestFeature = (source: string | string[], own?: EntityDefinition) =>
    defineFeature("requests", (r) => {
      visibleQuery(r, "request-digest");
      if (own) r.entity(own);
      projectReceived(r, source, digest);
    });
  const intake = defineFeature("intake", (r) => {
    r.entity(request);
  });

  test.each([
    ["fed by several streams", [digestFeature(["request-a", "request-b"])]],
    ["over the feature's own r.entity stream", [digestFeature("request", request)]],
    ["over another feature's r.entity stream", [intake, digestFeature("request")]],
    [
      "that reuses its source's fields",
      [digestFeature("request", { ...request, fields: digest.fields })],
    ],
  ])("is rejected on a projection %s", (_name, features) => {
    expect(() => validateBoot(features)).toThrow(
      /projection "request-digest" entity "request-digest" declares crossTenantFileRead, but the file check never sees it/,
    );
  });
});
