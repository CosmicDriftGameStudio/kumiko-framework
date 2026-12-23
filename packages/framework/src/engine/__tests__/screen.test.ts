import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { defineEntityListHandler } from "../entity-handlers.ts";
import { createDerivedField, createEntity } from "../factories.ts";
import { createRegistry } from "../registry.ts";
import type {
  EditRelatedListSection,
  EditSectionSpec,
  EditWriteFormInlineSection,
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
} from "../types/screen.ts";
import {
  booting,
  listScreen,
  projectionDetail,
  projectionList,
  stubQuery,
  stubWrite,
  textEntity,
  validateBoot,
} from "./boot-fixtures.ts";
import { plaintextText } from "./plaintext-fields.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];

const DETAIL = "app:query:foo:detail";
const LIST = "app:query:foo:list";
const PRODUCT_LIST = listScreen("product-list", "product", ["name"]);
const STATUS_FACET = {
  field: "status",
  type: "select",
  label: "Status",
  options: [{ value: "active", label: "Active" }],
} as const;
const SEARCH_SCHEMA = z.object({ search: z.string().optional() });
const FILTERS_SCHEMA = z.object({ filters: z.array(z.object({})).optional() });
const FILTER_SCHEMA = z.object({ filter: z.unknown().optional() });

function productEntity() {
  return textEntity("product", ["name", "sku"], "products");
}

function derivedProductEntity() {
  return createEntity({
    name: "product",
    table: "derived_products",
    fields: { name: plaintextText },
    derivedFields: {
      summary: createDerivedField({ valueType: "text", derive: (row) => String(row["name"]) }),
    },
  });
}

function shop(...screens: ScreenDefinition[]) {
  return defineFeature("shop", (r) => {
    r.entity(productEntity());
    for (const screen of screens) r.screen(screen);
  });
}

function detail(screen: Partial<ProjectionDetailScreenDefinition>) {
  return projectionDetail("x", DETAIL, ["name"], screen);
}

function sections(...list: EditSectionSpec[]) {
  return { layout: { sections: list } };
}

function relatedList(extra: Partial<EditRelatedListSection> = {}): EditRelatedListSection {
  return { kind: "relatedList", title: "s", query: LIST, columns: ["name"], ...extra };
}

function writeForm(extra: Partial<EditWriteFormInlineSection> = {}): EditWriteFormInlineSection {
  return {
    kind: "writeForm",
    title: "s",
    fieldDefs: { name: plaintextText },
    fields: ["name"],
    handler: "app:write:save",
    ...extra,
  };
}

function detailFeature(
  screen: Partial<ProjectionDetailScreenDefinition>,
  listSchema: z.ZodType = z.object({}),
) {
  return defineFeature("app", (r) => {
    r.queryHandler(stubQuery("foo:detail", { result: {} }));
    r.queryHandler(stubQuery("foo:list", { schema: listSchema }));
    r.writeHandler(stubWrite("save", { access: { roles: ["Admin"] }, data: null }));
    r.writeHandler(stubWrite("sync", { access: { roles: ["Admin"] }, data: null }));
    r.screen(detail(screen));
  });
}

const billing = defineFeature("billing", (r) => {
  r.entity(textEntity("invoice", ["name"], "invoices"));
  r.screen({
    id: "invoice-detail",
    type: "custom",
    renderer: { react: { __component: "stub" } },
    detailFor: "invoice",
  });
});

describe("r.screen() — registration", () => {
  test("stores an entityList screen on the FeatureDefinition", () => {
    const feature = shop(listScreen("product-list", "product", ["name", "sku"]));
    expect(feature.screens["product-list"]).toMatchObject({ type: "entityList" });
  });

  test("stores a projectionList screen bound to an explicit (cross-feature) query", () => {
    const feature = defineFeature("app", (r) => {
      r.screen(
        projectionList("rent-list", "ledger:query:schedule:list", [
          { field: "description", label: "app:col.desc" },
          {
            field: "amount",
            label: "app:col.amount",
            renderer: { react: { __component: "EuroCell" } },
          },
        ]),
      );
    });
    expect(feature.screens["rent-list"]).toMatchObject({
      type: "projectionList",
      query: "ledger:query:schedule:list",
    });
  });

  test("stores a projectionDetail screen bound to an explicit query", () => {
    const feature = defineFeature("app", (r) => {
      r.screen(projectionDetail("rent-detail", "ledger:query:schedule:detail", ["description"]));
    });
    expect(feature.screens["rent-detail"]).toMatchObject({
      type: "projectionDetail",
      query: "ledger:query:schedule:detail",
    });
  });

  test("stores an entityEdit screen with sections + conditional fields", () => {
    const feature = shop({
      id: "product-edit",
      type: "entityEdit",
      entity: "product",
      layout: {
        sections: [
          {
            title: "shop:section.basics",
            columns: 2,
            fields: ["name", { field: "sku", readOnly: { field: "sku", ne: null } }],
          },
        ],
      },
    });
    const screen = feature.screens["product-edit"];
    if (screen?.type !== "entityEdit") throw new Error("not an entityEdit screen");
    expect(screen.layout.sections).toHaveLength(1);
  });

  test("stores a custom screen with a renderer + routes", () => {
    const feature = defineFeature("dashboard", (r) => {
      r.screen({
        id: "overview",
        type: "custom",
        renderer: { react: { __component: "dashboard-overview" } },
        routes: [{ path: "/revenue", component: { react: { __component: "revenue" } } }],
      });
    });
    const screen = feature.screens["overview"];
    if (screen?.type !== "custom") throw new Error("not a custom screen");
    expect(screen.routes).toHaveLength(1);
  });

  test("rejects duplicate screen ids within the same feature", () => {
    expect(() =>
      shop(PRODUCT_LIST, {
        id: "product-list",
        type: "entityEdit",
        entity: "product",
        layout: { sections: [] },
      }),
    ).toThrow(/already registered/);
  });

  test("rejects non-kebab-case screen ids", () => {
    expect(() => shop(listScreen("productList", "product", ["name"]))).toThrow(/kebab-case/);
  });

  test("accepts kebab-case screen ids", () => {
    expect(() => shop(PRODUCT_LIST)).not.toThrow();
  });
});

describe("validateBoot — projectionList and projectionDetail screens", () => {
  test.each([
    ["empty columns", projectionList("x", "app:query:foo:list", []), /empty columns list/i],
    ["an empty query", projectionList("x", "", ["name"]), /empty or non-string query/i],
  ])("rejects a projectionList with %s", (_name, screen, message) => {
    const boot = booting("app", (r) => {
      registerStubQueryHandler(r, "foo:list");
      r.screen(screen);
    });
    expect(boot).toThrow(message);
  });

  test.each<[string, Partial<ProjectionDetailScreenDefinition>, RegExp]>([
    ["an empty query", { query: "" }, /empty or non-string query/i],
    ["empty sections", sections(), /empty sections list/i],
    [
      "an unknown header.statusTones tone",
      { header: { title: "name", status: "state", statusTones: { open: "error" as never } } },
      /header\.statusTones\["open"\] is "error"/,
    ],
    [
      "header.statusFormat without header.status",
      { header: { title: "name", statusFormat: { format: "enumOption", keyPrefix: "app." } } },
      /header\.statusFormat without header\.status/,
    ],
    ["a section with zero fields", sections({ title: "s", fields: [] }), /zero fields/i],
    [
      "an extension section with contributesToFormSubmit: true (read-only screen)",
      sections({
        kind: "extension",
        title: "s",
        component: { react: { __component: "c" } },
        entityName: "lease",
        contributesToFormSubmit: true,
      }),
      /no form submit to contribute to/i,
    ],
    [
      "an extension section without entityName",
      sections({ kind: "extension", title: "s", component: { react: { __component: "c" } } }),
      /has no entityName/i,
    ],
    [
      "an extension section with no component",
      sections({ kind: "extension", title: "s", component: {}, entityName: "lease" }),
      /has no component/i,
    ],
    [
      "a relatedList section with an empty query",
      sections(relatedList({ query: "" })),
      /Screen "x".*relatedList.*empty or non-string query/,
    ],
    [
      "a relatedList rowClick with no matching detailFor screen",
      sections(relatedList({ rowClick: { entity: "invoice" } })),
      /Add detailFor: "invoice" to the screen that shows it\./,
    ],
    [
      "a relatedList section in a wizard layout",
      { layout: { mode: "wizard", sections: [relatedList()] } },
      /relatedList.*wizard layout/,
    ],
    [
      "searchable: true when the query schema has no search parameter",
      sections(relatedList({ searchable: true })),
      /searchable: true.*"search"/,
    ],
    [
      "facets when the query schema has no filters parameter",
      sections(relatedList({ columns: ["name", "status"], facets: [STATUS_FACET] })),
      /declares facets but query.*"filters"/,
    ],
    [
      "parentFilter when the query schema has no filter parameter",
      sections(relatedList({ parentFilter: { field: "orderId" } })),
      /declares parentFilter but query.*no "filter" parameter/,
    ],
    [
      "a relatedList rowAction with an unregistered write-handler",
      sections(
        relatedList({
          rowActions: [{ id: "sync", label: "actions.sync", handler: "app:write:missing" }],
        }),
      ),
      /relatedList\).*rowAction "sync" handler "app:write:missing".*not a registered write-handler/,
    ],
    [
      "a writeForm section with an empty fieldDefs map",
      sections(writeForm({ fieldDefs: {} })),
      /\(writeForm\) has an empty fieldDefs map/,
    ],
    [
      "a writeForm section with zero fields",
      sections(writeForm({ fields: [] })),
      /\(writeForm\) has zero fields/,
    ],
    [
      "a writeForm field with no entry in fieldDefs",
      sections(writeForm({ fields: ["sku"] })),
      /\(writeForm\) field "sku" has no entry in fieldDefs/,
    ],
    [
      "a writeForm section in a wizard layout",
      { layout: { mode: "wizard", sections: [writeForm()] } },
      /writeForm.*wizard layout/,
    ],
    [
      "a writeForm section with an unregistered write-handler",
      sections(writeForm({ handler: "app:write:missing" })),
      /\(writeForm\) handler "app:write:missing".*not a registered write-handler/,
    ],
  ])("rejects a projectionDetail with %s", (_name, screen, message) => {
    const feature = detailFeature(screen);
    expect(() => validateBoot([feature])).toThrow(message);
  });

  test.each<[string, EditSectionSpec, z.ZodType]>([
    [
      "an extension section without contributesToFormSubmit (self-persisting)",
      {
        kind: "extension",
        title: "s",
        component: { react: { __component: "c" } },
        entityName: "lease",
      },
      z.object({}),
    ],
    ["a relatedList section without rowClick", relatedList(), z.object({})],
    [
      "searchable: true when the query schema accepts search",
      relatedList({ searchable: true }),
      SEARCH_SCHEMA,
    ],
    [
      "valid facets when the query schema accepts filters",
      relatedList({ columns: ["name", "status"], facets: [STATUS_FACET] }),
      FILTERS_SCHEMA,
    ],
    [
      "a relatedList rowAction bound to a registered write-handler",
      relatedList({
        rowActions: [
          {
            id: "sync",
            label: "actions.sync",
            handler: "app:write:sync",
            payload: { pick: ["name"] },
          },
        ],
      }),
      z.object({}),
    ],
    ["a valid writeForm section", writeForm({ submitLabel: "actions.save" }), z.object({})],
  ])("accepts %s", (_name, section, listSchema) => {
    const feature = detailFeature(sections(section), listSchema);
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("accepts a relatedList rowClick with a detailFor screen in another feature", () => {
    const feature = detailFeature(sections(relatedList({ rowClick: { entity: "invoice" } })));
    expect(() => validateBoot([feature, billing])).not.toThrow();
  });

  test("rejects a relatedList with both rowClick and a rowActions rowClick:true entry", () => {
    const section = relatedList({
      rowClick: { entity: "invoice" },
      rowActions: [
        {
          kind: "navigate",
          id: "open",
          label: "actions.open",
          entity: "invoice",
          entityId: "id",
          rowClick: true,
        },
      ],
    });
    const feature = detailFeature(sections(section));
    expect(() => validateBoot([billing, feature])).toThrow(
      /relatedList\).*has both a rowClick and 1 rowActions marked rowClick:true/,
    );
  });

  test("rejects a facet whose field is not a declared column", () => {
    const feature = detailFeature(
      sections(relatedList({ facets: [STATUS_FACET] })),
      FILTERS_SCHEMA,
    );
    expect(() => validateBoot([feature])).toThrow(
      /section "s" \(relatedList\) facet references field "status" which is not a declared column/,
    );
  });

  test("rejects parentFilter combined with parentParam on the same section", () => {
    const section = relatedList({ parentParam: "orderId", parentFilter: { field: "orderId" } });
    const feature = detailFeature(sections(section), FILTER_SCHEMA);
    expect(() => validateBoot([feature])).toThrow(/declares both parentFilter and parentParam/);
  });
});

describe("validateBoot — relatedList parentFilter.field against the entity behind the query", () => {
  function parentFilterBoot(entityFields: readonly string[], field: string) {
    const order = textEntity("order", entityFields, "orders");
    const access = { openToAll: { reason: "test handler callable by any signed-in test user" } };
    return booting("app", (r) => {
      r.entity(order);
      r.queryHandler(defineEntityListHandler("order", order, { access }));
      r.screen(
        detail(sections(relatedList({ query: "app:query:order:list", parentFilter: { field } }))),
      );
      r.queryHandler(stubQuery("foo:detail", { result: {} }));
    });
  }

  test("rejects a field the entity does not declare", () => {
    expect(parentFilterBoot(["name"], "unknownField")).toThrow(
      /parentFilter\.field "unknownField" is not a declared field/,
    );
  });

  test("accepts a real entity field when the query accepts filter", () => {
    expect(parentFilterBoot(["name", "orderId"], "orderId")).not.toThrow();
  });
});

describe("validateBoot — relatedList and writeForm sections are projectionDetail-only", () => {
  const foreignRelatedList = relatedList({ query: "shop:query:foo:list" });
  const foreignWriteForm = writeForm({ handler: "shop:write:save" });

  const entityEdit = (section: EditSectionSpec): ScreenDefinition => ({
    id: "product-edit",
    type: "entityEdit",
    entity: "product",
    layout: { sections: [section] },
  });
  const configEdit = (section: EditSectionSpec): ScreenDefinition => ({
    id: "settings",
    type: "configEdit",
    scope: "tenant",
    configKeys: { siteName: "shop:config:site-name" },
    fields: { siteName: { type: "text" } } as never,
    layout: { sections: [section] },
  });
  const actionForm = (section: EditSectionSpec): ScreenDefinition => ({
    id: "restock",
    type: "actionForm",
    handler: "shop:write:restock",
    fields: { qty: { type: "number" } } as never,
    layout: { sections: [section] },
  });

  test.each([
    [
      "relatedList on entityEdit",
      entityEdit(foreignRelatedList),
      /\(entityEdit\) relatedList section "s".*projectionDetail-only/,
    ],
    [
      "relatedList on configEdit",
      configEdit(foreignRelatedList),
      /\(configEdit\) relatedList section "s".*projectionDetail-only/,
    ],
    [
      "relatedList on actionForm",
      actionForm(foreignRelatedList),
      /\(actionForm\) relatedList section "s".*projectionDetail-only/,
    ],
    [
      "writeForm on entityEdit",
      entityEdit(foreignWriteForm),
      /\(entityEdit\) writeForm section "s".*projectionDetail-only/,
    ],
    [
      "writeForm on configEdit",
      configEdit(foreignWriteForm),
      /\(configEdit\) writeForm section "s".*projectionDetail-only/,
    ],
    [
      "writeForm on actionForm",
      actionForm(foreignWriteForm),
      /\(actionForm\) writeForm section "s".*projectionDetail-only/,
    ],
  ])("rejects %s", (_name, screen, message) => {
    const boot = booting("shop", (r: Registrar) => {
      r.entity(productEntity());
      r.config({ keys: { "site-name": createTenantConfig("text", { default: "" }) } });
      registerStubQueryHandler(r, "foo:list");
      r.writeHandler(stubWrite("restock", { access: { roles: ["Admin"] }, data: null }));
      r.screen(screen);
    });
    expect(boot).toThrow(message);
  });
});

// validateBoot's fixture auto-fills every required translation key, so only the raw
// validator can pin which key a writeForm field label asks for.
describe("validateBoot — writeForm field label translation key", () => {
  function translatedFeature(keys: Record<string, { en: string }>) {
    return defineFeature("app", (r) => {
      // Screens always require "screen:<id>.title"; supplying it isolates the field key.
      r.translations({ keys: { "screen:x.title": { en: "X" }, ...keys } });
      r.queryHandler(stubQuery("foo:detail", { result: {} }));
      r.writeHandler(stubWrite("save", { access: { roles: ["Admin"] }, data: null }));
      r.screen(detail(sections(writeForm())));
    });
  }

  test("requires the key namespaced under the write-form pseudo-entity", () => {
    expect(() => validateBootRaw([translatedFeature({})])).toThrow(
      '[i18n] Feature "app": required translation key missing: "app:entity:__write-form-section__:field:name"',
    );
  });

  test("boots once that key is translated", () => {
    const feature = translatedFeature({
      "app:entity:__write-form-section__:field:name": { en: "Name" },
    });
    expect(() => validateBootRaw([feature])).not.toThrow();
  });
});

describe("createRegistry — screen indexing", () => {
  const idsFor = (registry: ReturnType<typeof createRegistry>, entity: string) =>
    registry
      .getScreensByEntity(entity)
      .map((screen) => screen.id)
      .sort();

  test("indexes screens by qualified name", () => {
    const registry = createRegistry([shop(PRODUCT_LIST)]);
    expect(registry.getAllScreens().size).toBe(1);
    expect(registry.getScreen("shop:screen:product-list")).toBeDefined();
  });

  test("returns undefined for unknown qualified names", () => {
    expect(createRegistry([]).getScreen("ghost:screen:nope")).toBeUndefined();
  });

  test("getScreenFeature maps a screen back to its owning feature", () => {
    const registry = createRegistry([shop(PRODUCT_LIST)]);
    expect(registry.getScreenFeature("shop:screen:product-list")).toBe("shop");
    expect(registry.getScreenFeature("shop:screen:does-not-exist")).toBeUndefined();
  });

  test("same screen id from two features qualifies to different names", () => {
    const warehouse = defineFeature("warehouse", (r) => {
      r.entity({ ...productEntity(), name: "item", table: "items" });
      r.screen(listScreen("list", "item", ["name"]));
    });
    const registry = createRegistry([shop(listScreen("list", "product", ["name"])), warehouse]);
    expect(registry.getAllScreens().size).toBe(2);
    expect(registry.getScreen("shop:screen:list")).toBeDefined();
    expect(registry.getScreen("warehouse:screen:list")).toBeDefined();
  });

  test("getScreensByEntity groups entity-bound screens under their qualified ids", () => {
    const feature = shop(
      PRODUCT_LIST,
      {
        id: "product-edit",
        type: "entityEdit",
        entity: "product",
        layout: { sections: [{ title: "t", fields: ["name"] }] },
      },
      // custom screens have no entity; they must not show up in the index.
      { id: "overview", type: "custom", renderer: { react: { __c: true } } },
    );
    expect(idsFor(createRegistry([feature]), "product")).toEqual([
      "shop:screen:product-edit",
      "shop:screen:product-list",
    ]);
  });

  test("getScreensByEntity aggregates screens from two different features", () => {
    const reporting = defineFeature("reporting", (r) => {
      r.screen(listScreen("product-stats", "product", ["name"]));
    });
    const registry = createRegistry([shop(PRODUCT_LIST), reporting]);
    expect(idsFor(registry, "product")).toEqual([
      "reporting:screen:product-stats",
      "shop:screen:product-list",
    ]);
  });

  test("the registry exposes qualified ids, the FeatureDefinition keeps short ones", () => {
    const feature = shop(PRODUCT_LIST);
    const registry = createRegistry([feature]);
    expect(feature.screens["product-list"]?.id).toBe("product-list");
    expect(registry.getScreen("shop:screen:product-list")?.id).toBe("shop:screen:product-list");
  });

  test("getScreensByEntity returns empty for unknown entities", () => {
    expect(createRegistry([]).getScreensByEntity("ghost")).toHaveLength(0);
  });
});

describe("validateBoot — entity screen validation", () => {
  const entityEdit = (layout: { sections: EditSectionSpec[] }): ScreenDefinition => ({
    id: "edit",
    type: "entityEdit",
    entity: "product",
    layout,
  });

  test.each([
    [
      "entityList with unknown entity",
      listScreen("list", "ghost", ["name"]),
      /references entity "ghost"/,
    ],
    [
      "entityList with unknown field (string form)",
      listScreen("list", "product", ["name", "mistake"]),
      /field "mistake"/,
    ],
    [
      "entityList with unknown field (object form)",
      listScreen("list", "product", [{ field: "nonexistent" }]),
      /field "nonexistent"/,
    ],
    [
      "entityEdit with unknown field (string form)",
      entityEdit({ sections: [{ title: "s", fields: ["name", "oops"] }] }),
      /field "oops"/,
    ],
    [
      "entityEdit with unknown field (object form)",
      entityEdit({ sections: [{ title: "s", fields: [{ field: "ghost" }] }] }),
      /field "ghost"/,
    ],
    // A blank columns list renders as a blank table, almost always an oversight.
    ["entityList with empty columns", listScreen("list", "product", []), /empty columns list/],
    ["entityEdit with empty sections", entityEdit({ sections: [] }), /empty sections list/],
    [
      "entityEdit with a section that has zero fields",
      entityEdit({ sections: [{ title: "shop:section.empty", fields: [] }] }),
      /zero fields/,
    ],
  ])("%s fails boot", (_name, screen, message) => {
    expect(() => validateBoot([shop(screen)])).toThrow(message);
  });

  test("cross-feature entity-ref hint points at the real owner", () => {
    const ui = defineFeature("ui", (r) => {
      r.screen(listScreen("list", "product", ["name"]));
    });
    expect(() => validateBoot([shop(), ui])).toThrow(/owned by feature "shop"/);
  });

  test("entityList with a derived-field column boots (derived is a valid column)", () => {
    const boot = booting("shop", (r) => {
      r.entity(derivedProductEntity());
      r.screen(listScreen("list", "product", ["name", "summary"]));
    });
    expect(boot).not.toThrow();
  });

  test("entityList defaultSort on a derived field fails boot (server sort can't apply)", () => {
    const boot = booting("shop", (r) => {
      r.entity(derivedProductEntity());
      r.screen(
        listScreen("list", "product", ["name", "summary"], {
          defaultSort: { field: "summary", dir: "asc" },
        }),
      );
    });
    expect(boot).toThrow(/defaultSort references unknown field "summary"/);
  });

  test("custom screen without a renderer-component (neither react nor native) fails", () => {
    const boot = booting("dashboard", (r) => {
      r.screen({ id: "empty", type: "custom", renderer: {} });
    });
    expect(boot).toThrow(/neither a react nor a native component/);
  });

  test.each([
    ["just react", { react: { __component: true } }],
    ["just native (mobile-only feature)", { native: { __component: true } }],
  ])("custom screen with %s passes", (_name, renderer) => {
    const boot = booting("dashboard", (r) => {
      r.screen({ id: "ok", type: "custom", renderer });
    });
    expect(boot).not.toThrow();
  });

  test.each<[string, ScreenDefinition]>([
    [
      "fully-populated entityEdit with sections + slots + conditionals",
      {
        id: "edit",
        type: "entityEdit",
        entity: "product",
        layout: {
          sections: [
            {
              title: "shop:section.basics",
              columns: 2,
              fields: ["name", { field: "sku", visible: true, required: true }],
            },
          ],
        },
        slots: { header: { react: { __component: "h" } } },
        access: { roles: ["Admin"] },
      },
    ],
    [
      "wizard entityEdit with slots.footer",
      {
        id: "edit-wizard",
        type: "entityEdit",
        entity: "product",
        layout: {
          mode: "wizard",
          sections: [
            { title: "shop:section.basics", fields: ["name"] },
            { title: "shop:section.details", fields: ["sku"] },
          ],
        },
        slots: { footer: { react: { __component: "f" } } },
      },
    ],
  ])("%s passes boot", (_name, screen) => {
    expect(() => validateBoot([shop(screen)])).not.toThrow();
  });
});
