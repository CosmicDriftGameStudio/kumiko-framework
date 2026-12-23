// The projection must drop functions and validators (JSON safety), otherwise server
// runtime would enter the browser bundle.

import { describe, expect, test } from "bun:test";
import type { FieldCondition } from "@cosmicdrift/kumiko-types/field-state-conditions";
import * as z from "zod";
import { findNonJsonSafePath } from "../app-schema-json-safety.ts";
import { buildAppSchema } from "../build-app-schema.ts";
import { access, createSystemConfig, createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { defineEntityListHandler } from "../entity-handlers.ts";
import { createEntity, createTextField } from "../factories.ts";
import { createRegistry } from "../registry.ts";
import type { EntityDefinition, MultiSelectFieldDef } from "../types/fields.ts";
import type { ProjectionListScreenDefinition } from "../types/screen.ts";
import { listScreen, projectionList, schemaOf, stubQuery, textEntity } from "./boot-fixtures.ts";

const OPEN = { openToAll: { reason: "test handler callable by any signed-in test user" } };

type Fields = Record<string, Record<string, unknown>>;

function projectEntity(entity: Record<string, unknown>) {
  const { feature } = schemaOf("ent", (r) => {
    r.entity({ name: "thing", ...entity } as unknown as EntityDefinition);
  });
  return feature.entities["thing"] as unknown as {
    defaultCurrency?: string;
    lockedWhen?: unknown;
    fields: Fields;
  };
}

const customRenderer = (component: string) => ({ react: { __component: component } });

describe("buildAppSchema", () => {
  test("Multi-Feature: each feature is projected with its own featureName", () => {
    const listFeature = (name: string, entity: string, column: string) =>
      defineFeature(name, (r) => {
        r.entity(textEntity(entity, [column]));
        r.screen(listScreen("list", entity, [column]));
        r.nav({ id: "list", label: "List" });
      });
    const app = buildAppSchema(
      createRegistry([
        listFeature("orders", "order", "label"),
        listFeature("fleet", "vehicle", "plate"),
      ]),
    );

    expect(app.features.map((f) => f.featureName).sort()).toEqual(["fleet", "orders"]);
    const orders = app.features.find((f) => f.featureName === "orders");
    const fleet = app.features.find((f) => f.featureName === "fleet");
    expect(orders?.screens).toHaveLength(1);
    expect(orders?.navs).toHaveLength(1);
    expect(orders?.entities["order"]).toBeDefined();
    expect(fleet?.entities["vehicle"]).toBeDefined();
  });

  // An explicit `undefined` nav key is a real value that findNonJsonSafePath flags at boot.
  test("r.screen({ nav }) sugar omits absent optional nav fields", () => {
    const screenFeature = (name: string, nav: { label: string; [key: string]: unknown }) =>
      defineFeature(name, (r) => {
        r.screen({ id: "page", type: "custom", renderer: customRenderer("Page"), nav });
      });
    const app = buildAppSchema(
      createRegistry([
        screenFeature("privacy", { label: "Privacy" }),
        screenFeature("billing", { label: "Invoices", parent: "billing:nav:overview" }),
        screenFeature("receipts", { label: "Receipts", icon: "receipt", order: 10 }),
        defineFeature("undef-nav", (r) => {
          r.nav({ id: "x", label: "X", icon: undefined });
        }),
      ]),
    );
    const navOf = (name: string) => app.features.find((f) => f.featureName === name)?.navs?.[0];

    expect(navOf("receipts")).toMatchObject({ icon: "receipt", order: 10 });
    const topLevelNav = navOf("privacy");
    if (!topLevelNav) throw new Error("privacy feature's nav entry is missing");
    for (const key of ["parent", "icon", "order"]) expect(key in topLevelNav).toBe(false);
    expect(navOf("billing")?.parent).toBe("billing:nav:overview");
    expect(findNonJsonSafePath(app, "schema")).toBeNull();
  });

  // The client resolves labels via t(label) verbatim, so re-prefixing would break the lookup.
  test("r.translations is placed verbatim in FeatureSchema.translations", () => {
    const keys = { "cap-counter:nav.cap-list": { de: "Limits", en: "Caps" } };
    const { feature } = schemaOf("cap-counter", (r) => {
      r.nav({ id: "cap-list", label: "cap-counter:nav.cap-list" });
      r.translations({ keys });
    });

    expect(feature.translations).toEqual({
      "cap-counter:nav.cap-list": { de: "Limits", en: "Caps" },
    });
  });

  test.each([
    ["dormant", { dormant: true }],
    ["detailFor (screen id stays unqualified)", { detailFor: "lease" }],
  ])("custom screen's %s survives the projection", (_name, flags) => {
    const { feature } = schemaOf("property", (r) => {
      r.entity(textEntity("lease", ["name"]));
      r.screen({
        id: "lease-detail",
        type: "custom",
        renderer: customRenderer("LeaseDetailScreen"),
        ...flags,
      });
    });

    expect(feature.screens[0]).toMatchObject({ id: "lease-detail", ...flags });
  });

  const bareRegistry = () =>
    createRegistry([
      defineFeature("bare", (r) => {
        r.nav({ id: "x", label: "X" });
      }),
    ]);

  test.each<[string, (app: ReturnType<typeof buildAppSchema>) => unknown]>([
    ["r.translations", (app) => app.features[0]?.translations],
    ["searchAdapterMissing", (app) => app.features[0]?.searchAdapterMissing],
    ["workspaces", (app) => app.workspaces],
  ])("absent %s omits the field", (_name, read) => {
    expect(read(buildAppSchema(bareRegistry()))).toBeUndefined();
  });

  test("options.searchAdapterMissing: false omits the field", () => {
    const app = buildAppSchema(bareRegistry(), { searchAdapterMissing: false });
    expect(app.features[0]?.searchAdapterMissing).toBeUndefined();
  });

  test("options.searchAdapterMissing: true is included in every FeatureSchema", () => {
    const navFeature = (name: string) =>
      defineFeature(name, (r) => {
        r.nav({ id: "list", label: "List" });
      });
    const app = buildAppSchema(createRegistry([navFeature("orders"), navFeature("fleet")]), {
      searchAdapterMissing: true,
    });

    expect(app.features.length).toBeGreaterThan(0);
    expect(app.features.every((f) => f.searchAdapterMissing === true)).toBe(true);
  });

  test("Workspaces: definition and cross-feature navMembers are on AppSchema level", () => {
    const app = buildAppSchema(
      createRegistry([
        defineFeature("orders", (r) => {
          r.nav({ id: "list", label: "List" });
        }),
        defineFeature("fleet", (r) => {
          r.nav({ id: "vehicles", label: "Vehicles" });
        }),
        defineFeature("app", (r) => {
          r.workspace({
            id: "admin",
            label: "Admin",
            access: OPEN,
            nav: ["orders:nav:list", "fleet:nav:vehicles"],
            default: true,
          });
        }),
      ]),
    );

    expect(app.workspaces).toHaveLength(1);
    // Short id: the renderer matches it against the URL segment ("/admin/...").
    expect(app.workspaces?.[0]?.definition.id).toBe("admin");
    expect(app.workspaces?.[0]?.navMembers).toEqual(["orders:nav:list", "fleet:nav:vehicles"]);
  });

  // Each row: entity fields, then [field, property, expected projected value].
  test.each<[string, Record<string, unknown>, [string, string, unknown][]]>([
    [
      "function defaults are dropped, the type stays",
      { id: { type: "text", default: () => "would-be-runtime-id" }, title: { type: "text" } },
      [
        ["id", "default", undefined],
        ["id", "type", "text"],
      ],
    ],
    [
      "non-finite number defaults are dropped, shared sub-objects survive",
      (() => {
        const shared = { a: 1 };
        return {
          nan: { type: "number", default: Number.NaN },
          inf: { type: "number", default: Number.POSITIVE_INFINITY },
          ok: { type: "text", default: { x: shared, y: shared } },
        };
      })(),
      [
        ["nan", "default", undefined],
        ["inf", "default", undefined],
        ["ok", "default", { x: { a: 1 }, y: { a: 1 } }],
      ],
    ],
    [
      "literal defaults survive",
      {
        active: { type: "boolean", default: false },
        count: { type: "number", default: 0 },
        label: { type: "text", default: "" },
      },
      [
        ["active", "default", false],
        ["count", "default", 0],
        ["label", "default", ""],
      ],
    ],
    [
      "JSON-safe array/object defaults survive, functions and class instances do not",
      {
        tags: { type: "multiSelect", options: ["a", "b"], default: ["a"] },
        nested: { type: "text", default: { rows: [1, "x"], flag: true } },
        brokenFn: { type: "text", default: () => "x" },
        brokenClass: { type: "text", default: new Date() },
      },
      [
        ["tags", "default", ["a"]],
        ["nested", "default", { rows: [1, "x"], flag: true }],
        ["brokenFn", "default", undefined],
        ["brokenClass", "default", undefined],
      ],
    ],
    [
      // Without entity/labelField the options query hits `<feature>:query::list` (404).
      "reference entity, labelField and multiple",
      {
        parentId: { type: "reference", entity: "component", labelField: "name" },
        tags: { type: "reference", entity: "tag", labelField: "label", multiple: true },
      },
      [
        ["parentId", "type", "reference"],
        ["parentId", "entity", "component"],
        ["parentId", "labelField", "name"],
        ["tags", "entity", "tag"],
        ["tags", "multiple", true],
      ],
    ],
    [
      "filterable (drives the faceted filters)",
      {
        status: { type: "select", options: ["draft", "published"], filterable: true },
        name: { type: "text" },
      },
      [
        ["status", "filterable", true],
        ["name", "filterable", undefined],
      ],
    ],
    [
      "searchable (controls the EntityList default)",
      { title: { type: "text", searchable: true }, name: { type: "text" } },
      [
        ["title", "searchable", true],
        ["name", "searchable", undefined],
      ],
    ],
    [
      "select display",
      {
        priority: { type: "select", options: ["low", "high"], display: "radio" },
        state: { type: "select", options: ["open", "closed"] },
      },
      [
        ["priority", "display", "radio"],
        ["state", "display", undefined],
      ],
    ],
    [
      "multiSelect display/columns/maxRows",
      {
        tags: {
          type: "multiSelect",
          options: ["a", "b", "c"],
          display: "checkboxes",
          columns: 3,
          maxRows: 5,
        },
        categories: { type: "multiSelect", options: ["x", "y"] },
      },
      [
        ["tags", "display", "checkboxes"],
        ["tags", "columns", 3],
        ["tags", "maxRows", 5],
        ["categories", "display", undefined],
        ["categories", "columns", undefined],
        ["categories", "maxRows", undefined],
      ],
    ],
    [
      "select optionTones",
      {
        status: { type: "select", options: ["open", "closed"], optionTones: { closed: "bad" } },
        area: { type: "select", options: ["a", "b"] },
      },
      [
        ["status", "optionTones", { closed: "bad" }],
        ["area", "optionTones", undefined],
      ],
    ],
    [
      "text/longText multiline",
      {
        notes: { type: "text", multiline: { rows: 6 } },
        bio: { type: "text", multiline: true },
        title: { type: "text" },
        body: { type: "longText", multiline: true },
      },
      [
        ["notes", "multiline", { rows: 6 }],
        ["bio", "multiline", true],
        ["body", "multiline", true],
        ["title", "multiline", undefined],
      ],
    ],
    [
      "text writeOnly (the renderer picks the masked input from it)",
      { apiKey: { type: "text", sensitive: true, writeOnly: true }, plain: { type: "text" } },
      [
        ["apiKey", "writeOnly", true],
        ["plain", "writeOnly", undefined],
      ],
    ],
    [
      "number/date/timestamp/locatedTimestamp min/max/locale",
      {
        quantity: { type: "number", min: 0, max: 100 },
        birthday: { type: "date", min: "1900-01-01", max: "2026-08-28", locale: "de-DE" },
        startedAt: {
          type: "timestamp",
          min: "2020-01-01T00:00:00Z",
          max: "2030-01-01T00:00:00Z",
          locale: "de-DE",
        },
        pickupAt: {
          type: "locatedTimestamp",
          min: "2020-01-01T00:00:00",
          max: "2030-01-01T00:00:00",
          locale: "de-DE",
        },
      },
      [
        ["quantity", "min", 0],
        ["quantity", "max", 100],
        ["birthday", "min", "1900-01-01"],
        ["birthday", "max", "2026-08-28"],
        ["birthday", "locale", "de-DE"],
        ["startedAt", "min", "2020-01-01T00:00:00Z"],
        ["startedAt", "locale", "de-DE"],
        ["pickupAt", "max", "2030-01-01T00:00:00"],
        ["pickupAt", "locale", "de-DE"],
      ],
    ],
    [
      "image/images capture (rear or front camera)",
      {
        idPhoto: { type: "image", capture: "environment" },
        avatar: { type: "image" },
        gallery: { type: "images", capture: "user" },
      },
      [
        ["idPhoto", "capture", "environment"],
        ["avatar", "capture", undefined],
        ["gallery", "capture", "user"],
      ],
    ],
    [
      "number grouping (false only if declared)",
      { year: { type: "number", grouping: false }, plain: { type: "number" } },
      [
        ["year", "grouping", false],
        ["plain", "grouping", undefined],
      ],
    ],
    [
      // These must go through isJsonSafeValue() too, not only `default`.
      "functions one level deep in embedded derived/totals/totalsMatch/multiline are blocked",
      {
        lines: {
          type: "embedded",
          multiple: true,
          schema: { qty: { type: "number" } },
          derived: { amount: { op: "multiply", from: () => ["qty"] } },
          totals: [() => "amount"],
          totalsMatch: { amount: () => "invoiceTotal" },
        },
        multi: { type: "text", multiline: { rows: () => 4 } },
      },
      [
        ["lines", "derived", undefined],
        ["lines", "totals", undefined],
        ["lines", "totalsMatch", undefined],
        ["multi", "multiline", undefined],
      ],
    ],
    [
      // A non-JSON-safe sub-field value loses only that value, not the whole schema map.
      "embedded schema survives, a function on a sub-field is dropped",
      {
        lines: {
          type: "embedded",
          multiple: true,
          schema: {
            qty: { type: "number", required: true, default: () => 1 },
            amount: { type: "money" },
          },
        },
      },
      [["lines", "schema", { qty: { type: "number", required: true }, amount: { type: "money" } }]],
    ],
  ])("field projection: %s", (_name, fields, expected) => {
    const projected = projectEntity({ fields }).fields;
    for (const [field, property, value] of expected) {
      expect(projected[field]?.[property], `${field}.${property}`).toEqual(value);
    }
  });

  test("MultiSelectFieldDef: all keys are intentionally accounted for in projectField", () => {
    // Typecheck guard: a new MultiSelectFieldDef key missing from these lists stops
    // `_allKeysClassified` from compiling.
    const FORWARDED_KEYS = [
      "type",
      "required",
      "filterable",
      "options",
      "display",
      "columns",
      "maxRows",
      "optionsAvailabilityQuery",
      "default", // array-valued for multiSelect — projectField's
      // isJsonSafeValue() now recurses into arrays/plain
      // objects instead of only string/number/boolean/null.
      "sensitive", // write-response redaction server-side AND the renderer's prefill block
      "visibleWhen",
      "requiredWhen",
    ] as const;

    const SERVER_ONLY_KEYS = [
      "access", // server-side authz check, not a renderer concern
      "pii", // PII classification, drives crypto/storage — not client-relevant
      "userOwned", // same: subject-key annotation, server/crypto-only
      "tenantOwned", // same: subject-key annotation, server/crypto-only
      "recordOwned", // same: subject-key annotation, server/crypto-only
      "anonymize", // retention-cleanup callback, never serializable to JSON
      "allowPlaintext", // PII-audit reason string, not a renderer concern
      "lookupable", // blind-index equality lookup, server-side query concern
      "subjectRef", // GDPR-hook-coverage marker, not a renderer concern
      "description", // AI-agent manifest hint, never rendered to the user
    ] as const;

    const FORM_ONLY_KEYS = [
      "optionsQuery", // actionForm/configEdit fields only; entity fields reject it at boot
      "optionsQueryPayload", // same
    ] as const;

    type Classified =
      | (typeof FORWARDED_KEYS)[number]
      | (typeof SERVER_ONLY_KEYS)[number]
      | (typeof FORM_ONLY_KEYS)[number];
    const _allKeysClassified: Exclude<keyof MultiSelectFieldDef, Classified> extends never
      ? true
      : never = true;

    const projected = projectEntity({
      fields: {
        tags: {
          type: "multiSelect",
          required: true,
          filterable: true,
          options: ["a", "b"],
          default: ["a"],
          display: "checkboxes",
          columns: 2,
          maxRows: 4,
          optionsAvailabilityQuery: "ent:query:tag-availability",
          sensitive: true,
          visibleWhen: { field: "kind", eq: "a" },
          requiredWhen: { field: "kind", eq: "a" },
          access: { read: ["admin"] },
          pii: true,
          userOwned: { ownerField: "authorId" },
          tenantOwned: true,
          anonymize: () => "[ANONYMIZED]",
          allowPlaintext: "is_business_data",
          lookupable: true,
          subjectRef: true,
          description: "tags for the thing",
        },
      },
    }).fields["tags"] as Record<string, unknown>;

    for (const key of FORWARDED_KEYS) expect(projected[key]).toBeDefined();
    for (const key of SERVER_ONLY_KEYS) expect(projected[key]).toBeUndefined();
  });

  test.each([0, -3, 2.5])("multiline.rows %p fails the build with the field name", (rows) => {
    const notes = { type: "text", multiline: { rows } };
    expect(() => projectEntity({ fields: { notes } })).toThrow(
      /"thing" field "notes": multiline\.rows must be a positive integer/,
    );
  });

  test("multiline.rows 0 on a configEdit screen field fails the build", () => {
    const build = () =>
      schemaOf("cfg", (r) => {
        r.config({ keys: { note: createTenantConfig("text", { default: "" }) } });
        r.screen({
          id: "settings",
          type: "configEdit",
          scope: "tenant",
          configKeys: { note: "cfg:config:note" },
          fields: { note: { type: "text", multiline: { rows: 0 } } } as never,
          layout: { sections: [{ title: "Basics", fields: ["note"] }] } as never,
        });
      });
    expect(build).toThrow(
      /"cfg:settings" field "note": multiline\.rows must be a positive integer/,
    );
  });

  test("a generated settings screen keeps writeOnly on a secret config key's field", () => {
    const { schema } = schemaOf("vault", (r) => {
      r.config({
        keys: {
          stripeSecret: createSystemConfig("text", {
            write: access.systemAdmin,
            backing: "secrets",
            mask: { title: "vault.stripe-secret" },
          }),
        },
      });
    });
    const screens = schema.features.flatMap((feature) => feature.screens ?? []);
    const settings = screens.find((candidate) => candidate.type === "configEdit");
    if (settings?.type !== "configEdit") throw new Error("no generated configEdit screen");
    expect(settings.fields["stripe-secret"]).toMatchObject({ type: "text", writeOnly: true });
  });

  test("hand-written configEdit fields over an encrypted-at-rest key are writeOnly", () => {
    const { feature } = schemaOf("vault", (r) => {
      r.config({
        keys: {
          hookToken: createSystemConfig("text", { write: access.systemAdmin, backing: "secrets" }),
          note: createSystemConfig("text", { write: access.systemAdmin }),
        },
      });
      r.screen({
        id: "vault-settings",
        type: "configEdit",
        scope: "system",
        configKeys: { hookToken: "vault:config:hook-token", note: "vault:config:note" },
        fields: { hookToken: { type: "text" }, note: { type: "text" } },
        layout: { sections: [{ title: "Vault", fields: ["hookToken", "note"] }] },
      });
    });
    const settings = feature.screens.find((candidate) => candidate.id === "vault-settings");
    if (settings?.type !== "configEdit") throw new Error("no configEdit screen");
    expect(settings.fields["hookToken"]).toMatchObject({ type: "text", writeOnly: true });
    expect(settings.fields["note"]).not.toHaveProperty("writeOnly");
  });

  test("number unit (static and sibling-field form) and defaultCurrency survive", () => {
    const projected = projectEntity({
      defaultCurrency: "USD",
      fields: {
        distance: { type: "number", unit: "mi" },
        mileage: { type: "number", unit: { field: "mileageUnit" } },
        mileageUnit: { type: "text" },
        count: { type: "number" },
        bogus: { type: "number", unit: { field: () => "km" } },
      },
    });

    expect(projected.defaultCurrency).toBe("USD");
    expect(projected.fields["distance"]?.["unit"]).toBe("mi");
    expect(projected.fields["mileage"]?.["unit"]).toEqual({ field: "mileageUnit" });
    expect(projected.fields["count"]?.["unit"]).toBeUndefined();
    expect(projected.fields["bogus"]?.["unit"]).toBeUndefined();
    expect(JSON.parse(JSON.stringify(projected))).toEqual(projected);
  });

  test("entity lockedWhen survives so the client can show locked records read-only", () => {
    const projected = projectEntity({
      fields: { status: { type: "text" } },
      lockedWhen: { field: "status", eq: "closed" },
    });
    expect(projected.lockedWhen).toEqual({ field: "status", eq: "closed" });
  });

  test.each(["lockedWhen", "defaultCurrency"])("entity without %s omits the key", (key) => {
    expect(key in projectEntity({ fields: { label: { type: "text" } } })).toBe(false);
  });

  test.each([{ kind: "tenant" }, { kind: "literal", code: "USD" }])(
    "money field's currency declaration %p survives",
    (currency) => {
      const projected = projectEntity({
        defaultCurrency: "USD",
        fields: { price: { type: "money", currency }, cost: { type: "money" } },
      });

      expect(projected.fields["price"]?.["currency"]).toEqual(currency);
      expect(projected.fields["cost"]?.["currency"]).toBeUndefined();
      expect(JSON.parse(JSON.stringify(projected))).toEqual(projected);
    },
  );

  test("text format, locatedBy, accept/maxSize, image variants and decimal scale survive", () => {
    const variants = { thumb: { fit: "cover", size: { width: 120, height: 120 } } };
    const { fields } = projectEntity({
      fields: {
        secret: { type: "text", format: "password" },
        pickupAt: { type: "timestamp", locatedBy: "pickupTz" },
        pickupTz: { type: "tz" },
        contract: { type: "file", accept: ["application/pdf"], maxSize: "5mb" },
        photo: { type: "image", accept: ["image/*"], maxSize: "10mb", variants },
        positions: {
          type: "embedded",
          multiple: true,
          schema: { price: { type: "decimal", scale: 2 } },
        },
      },
    });

    expect(fields["secret"]?.["format"]).toBe("password");
    expect(fields["pickupAt"]?.["locatedBy"]).toBe("pickupTz");
    expect(fields["contract"]?.["accept"]).toEqual(["application/pdf"]);
    expect(fields["contract"]?.["maxSize"]).toBe("5mb");
    expect(fields["photo"]?.["accept"]).toEqual(["image/*"]);
    expect(fields["photo"]?.["variants"]).toEqual({
      thumb: { fit: "cover", size: { width: 120, height: 120 } },
    });
    const positions = fields["positions"]?.["schema"] as Fields;
    expect(positions["price"]?.["scale"]).toBe(2);
  });

  test("embedded: minItems/maxItems/derived/totals/totalsMatch/schema survive", () => {
    const { fields } = projectEntity({
      fields: {
        lines: {
          type: "embedded",
          multiple: true,
          schema: {
            qty: { type: "number", required: true },
            amount: { type: "money" },
            status: { type: "select", options: ["open", "closed"] },
          },
          minItems: 1,
          maxItems: 20,
          derived: { amount: { op: "multiply", from: ["qty", "unitPrice"] } },
          totals: ["amount"],
          totalsMatch: { amount: "invoiceTotal" },
        },
      },
    });

    expect(fields["lines"]?.["minItems"]).toBe(1);
    expect(fields["lines"]?.["maxItems"]).toBe(20);
    expect(fields["lines"]?.["derived"]).toEqual({
      amount: { op: "multiply", from: ["qty", "unitPrice"] },
    });
    expect(fields["lines"]?.["totals"]).toEqual(["amount"]);
    expect(fields["lines"]?.["totalsMatch"]).toEqual({ amount: "invoiceTotal" });
    // Without `schema` computeEditViewModel iterates undefined and the screen crashes.
    const schema = fields["lines"]?.["schema"] as Fields;
    expect(Object.keys(schema)).toEqual(["qty", "amount", "status"]);
    expect(schema).toEqual({
      qty: { type: "number", required: true },
      amount: { type: "money" },
      status: { type: "select", options: ["open", "closed"] },
    });
  });

  test("AppSchema is safe through a JSON.stringify roundtrip", () => {
    const { schema } = schemaOf("ent", (r) => {
      r.entity({
        name: "thing",
        fields: {
          id: { type: "text", default: () => "x" },
          tags: {
            type: "multiSelect",
            options: ["a", "b"],
            display: "checkboxes",
            columns: 3,
            maxRows: 5,
          },
        },
      } as unknown as EntityDefinition);
      r.nav({ id: "n", label: "N" });
      r.workspace({ id: "ws", label: "Ws", access: OPEN });
    });
    const parsed = JSON.parse(JSON.stringify(schema));

    expect(parsed.features[0].featureName).toBe("ent");
    expect(parsed.features[0].entities.thing.fields.tags).toMatchObject({
      display: "checkboxes",
      columns: 3,
      maxRows: 5,
    });
  });

  test("FormatSpec renderers and FieldCondition row actions survive the JSON roundtrip", () => {
    const action = (id: string, visible: FieldCondition) => ({
      kind: "navigate" as const,
      id,
      label: id,
      screen: "detail",
      visible,
    });
    const { schema } = schemaOf("ev", (r) => {
      r.entity({
        name: "event",
        table: "events",
        fields: {
          id: { type: "text" },
          startedAt: { type: "timestamp" },
          status: { type: "text" },
          priority: { type: "number" },
        },
      } as unknown as EntityDefinition);
      r.screen(
        listScreen(
          "list",
          "event",
          [
            "id",
            { field: "startedAt", renderer: { format: "timestamp" as const } },
            { field: "priority", renderer: { format: "priority" as const, prefix: "P" } },
            { field: "status" },
          ],
          {
            rowActions: [
              { ...action("open", { field: "status", ne: "archived" }), rowClick: true },
              action("archive", { field: "status", eq: "open" }),
              action("always", true),
            ],
          },
        ),
      );
    });
    const roundTripped = JSON.parse(JSON.stringify(schema));

    // toEqual ignores undefined properties and would miss a silent drop by JSON.stringify.
    expect(roundTripped).toStrictEqual(schema);
    const screen = roundTripped.features[0]?.screens[0];
    expect(screen.columns[1].renderer).toEqual({ format: "timestamp" });
    expect(screen.columns[2].renderer).toEqual({ format: "priority", prefix: "P" });
    const [open, archive, always] = screen.rowActions;
    expect(open.visible).toEqual({ field: "status", ne: "archived" });
    expect(open.rowClick).toBe(true);
    expect(archive.visible).toEqual({ field: "status", eq: "open" });
    expect(always.visible).toBe(true);
  });

  test("derivedFields are projected with valueType and without the derive fn", () => {
    // Without them computeListViewModel throws "references unknown field".
    const { schema, feature } = schemaOf("credit", (r) => {
      r.entity({
        name: "contract",
        table: "contracts",
        fields: { name: { type: "text" } },
        derivedFields: {
          phase: { valueType: "text", derive: () => "saving" },
          balance: { valueType: "decimal", derive: () => 0 },
        },
      } as unknown as EntityDefinition);
      r.screen(listScreen("list", "contract", ["name", "phase", "balance"]));
    });
    const derived = feature.entities["contract"]?.derivedFields;

    expect(derived?.["phase"]?.valueType).toBe("text");
    expect(derived?.["balance"]?.valueType).toBe("decimal");
    expect(derived?.["phase"]).not.toHaveProperty("derive");
    expect(findNonJsonSafePath(schema, "schema")).toBeNull();
  });

  // searchable/sortable/paginated are derived from the query's Zod schema, not authored.
  test.each([
    [
      "search/sort/cursor in the schema become capabilities",
      z.object({
        search: z.string().optional(),
        sort: z.string().optional(),
        cursor: z.string().optional(),
      }),
      {},
      { searchable: true, sortable: true, paginated: true },
    ],
    [
      "a schema without them derives no capability",
      z.object({}),
      {},
      { searchable: false, sortable: false, paginated: false },
    ],
    [
      "a non-ZodObject schema (z.union) derives none and does not throw",
      z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]),
      {},
      { searchable: false, sortable: false, paginated: false },
    ],
    [
      "author-written searchable:false survives a schema that accepts search",
      z.object({ search: z.string().optional() }),
      { searchable: false },
      { searchable: false },
    ],
  ])("projectionList: %s", (_name, schema, authored, expected) => {
    const { feature } = schemaOf("ledger", (r) => {
      r.queryHandler(stubQuery("schedule:list", { schema }));
      r.screen(
        projectionList("schedule-list", "ledger:query:schedule:list", ["description"], authored),
      );
    });

    expect(feature.screens[0]).toMatchObject(expected);
  });

  test.each([
    [
      "without searchable fields derives searchable: false",
      textEntity("plain", ["name"], "plain_things"),
      false,
    ],
    [
      "with a searchable field derives searchable: true",
      createEntity({
        name: "searchable",
        table: "searchable_things",
        fields: {
          name: createTextField({ personal: false, reason: "test_fixture", searchable: true }),
        },
      }),
      true,
    ],
  ])("projectionList over an entity list query: entity %s", (_name, entity, searchable) => {
    const entityName = entity.name;
    const { feature } = schemaOf("ledger", (r) => {
      r.entity(entity);
      r.queryHandler(defineEntityListHandler(entityName, entity, { access: OPEN }));
      r.screen(projectionList("thing-list", `ledger:query:${entityName}:list`, ["name"]));
    });
    const screen = feature.screens.find((candidate) => candidate.id === "thing-list") as
      | ProjectionListScreenDefinition
      | undefined;

    expect(screen?.searchable).toBe(searchable);
  });
});

describe("findNonJsonSafePath", () => {
  test("finds a function outside PlatformComponent slots with a path", () => {
    const schema = { features: [{ label: () => "nope" }] };
    expect(findNonJsonSafePath(schema, "schema")).toBe("schema.features[0].label");
  });

  test("PlatformComponent slots ({ react, native }) are opaque: functions allowed", () => {
    const schema = {
      features: [{ screens: [{ id: "s1", component: { react: () => null } }] }],
    };
    expect(findNonJsonSafePath(schema, "schema")).toBeNull();
  });

  test("catches undefined, bigint, and class instances", () => {
    expect(findNonJsonSafePath({ a: undefined }, "schema")).toBe("schema.a");
    expect(findNonJsonSafePath({ a: 1n }, "schema")).toBe("schema.a");
    expect(findNonJsonSafePath({ a: new Map() }, "schema")).toBe("schema.a");
    expect(findNonJsonSafePath({ a: Number.NaN }, "schema")).toBe("schema.a");
  });

  test("normal JSON schema passes without finding anything", () => {
    expect(
      findNonJsonSafePath({ features: [{ name: "x", count: 3, on: true, opt: null }] }, "schema"),
    ).toBeNull();
  });
});
