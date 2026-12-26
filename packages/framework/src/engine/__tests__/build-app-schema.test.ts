// The projection must drop functions and validators (JSON safety), otherwise server
// runtime would enter the browser bundle.

import { describe, expect, test } from "bun:test";
import type { FieldCondition } from "@cosmicdrift/kumiko-types/field-state-conditions";
import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { findNonJsonSafePath } from "../app-schema-json-safety.ts";
import { access, createSystemConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { defineEntityListHandler } from "../entity-handlers.ts";
import { createEntity, createTextField } from "../factories.ts";
import { createRegistry } from "../registry.ts";
import { stripDisabledFeaturesFromAppSchema } from "../strip-disabled-features-from-app-schema.ts";
import type { EntityListScreenDefinition } from "../types/screen.ts";
import { ANY_USER, appSchemaOf, component, featureOf, looseEntity } from "./_schema-fixtures.ts";
import {
  listScreen,
  projectionList,
  schemaOf,
  screenOf,
  stubQuery,
  textEntity,
} from "./boot-fixtures.ts";

const navFeature = (name: string, id: string) =>
  defineFeature(name, (r) => {
    r.nav({ id, label: "List" });
  });
const orders = navFeature("orders", "list");
const fleet = navFeature("fleet", "vehicles");

describe("buildAppSchema", () => {
  test("each feature is projected with its own featureName", () => {
    const listFeature = (name: string, entity: string, column: string) =>
      defineFeature(name, (r) => {
        r.entity(textEntity(entity, [column]));
        r.screen(listScreen("list", entity, [column]));
        r.nav({ id: "list", label: "List" });
      });
    const app = appSchemaOf([
      listFeature("orders", "order", "label"),
      listFeature("fleet", "vehicle", "plate"),
    ]);

    expect(app.features.map((feature) => feature.featureName).sort()).toEqual(["fleet", "orders"]);
    expect(featureOf(app, "orders").screens).toHaveLength(1);
    expect(featureOf(app, "orders").navs).toHaveLength(1);
    expect(Object.keys(featureOf(app, "orders").entities)).toEqual(["order"]);
    expect(Object.keys(featureOf(app, "fleet").entities)).toEqual(["vehicle"]);
  });

  // An explicit `undefined` nav key is a real value that findNonJsonSafePath flags at boot.
  test.each([
    [{}],
    [{ parent: "billing:nav:overview" }],
    [{ icon: "receipt" as const, order: 10 }],
  ])("r.screen({ nav }) sugar with %j adds no other optional nav field", (optional) => {
    const { schema, feature } = schemaOf("billing", (r) => {
      r.screen({
        id: "page",
        type: "custom",
        renderer: component("Page"),
        nav: { label: "Invoices", ...optional },
      });
    });
    expect(feature.navs?.[0]).toMatchObject({ label: "Invoices", ...optional });
    for (const key of ["parent", "icon", "order"].filter((name) => !(name in optional))) {
      expect(feature.navs?.[0]).not.toHaveProperty(key);
    }
    expect(findNonJsonSafePath(schema, "schema")).toBeNull();
  });

  test("r.nav with `icon: undefined` leaves no undefined behind", () => {
    const { schema } = schemaOf("undef-nav", (r) =>
      r.nav({ id: "x", label: "X", icon: undefined }),
    );
    expect(findNonJsonSafePath(schema, "schema")).toBeNull();
  });

  // The client resolves labels via t(label) verbatim, so re-prefixing would break the lookup.
  test("r.translations is placed verbatim in FeatureSchema.translations", () => {
    const keys = { "cap-counter:nav.cap-list": { de: "Limits", en: "Caps" } };
    const { feature } = schemaOf("cap-counter", (r) => r.translations({ keys: { ...keys } }));
    expect(feature.translations).toEqual(keys);
  });

  test.each([
    ["dormant", { dormant: true }],
    ["detailFor (screen id stays unqualified)", { detailFor: "lease" }],
  ])("custom screen's %s survives the projection", (_name, flags) => {
    const { feature } = schemaOf("property", (r) => {
      r.entity(textEntity("lease", ["name"]));
      r.screen({ id: "lease-detail", type: "custom", renderer: component("Lease"), ...flags });
    });
    expect(feature.screens[0]).toMatchObject({ id: "lease-detail", ...flags });
  });

  test("absent translations, searchAdapterMissing and workspaces are omitted", () => {
    const app = appSchemaOf([orders]);
    expect(app.features[0]?.translations).toBeUndefined();
    expect(app.features[0]?.searchAdapterMissing).toBeUndefined();
    expect(app.workspaces).toBeUndefined();
  });

  test.each([
    [false, undefined],
    [true, true],
  ])("searchAdapterMissing: %p is %p on every feature", (searchAdapterMissing, projected) => {
    const app = appSchemaOf([orders, fleet], { searchAdapterMissing });
    expect(app.features.map((feature) => feature.searchAdapterMissing)).toStrictEqual([
      projected,
      projected,
    ]);
  });

  test("workspace definition and cross-feature navMembers are on AppSchema level", () => {
    const nav = ["orders:nav:list", "fleet:nav:vehicles"];
    const shell = defineFeature("app", (r) => {
      r.workspace({ id: "admin", label: "Admin", access: ANY_USER, nav, default: true });
    });
    // Short id: the renderer matches it against the URL segment ("/admin/...").
    expect(appSchemaOf([orders, fleet, shell]).workspaces).toMatchObject([
      { definition: { id: "admin" }, navMembers: nav },
    ]);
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
    const screens = schema.features.flatMap((feature) => feature.screens);
    expect(screenOf(screens, "vault-system", "configEdit").fields["stripe-secret"]).toMatchObject({
      type: "text",
      writeOnly: true,
    });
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
    const { fields } = screenOf(feature.screens, "vault-settings", "configEdit");
    expect(fields["hookToken"]).toMatchObject({ type: "text", writeOnly: true });
    expect(fields["note"]).not.toHaveProperty("writeOnly");
  });

  // toEqual ignores undefined properties and would miss a silent drop by JSON.stringify.
  test("fields, workspaces, renderers and row actions survive the JSON roundtrip", () => {
    const action = (id: string, visible: FieldCondition) =>
      ({ kind: "navigate", id, label: id, screen: "detail", visible }) as const;
    const columns: EntityListScreenDefinition["columns"] = [
      { field: "startedAt", renderer: { format: "timestamp" } },
      { field: "priority", renderer: { format: "priority", prefix: "P" } },
      { field: "status" },
    ];
    const rowActions = [
      { ...action("open", { field: "status", ne: "archived" }), rowClick: true },
      action("archive", { field: "status", eq: "open" }),
      action("always", true),
    ];
    const { schema } = schemaOf("ev", (r) => {
      r.entity(
        looseEntity("event", {
          id: { type: "text", default: () => "x" },
          startedAt: { type: "timestamp" },
          status: { type: "text" },
          priority: { type: "number" },
        }),
      );
      r.screen(listScreen("list", "event", columns, { rowActions }));
      r.nav({ id: "n", label: "N" });
      r.workspace({ id: "ws", label: "Ws", access: ANY_USER });
    });
    const roundTripped = JSON.parse(JSON.stringify(schema));

    expect(roundTripped).toStrictEqual(schema);
    expect(roundTripped.features[0]).toMatchObject({
      featureName: "ev",
      screens: [{ columns, rowActions }],
    });
  });

  // searchable/sortable/paginated are derived from the query's Zod schema, not authored.
  const param = z.string().optional();
  const noCapability = { searchable: false, sortable: false, paginated: false };
  test.each([
    [
      "search/sort/cursor in the schema become capabilities",
      z.object({ search: param, sort: param, cursor: param }),
      {},
      { searchable: true, sortable: true, paginated: true },
    ],
    ["a schema without them derives no capability", z.object({}), {}, noCapability],
    [
      "a non-ZodObject schema (z.union) derives none and does not throw",
      z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]),
      {},
      noCapability,
    ],
    [
      "author-written searchable:false survives a schema that accepts search",
      z.object({ search: param }),
      { searchable: false },
      { searchable: false },
    ],
  ])("projectionList: %s", (_name, schema, authored, expected) => {
    const { feature } = schemaOf("ledger", (r) => {
      r.queryHandler(stubQuery("schedule:list", { schema }));
      r.screen(projectionList("schedules", "ledger:query:schedule:list", ["note"], authored));
    });
    expect(feature.screens[0]).toMatchObject(expected);
  });

  test.each([false, true])(
    "projectionList over an entity list whose field is searchable: %p is as searchable",
    (searchable) => {
      const name = createTextField({ personal: false, reason: "test_fixture", searchable });
      const entity = createEntity({ name: "thing", table: "things", fields: { name } });
      const { feature } = schemaOf("ledger", (r) => {
        r.entity(entity);
        r.queryHandler(defineEntityListHandler("thing", entity, { access: ANY_USER }));
        r.screen(projectionList("thing-list", "ledger:query:thing:list", ["name"]));
      });
      expect(screenOf(feature.screens, "thing-list", "projectionList").searchable).toBe(searchable);
    },
  );

  test.each([
    projectionList("things", "ledger:query:thing:all", ["name"]),
    listScreen("things", "thing", ["name"]),
  ])("$type: `table: { export: undefined }` leaves no undefined behind", (screen) => {
    const table = { export: undefined, density: { default: "compact" } } as const;
    const { schema, feature } = schemaOf("ledger", (r) => {
      r.entity(textEntity("thing", ["name"], "export_listed_things"));
      r.queryHandler(stubQuery("thing:all"));
      r.screen({ ...screen, table });
    });
    const projected = screenOf(feature.screens, "things", screen.type);
    expect(projected).toHaveProperty("table", { density: { default: "compact" } });
    expect(findNonJsonSafePath(schema, "schema")).toBeNull();
  });

  test("`table: { density: undefined }` leaves no undefined behind", () => {
    const { schema, feature } = schemaOf("ledger", (r) => {
      r.entity(textEntity("thing", ["name"], "density_listed_things"));
      r.screen({
        ...listScreen("things", "thing", ["name"]),
        table: { export: undefined, density: undefined, columnPicker: false },
      });
    });
    expect(screenOf(feature.screens, "things", "entityList")).toHaveProperty("table", {
      columnPicker: false,
    });
    expect(findNonJsonSafePath(schema, "schema")).toBeNull();
  });
});

describe("buildAppSchema — named filter roles on entityList screens", () => {
  const auditor = { roles: ["Auditor"] };
  const anyone = { roles: ["User"] };
  const open = { id: "open", label: "a" };
  const audit = { id: "audit", label: "b" };
  const everyone = { id: "everyone", label: "c" };

  test.each<[string, EntityListScreenDefinition["namedFilters"], unknown]>([
    [
      "the entity filter's full access rule rides on the ref, no rule stays open",
      [open, audit, everyone],
      [open, { ...audit, access: auditor }, { ...everyone, access: ANY_USER }],
    ],
    [
      "an authored access value cannot widen the entity's rule",
      [
        { ...audit, access: anyone },
        { ...open, access: anyone },
      ],
      [{ ...audit, access: auditor }, open],
    ],
  ])("%s", (_name, namedFilters, expected) => {
    const { feature } = schemaOf("shop", (r) => {
      r.entity({
        ...textEntity("ticket", ["status"]),
        namedFilters: {
          open: { filters: () => [] },
          audit: { access: auditor, filters: () => [] },
          everyone: { access: ANY_USER, filters: () => [] },
        },
      });
      r.screen(listScreen("tickets", "ticket", ["status"], { namedFilters }));
    });
    expect(screenOf(feature.screens, "tickets", "entityList").namedFilters).toEqual(
      expected as never,
    );
  });
});

describe("buildAppSchema — queryLiveEntities", () => {
  const rowsQuery = (name: string, rest: Partial<QueryHandlerDef> = {}) => ({
    ...stubQuery(name),
    ...rest,
  });
  const content = defineFeature("content", (r) => {
    r.entity(textEntity("banner", ["label"]));
    r.queryHandler(rowsQuery("banner:overview", { liveEntities: ["banner"] }));
    r.queryHandler(rowsQuery("banner:plain"));
    r.queryHandler(rowsQuery("banner:internal", { dispatchOnly: true, liveEntities: ["banner"] }));
  });
  const other = defineFeature("other", (r) => {
    r.queryHandler(rowsQuery("thing:list"));
  });

  test("the handler's entity and its liveEntities by dispatched query QN, no dispatchOnly query", () => {
    const app = appSchemaOf([content, other]);
    expect(featureOf(app, "content").queryLiveEntities).toEqual({
      "content:query:banner:overview": ["banner"],
      "content:query:banner:plain": ["banner"],
    });
    expect(featureOf(app, "other").queryLiveEntities).toBeUndefined();

    const registry = createRegistry([content, other]);
    const stripped = stripDisabledFeaturesFromAppSchema(app, registry, ["content"]);
    expect(featureOf(stripped, "content").queryLiveEntities).toBeUndefined();
  });

  test("a camelCase entity keeps its name, the QN is kebab", () => {
    const { feature } = schemaOf("graph", (r) => {
      r.entity(textEntity("driverNode", ["label"]));
      r.queryHandler(rowsQuery("driverNode:list", { liveEntities: ["scenario"] }));
      r.entity(textEntity("scenario", ["label"]));
    });
    expect(feature.queryLiveEntities).toEqual({
      "graph:query:driver-node:list": ["scenario", "driverNode"],
    });
  });
});

describe("findNonJsonSafePath", () => {
  test.each<[string, unknown, string | null]>([
    ["a function", { features: [{ label: () => "nope" }] }, "schema.features[0].label"],
    ["undefined", { a: undefined }, "schema.a"],
    ["a bigint", { a: 1n }, "schema.a"],
    ["a class instance", { a: new Map() }, "schema.a"],
    ["NaN", { a: Number.NaN }, "schema.a"],
    // PlatformComponent slots ({ react, native }) are opaque.
    ["a component's function", { screens: [{ component: { react: () => null } }] }, null],
    ["plain JSON", { features: [{ name: "x", count: 3, on: true, opt: null }] }, null],
  ])("%s", (_name, value, path) => {
    expect(findNonJsonSafePath(value, "schema")).toBe(path);
  });
});
