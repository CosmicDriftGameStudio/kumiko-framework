import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import * as z from "zod";
import { buildEntityTable } from "../../../db/table-builder.ts";
import { stubQuery } from "../../__tests__/boot-fixtures.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createEmbeddedListField,
  createEntity,
  createFilesField,
  createTextField,
} from "../../factories.ts";
import { createRegistry } from "../../registry.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { validateCrossTenantFileRead } from "../cross-tenant-file-read.ts";
import { buildQueryHandlerMap } from "../projection-list-screens.ts";

type Fields = Record<string, FieldDefinition>;

const title = createTextField({
  required: true,
  maxLength: 64,
  personal: false,
  reason: "technical_reference",
});

const VISIBLE = "requests:query:request:visible-to-me";
const VIEW_VISIBLE = "requests:query:request-view:visible-to-me";
const DIGEST_VISIBLE = "requests:query:request-digest:visible-to-me";
const ADMIN_PHOTOS = { photos: createFilesField({ access: { read: ["Admin"] } }) };

function entity(
  name: string,
  query: string,
  reason = "buyers see their photos",
  extraFields: Fields = {},
) {
  return createEntity({
    name,
    table: `ctfr_${name}`,
    fields: { title, ...extraFields },
    crossTenantFileRead: { query, reason },
  });
}

const visibleQuery = (r: FeatureRegistrar, name: string) =>
  r.queryHandler(
    stubQuery(`${name}:visible-to-me`, { schema: z.object({ id: z.string() }), result: null }),
  );

function declaring(query: string, reason?: string, extraFields?: Fields): FeatureDefinition {
  return defineFeature("requests", (r) => {
    r.entity(entity("request", query, reason, extraFields));
    visibleQuery(r, "request");
  });
}

function readModel(query: string, reason?: string, extraFields?: Fields): FeatureDefinition {
  const view = entity("request-view", query, reason, extraFields);
  return defineFeature("requests", (r) => {
    r.defineEvent("request-received", z.object({}), { piiFields: "none" });
    r.projection({
      name: "request-view",
      source: "request-view",
      table: buildEntityTable(view),
      entity: view,
      apply: { "requests:event:request-received": async () => {} },
    });
    visibleQuery(r, "request-view");
  });
}

function check(feature: FeatureDefinition): void {
  validateCrossTenantFileRead(
    feature,
    buildQueryHandlerMap([feature]),
    new Set(Object.keys(feature.entities ?? {})),
  );
}

describe("validateCrossTenantFileRead", () => {
  test.each([
    ["a registered query and a reason on an entity", declaring(VISIBLE)],
    [
      "a file field without a read rule",
      declaring(VISIBLE, undefined, { photos: createFilesField() }),
    ],
    ["a registered query and a reason on a read-model entity", readModel(VIEW_VISIBLE)],
  ])("accepts %s", (_name, feature) => {
    expect(() => check(feature)).not.toThrow();
  });

  test.each([
    ["an unregistered query", declaring("requests:query:ghost"), /not a registered query-handler/],
    ["an empty reason", declaring(VISIBLE, "  "), /without a reason/],
    [
      "a file field with its own read access",
      declaring(VISIBLE, undefined, ADMIN_PHOTOS),
      /declares crossTenantFileRead, but its file field/,
    ],
    [
      "an embedded file sub-field with its own read access",
      declaring(VISIBLE, undefined, {
        checks: createEmbeddedListField(
          { photos: { type: "files", access: { read: ["Admin"] } } },
          { personal: false, reason: "is_business_data" },
        ),
      }),
      /declares crossTenantFileRead, but its file field/,
    ],
    [
      "an unregistered query on a read-model entity",
      readModel("requests:query:ghost"),
      /entity "request-view" declares crossTenantFileRead.query "requests:query:ghost"/,
    ],
    [
      "an empty reason on a read-model entity",
      readModel(VIEW_VISIBLE, " "),
      /entity "request-view" declares crossTenantFileRead without a reason/,
    ],
    [
      "a read-restricted file field on a read-model entity",
      readModel(VIEW_VISIBLE, undefined, ADMIN_PHOTOS),
      /declares crossTenantFileRead, but its file field/,
    ],
  ])("rejects %s", (_name, feature, message) => {
    expect(() => check(feature)).toThrow(message);
  });
});

// extendSchema fields reach the entity only in the registry, and the file check reads that entity.
describe("validateCrossTenantFileRead with extendSchema fields", () => {
  function registryWithScan(access?: { read: string[] }) {
    const scans = defineFeature("scans", (r) => {
      r.extendsRegistrar("scans", {
        extendSchema: () => ({ scan: createFilesField(access && { access }) }),
      });
    });
    const requests = defineFeature("requests", (r) => {
      r.entity(entity("request", VISIBLE));
      r.applyExtension({ name: "scans", entity: "request" });
      r.queryHandler({
        name: "request:visible-to-me",
        schema: z.object({ id: z.string() }),
        handler: async () => null,
        resultEntity: "request",
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
    });
    return () => createRegistry([scans, requests]);
  }

  test("rejects an extendSchema file field with its own read access", () => {
    expect(registryWithScan({ read: ["Admin"] })).toThrow(
      /entity "request" declares crossTenantFileRead, but its file field "scan"/,
    );
  });

  test("accepts an extendSchema file field without a read rule", () => {
    expect(registryWithScan()).not.toThrow();
  });
});

// The runtime finds crossTenantFileRead only on r.entity entities and on read models keyed by a
// single source stream that no r.entity registers; anywhere else the declaration does nothing.
describe("validateCrossTenantFileRead on a projection entity the file check never sees", () => {
  const request = createEntity({ name: "request", table: "ctfr_requests", fields: { title } });
  const requestWithPhotos = { ...request, fields: { title, photos: createFilesField() } };
  const digest = entity("request-digest", DIGEST_VISIBLE, "buyers see photos", {
    photos: createFilesField(),
  });

  function digestFeature(
    projected: typeof digest,
    source: string | string[] = "request",
    own?: typeof request,
  ) {
    return defineFeature("requests", (r) => {
      visibleQuery(r, "request-digest");
      if (own) r.entity(own);
      const multiStream = Array.isArray(source);
      if (multiStream) {
        r.defineEvent("request-received", z.object({}), { piiFields: "none" });
      }
      r.projection({
        name: "request-digest",
        source,
        table: buildEntityTable(projected),
        entity: projected,
        apply: {
          [multiStream ? "requests:event:request-received" : "request.created"]: async () => {},
        },
      });
    });
  }

  const intake = defineFeature("intake", (r) => {
    r.entity(request);
  });

  test.each([
    [
      "a projection fed by several streams",
      [digestFeature(digest, ["request-a", "request-b"])],
      /projection "request-digest" entity "request-digest" declares crossTenantFileRead, but the file check never sees it/,
    ],
    [
      "a separate entity over the feature's own r.entity stream",
      [digestFeature(digest, "request", request)],
      /declares crossTenantFileRead, but the file check never/,
    ],
    [
      "a projection over another feature's r.entity stream",
      [intake, digestFeature(digest)],
      /declares crossTenantFileRead, but the file check never/,
    ],
    [
      "a separate entity that reuses its source's fields",
      [
        digestFeature(
          {
            ...requestWithPhotos,
            name: "request-digest",
            table: "ctfr_request-digest",
            crossTenantFileRead: { query: DIGEST_VISIBLE, reason: "buyers see photos" },
          },
          "request",
          requestWithPhotos,
        ),
      ],
      /projection "request-digest" entity "request-digest" declares crossTenantFileRead, but the file check never/,
    ],
  ])("rejects it on %s", (_name, features, message) => {
    expect(() => validateBoot(withBootValidatorFixture(features))).toThrow(message);
  });
});
