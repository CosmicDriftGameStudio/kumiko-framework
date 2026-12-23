import { describe, expect, test } from "bun:test";
import { rolesOf } from "@cosmicdrift/kumiko-testing/helpers";
import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { createTestUser } from "../../seeding/seed-users.ts";
import { hasAccess } from "../access.ts";
import { createSystemConfig, createTenantConfig, createUserConfig } from "../config-helpers.ts";
import { createApp } from "../create-app.ts";
import { defineQueryHandler, defineWriteHandler } from "../define-handler.ts";
import {
  createBooleanField,
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createMoneyField,
  createSelectField,
  createTextField,
} from "../factories.ts";
import { createRegistry, defineFeature } from "../index.ts";
import type { EntityDefinition } from "../types/fields.ts";
import type { FeatureDefinition } from "../types/index.ts";

import { buildMinimalCtx } from "./_pipeline-test-utils.ts";
import { stubQuery, stubWrite, textEntity } from "./boot-fixtures.ts";

const OPEN = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const PLAIN = { personal: false, reason: "test_fixture" } as const;

type Setup = Parameters<typeof defineFeature>[1];

const registryOf =
  (...features: FeatureDefinition[]) =>
  () =>
    createRegistry(features);

const registering = (setup: Setup) => registryOf(defineFeature("test", setup));

function bootingApp(
  feature: FeatureDefinition,
  options: Partial<Parameters<typeof createApp>[0]> = {},
) {
  return () => createApp({ roles: ["Admin"], features: [feature], ...options });
}

function entityOf(
  name: string,
  fields: EntityDefinition["fields"],
  extra: Partial<EntityDefinition> = {},
): EntityDefinition {
  return createEntity({ ...extra, name, table: `${name}s`, fields });
}

const withEntity = (entity: EntityDefinition) =>
  defineFeature("test", (r) => {
    r.entity(entity);
  });

// --- defineFeature ---

describe("defineFeature", () => {
  test("creates a feature with name", () => {
    expect(defineFeature("test", () => {}).name).toBe("test");
  });

  test("r.describe() flows into the definition, trimmed", () => {
    const feature = defineFeature("test", (r) => {
      r.describe("  Stores per-tenant widgets.  ");
    });
    expect(feature.description).toBe("Stores per-tenant widgets.");
  });

  test.each(["description", "uiHints"])("%s is absent when not declared", (key) => {
    expect(key in defineFeature("test", () => {})).toBe(false);
  });

  const describeTwice: Setup = (r) => {
    r.describe("first");
    r.describe("second");
  };
  const describeBlank: Setup = (r) => {
    r.describe("   ");
  };
  const uiHintsTwice: Setup = (r) => {
    r.uiHints({ displayLabel: "A" });
    r.uiHints({ displayLabel: "B" });
  };
  const toggleableTwice: Setup = (r) => {
    r.toggleable({ default: true });
    r.toggleable({ default: false });
  };
  const envSchemaTwice: Setup = (r) => {
    r.envSchema(z.object({ FOO: z.string() }));
    r.envSchema(z.object({ BAR: z.string() }));
  };

  test.each<[string, Setup, string | RegExp]>([
    [
      "r.describe() called twice",
      describeTwice,
      "[Feature test] r.describe() called twice — a feature's description is declared once",
    ],
    ["r.describe() with whitespace-only text", describeBlank, /non-empty string/],
    ["r.uiHints() called twice", uiHintsTwice, /r\.uiHints\(\) called twice/],
    ["r.toggleable() called twice", toggleableTwice, /r\.toggleable\(\) called twice/],
    ["r.envSchema() called twice", envSchemaTwice, /r\.envSchema\(\) called twice/],
  ])("%s throws", (_name, setup, message) => {
    expect(() => defineFeature("test", setup)).toThrow(message);
  });

  test("collects entities", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(
        createEntity({
          name: "user",
          table: "Users",
          fields: { email: createTextField({ searchable: true, ...PLAIN }) },
        }),
      );
    });

    expect(feature.entities?.["user"]).toBeDefined();
    expect(feature.entities?.["user"]?.table).toBe("Users");
    expect(feature.entities?.["user"]?.fields["email"]?.type).toBe("text");
  });

  test("collects write handlers with inferred types", () => {
    const feature = defineFeature("test", (r) => {
      r.writeHandler({
        name: "user:invite",
        schema: z.object({ email: z.email() }),
        handler: async (event) => {
          const _email: string = event.payload.email;
          return { isSuccess: true, data: { id: 1 } };
        },
        access: OPEN,
      });
    });

    expect(feature.writeHandlers["user:invite"]?.name).toBe("user:invite");
  });

  test("writeHandler returns typed HandlerRef", () => {
    let ref: { name: string } | undefined;
    defineFeature("test", (r) => {
      ref = r.writeHandler(stubWrite("order:create", { data: null }));
    });
    expect(ref?.name).toBe("order:create");
  });

  test("queryHandler returns typed HandlerRef", () => {
    let ref: { name: string } | undefined;
    defineFeature("test", (r) => {
      ref = r.queryHandler(stubQuery("order:list", { result: [] }));
    });
    expect(ref?.name).toBe("order:list");
  });

  test("streamHandler registers with schema/access/handler intact", async () => {
    let ref: { name: string } | undefined;
    const feature = defineFeature("test", (r) => {
      ref = r.streamHandler({
        name: "chat:complete",
        schema: z.object({ prompt: z.string() }),
        handler: async function* (query) {
          yield `echo:${query.payload.prompt}`;
        },
        access: OPEN,
      });
    });
    expect(ref?.name).toBe("chat:complete");

    const stored = feature.streamHandlers["chat:complete"];
    expect(stored?.access).toEqual(OPEN);

    const chunks: string[] = [];
    for await (const chunk of stored!.handler(
      { type: "chat:complete", payload: { prompt: "hi" }, user: createTestUser() },
      buildMinimalCtx(),
    )) {
      chunks.push(chunk as string);
    }
    expect(chunks).toEqual(["echo:hi"]);
  });

  test("r.defineEvent returns a qualified EventDef and registers on the feature", () => {
    let eventRef: { name: string } | undefined;
    const feature = defineFeature("orders", (r) => {
      eventRef = r.defineEvent("order:created", z.object({ orderId: z.number() }), {
        piiFields: "none",
      });
    });

    // Qualified so callers can pass it straight to ctx.events.append.
    expect(eventRef?.name).toBe("orders:event:order:created");
    expect(feature.events["order:created"]?.schema).toBeDefined();
    expect(feature.events["order:created"]?.name).toBe("orders:event:order:created");
  });

  test("setup-callback return is exposed as feature.exports (cross-feature pull-down)", () => {
    const feature = defineFeature("invoicing", (r) => {
      const config = r.config({
        keys: { defaultVat: createTenantConfig("number", { default: 19 }) },
      });
      return { config };
    });
    // Would not compile if the TExports generic regressed to void (.exports unknown).
    expect(feature.exports.config.defaultVat.name).toBe("invoicing:config:default-vat");
    expect(feature.exports.config.defaultVat.type).toBe("number");
  });

  test("setup with no return leaves exports undefined", () => {
    expect(defineFeature("noop", () => {}).exports).toBeUndefined();
  });

  test("registry prefixes event names with feature name", () => {
    const feature = defineFeature("orders", (r) => {
      r.defineEvent("order:created", z.object({ orderId: z.number() }), { piiFields: "none" });
    });
    const registry = createRegistry([feature]);
    expect(registry.getEvent("orders:event:order:created")).toBeDefined();
    expect(registry.getEvent("order:created")).toBeUndefined();
  });

  test("collects write handlers via object form (defineWriteHandler)", () => {
    const handler = defineWriteHandler({
      name: "user:create",
      schema: z.object({ email: z.email() }),
      access: { roles: ["Admin"] },
      handler: async (event) => ({
        isSuccess: true,
        data: { id: 1, email: event.payload.email },
      }),
    });
    const feature = defineFeature("test", (r) => {
      r.writeHandler(handler);
    });

    expect(feature.writeHandlers["user:create"]?.name).toBe("user:create");
    expect(rolesOf(feature.writeHandlers["user:create"]?.access)).toEqual(["Admin"]);
  });

  test("collects query handlers with inferred types", () => {
    const feature = defineFeature("test", (r) => {
      r.queryHandler({
        name: "user:detail",
        schema: z.object({ userId: z.number() }),
        handler: async (query) => {
          const _id: number = query.payload.userId;
          return { id: _id, email: "test@test.de" };
        },
        access: OPEN,
      });
    });

    expect(feature.queryHandlers["user:detail"]?.name).toBe("user:detail");
  });

  test("collects query handlers via object form (defineQueryHandler)", () => {
    const handler = defineQueryHandler({
      name: "user:list",
      schema: z.object({ limit: z.number().optional() }),
      handler: async () => [{ id: 1, email: "test@test.de" }],
      access: OPEN,
    });
    const feature = defineFeature("test", (r) => {
      r.queryHandler(handler);
    });

    expect(feature.queryHandlers["user:list"]?.name).toBe("user:list");
  });

  test("collects translations", () => {
    const feature = defineFeature("test", (r) => {
      r.translations({
        keys: {
          "nav.title": { de: "Benutzer", en: "Users" },
          "field.email": { de: "E-Mail", en: "Email" },
        },
      });
    });

    expect(feature.translations["nav.title"]).toEqual({ de: "Benutzer", en: "Users" });
  });

  test("handlers can have access rules", () => {
    const feature = defineFeature("test", (r) => {
      r.writeHandler(
        stubWrite("user:invite", { access: { roles: ["Admin", "SystemAdmin"] }, data: null }),
      );
    });

    expect(rolesOf(feature.writeHandlers["user:invite"]?.access)).toEqual(["Admin", "SystemAdmin"]);
  });

  test("r.uiHints() flows into the definition", () => {
    const hints = {
      displayLabel: "Test Feature",
      category: "demo",
      recommended: true,
      configurableOptions: [
        { key: "fancy", label: "Fancy mode", type: "boolean" as const, default: false },
      ],
    };
    const feature = defineFeature("test", (r) => {
      r.uiHints(hints);
    });
    expect(feature.uiHints).toMatchObject({
      displayLabel: "Test Feature",
      category: "demo",
      recommended: true,
    });
    expect(feature.uiHints?.configurableOptions).toEqual([
      { key: "fancy", label: "Fancy mode", type: "boolean", default: false },
    ]);
  });
});

// --- Field Factories ---

describe("field factories", () => {
  test("createTextField has sensible defaults", () => {
    expect(createTextField(PLAIN)).toMatchObject({
      type: "text",
      maxLength: 200,
      searchable: false,
      required: false,
    });
  });

  test("createTextField accepts overrides", () => {
    const field = createTextField({ searchable: true, maxLength: 500, format: "email", ...PLAIN });
    expect(field).toMatchObject({ searchable: true, maxLength: 500, format: "email" });
  });

  test("createBooleanField has sensible defaults", () => {
    expect(createBooleanField()).toMatchObject({ type: "boolean", default: false });
  });

  test("createSelectField requires options", () => {
    const field = createSelectField({ options: ["A", "B", "C"] as const });
    expect(field.type).toBe("select");
    expect(field.options).toEqual(["A", "B", "C"]);
  });
});

// --- createRegistry ---

const salaryFeature = (access: { read?: string[]; write?: string[] }, setup: Setup) =>
  defineFeature("hr", (r) => {
    r.entity(entityOf("employee", { salary: createTextField({ access, ...PLAIN }) }));
    setup(r);
  });

function reference(
  entity: string,
  options: { labelField?: string; searchable?: true; sortable?: true; multiple?: boolean },
) {
  return { type: "reference" as const, entity, ...options };
}

const crmWithReference = (target: EntityDefinition, field: ReturnType<typeof reference>) =>
  defineFeature("crm", (r) => {
    r.entity(target);
    r.entity(entityOf("order", { targetId: field }));
  });

describe("createRegistry", () => {
  test("creates registry from features", () => {
    const registry = createRegistry([defineFeature("admin", () => {})]);
    expect(registry.getFeature("admin")?.name).toBe("admin");
  });

  test("looks up entities across features", () => {
    const admin = defineFeature("admin", (r) => {
      r.entity(createEntity({ name: "user", table: "Users", fields: {} }));
    });
    const blog = defineFeature("blog", (r) => {
      r.entity(createEntity({ name: "post", table: "Posts", fields: {} }));
    });

    const registry = createRegistry([admin, blog]);
    expect(registry.getEntity("user")?.table).toBe("Users");
    expect(registry.getEntity("post")?.table).toBe("Posts");
    expect(registry.getEntity("nonexistent")).toBeUndefined();
  });

  test("looks up handlers across features", () => {
    const admin = defineFeature("admin", (r) => {
      r.writeHandler(stubWrite("user:invite", { data: null }));
    });
    const profile = defineFeature("profile", (r) => {
      r.queryHandler(stubQuery("profile:me", { result: { id: 1 } }));
    });

    const registry = createRegistry([admin, profile]);
    expect(registry.getWriteHandler("admin:write:user:invite")?.name).toBe(
      "admin:write:user:invite",
    );
    expect(registry.getQueryHandler("profile:query:profile:me")?.name).toBe(
      "profile:query:profile:me",
    );
  });

  const userIn = (featureName: string, table: string) =>
    defineFeature(featureName, (r) => {
      r.entity(createEntity({ name: "user", table, fields: {} }));
    });

  test.each<[string, FeatureDefinition, FeatureDefinition, RegExp]>([
    [
      "same feature name with same entity",
      userIn("shared", "Users"),
      userIn("shared", "Users2"),
      /duplicate feature.*shared/i,
    ],
    [
      "same entity name across features",
      userIn("a", "Users"),
      userIn("b", "Users2"),
      /duplicate entity.*user/i,
    ],
    [
      "same feature name",
      defineFeature("admin", () => {}),
      defineFeature("admin", () => {}),
      /duplicate feature.*admin/i,
    ],
  ])("throws on duplicates: %s", (_name, first, second, message) => {
    expect(registryOf(first, second)).toThrow(message);
  });

  test("different features can have same handler short name (prefixed differently)", () => {
    const inviting = (featureName: string) =>
      defineFeature(featureName, (r) => {
        r.writeHandler(stubWrite("user:invite", { data: null }));
      });

    const registry = createRegistry([inviting("a"), inviting("b")]);
    expect(registry.getWriteHandler("a:write:user:invite")?.name).toBe("a:write:user:invite");
    expect(registry.getWriteHandler("b:write:user:invite")?.name).toBe("b:write:user:invite");
  });

  test("merges translations with feature prefix (i18next namespace)", () => {
    const admin = defineFeature("admin", (r) => {
      r.translations({ keys: { "nav.title": { de: "Admin", en: "Admin" } } });
    });
    const profile = defineFeature("profile", (r) => {
      r.translations({ keys: { "nav.title": { de: "Profil", en: "Profile" } } });
    });

    const all = createRegistry([admin, profile]).getAllTranslations();
    expect(all["admin:nav.title"]).toEqual({ de: "Admin", en: "Admin" });
    expect(all["profile:nav.title"]).toEqual({ de: "Profil", en: "Profile" });
  });

  // Nav labels may already carry "featureName:" (cap-counter); server t() cannot resolve a double.
  test("does not double-prefix keys that already carry the feature's own namespace", () => {
    const feature = defineFeature("cap-counter", (r) => {
      r.translations({ keys: { "cap-counter:nav.cap-list": { de: "Limits", en: "Caps" } } });
    });

    const all = createRegistry([feature]).getAllTranslations();
    expect(all["cap-counter:nav.cap-list"]).toEqual({ de: "Limits", en: "Caps" });
    expect(all["cap-counter:cap-counter:nav.cap-list"]).toBeUndefined();
  });

  test("treats a full kebab-QN handler key of a camelCase feature as qualified", () => {
    const feature = defineFeature("channelTexts", (r) => {
      r.translations({
        keys: {
          "channel-texts:write:generate:title": { en: "Generate" },
          "write:generate:field:vehicleId": { en: "Vehicle" },
        },
      });
    });

    const all = createRegistry([feature]).getAllTranslations();
    expect(all["channel-texts:write:generate:title"]).toEqual({ en: "Generate" });
    expect(all["channelTexts:channel-texts:write:generate:title"]).toBeUndefined();
    expect(all["channelTexts:write:generate:field:vehicleId"]).toEqual({ en: "Vehicle" });
  });

  test("throws when a write handler has no entity prefix in a feature with field-access", () => {
    const feature = salaryFeature({ write: ["Admin"] }, (r) => {
      r.writeHandler(stubWrite("promote", { data: null }));
    });
    expect(registryOf(feature)).toThrow(/hr:write:promote.*not mapped.*entity:verb/i);
  });

  test("allows unmapped write handlers when feature has no field-access rules", () => {
    const feature = defineFeature("admin", (r) => {
      r.entity(textEntity("setting", ["key"], "settings"));
      r.writeHandler(stubWrite("reset", { data: null }));
    });
    expect(registryOf(feature)).not.toThrow();
  });

  test("entity-mapped handlers pass validation with field-access", () => {
    const feature = salaryFeature({ write: ["Admin"] }, (r) => {
      r.writeHandler(stubWrite("employee:promote", { data: null }));
    });
    expect(registryOf(feature)).not.toThrow();
  });

  describe("custom queries in a feature with a writeOnly field", () => {
    function vault(
      queryExtras: { resultEntity?: string; unfilteredResult?: { reason: string } },
      handlerName = "overview",
    ) {
      return defineFeature("vault", (r) => {
        r.entity(
          entityOf("secret", {
            apiKey: createTextField({ personal: "tenant", find: "secret", writeOnly: true }),
          }),
        );
        r.queryHandler({
          name: handlerName,
          schema: z.object({}),
          handler: async () => ({ rows: [] }),
          access: OPEN,
          ...queryExtras,
        });
      });
    }

    // Features are built inside expect: a placeholder reason already throws in defineFeature.
    test.each<[string, Parameters<typeof vault>, RegExp]>([
      [
        "a query without resultEntity or unfilteredResult",
        [{}],
        /vault:query:overview.*declares no resultEntity/i,
      ],
      [
        "an unmapped colon query without resultEntity",
        [{}, "report:overview"],
        /vault:query:report:overview.*declares no resultEntity/i,
      ],
      [
        "a placeholder unfilteredResult reason",
        [{ unfilteredResult: { reason: "todo" } }],
        /unfilteredResult/,
      ],
      [
        "a resultEntity that is not registered",
        [{ resultEntity: "ghost" }],
        /resultEntity "ghost" is not a registered entity/,
      ],
      [
        "resultEntity together with unfilteredResult",
        [
          {
            resultEntity: "secret",
            unfilteredResult: { reason: "returns only a count, never secret rows" },
          },
        ],
        /both resultEntity and unfilteredResult/,
      ],
    ])("%s fails the boot", (_name, args, message) => {
      expect(() => createRegistry([vault(...args)])).toThrow(message);
    });

    test.each<[string, FeatureDefinition]>([
      ["an entity-mapped colon query", vault({}, "secret:overview")],
      ["resultEntity", vault({ resultEntity: "secret" })],
    ])("%s lets the feature boot", (_name, feature) => {
      expect(registryOf(feature)).not.toThrow();
    });
  });

  test("throws when dotted query handler references unknown entity (typo protection)", () => {
    const feature = salaryFeature({ read: ["Admin"] }, (r) => {
      r.writeHandler(stubWrite("employee:create", { data: null }));
      // Typo: "emp" instead of "employee"
      r.queryHandler(stubQuery("emp:list", { result: [] }));
    });
    expect(registryOf(feature)).toThrow(/emp:list.*entity-bound.*no matching entity/i);
  });

  test("allows standalone query handlers without colon in features with field-access", () => {
    const aggregate = {
      unfilteredResult: { reason: "returns a fixed aggregate, no employee rows" },
      schema: z.object({}),
      access: OPEN,
    };
    const feature = salaryFeature({ read: ["Admin"] }, (r) => {
      r.writeHandler(stubWrite("employee:create", { data: null }));
      r.queryHandler({ ...aggregate, name: "dashboard", handler: async () => ({ total: 42 }) });
      r.queryHandler({ ...aggregate, name: "orgChart", handler: async () => [] });
    });
    expect(registryOf(feature)).not.toThrow();
  });

  test("returns searchable fields for entity", () => {
    const user = entityOf("user", {
      email: createTextField({ searchable: true, ...PLAIN }),
      firstName: createTextField(PLAIN),
      lastName: createTextField({ searchable: true, ...PLAIN }),
      isEnabled: createBooleanField(),
    });

    const registry = createRegistry([withEntity(user)]);
    expect(registry.getSearchableFields("user")).toEqual(["email", "lastName"]);
    expect(registry.getSearchableFields("nonexistent")).toEqual([]);
  });

  const customer = textEntity("customer", ["name"], "Customers");
  const tag = textEntity("tag", ["name"], "Tags");
  const contact = (find: "exact" | "fuzzy") =>
    entityOf("contact", { displayName: createTextField({ personal: "self", find }) });
  const toCustomer = { targetEntityName: "customer", labelField: "name" };

  test("returns searchable references without leaking them into getSearchableFields", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(customer);
      r.entity(
        entityOf("order", {
          note: createTextField({ searchable: true, ...PLAIN }),
          customerId: reference("customer", { labelField: "name", searchable: true }),
        }),
      );
    });

    const registry = createRegistry([feature]);
    // The search index reads getSearchableFields; references resolve via live DB lookup instead.
    expect(registry.getSearchableFields("order")).toEqual(["note"]);
    expect(registry.getSearchableReferences("order")).toEqual([
      { fieldName: "customerId", ...toCustomer },
    ]);
    expect(registry.getSearchableReferences("nonexistent")).toEqual([]);
  });

  test.each<[string, EntityDefinition, ReturnType<typeof reference>, RegExp]>([
    [
      "searchable without explicit labelField",
      customer,
      reference("customer", { searchable: true }),
      /labelField/,
    ],
    [
      "searchable combined with multiple",
      tag,
      reference("tag", { labelField: "name", searchable: true, multiple: true }),
      /multiple/,
    ],
    [
      "searchable onto an encrypted labelField",
      entityOf("customer", { name: createTextField({ ...PLAIN, encrypted: true }) }),
      reference("customer", { labelField: "name", searchable: true }),
      /encrypted\/PII/,
    ],
    [
      'searchable onto a PII labelField without find: "fuzzy" (no plaintext index)',
      contact("exact"),
      reference("contact", { labelField: "displayName", searchable: true }),
      /encrypted\/PII/,
    ],
    [
      "sortable without explicit labelField",
      customer,
      reference("customer", { sortable: true }),
      /labelField/,
    ],
    [
      "sortable with labelField 'id'",
      customer,
      reference("customer", { labelField: "id", sortable: true }),
      /labelField/,
    ],
    [
      "sortable combined with multiple",
      tag,
      reference("tag", { labelField: "name", sortable: true, multiple: true }),
      /multiple/,
    ],
  ])("throws at boot for a reference that is %s", (_name, target, field, message) => {
    expect(registryOf(crmWithReference(target, field))).toThrow(message);
  });

  test('allows a searchable reference to a PII labelField with find: "fuzzy"', () => {
    const field = reference("contact", { labelField: "displayName", searchable: true });
    expect(registryOf(crmWithReference(contact("fuzzy"), field))).not.toThrow();
  });

  test("returns sortable references without leaking them into getSortableFields", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(customer);
      r.entity(
        entityOf("order", {
          note: createTextField({ sortable: true, ...PLAIN }),
          customerId: reference("customer", { labelField: "name", sortable: true }),
        }),
      );
    });

    const registry = createRegistry([feature]);
    // Plain columns ORDER BY directly; a reference sorts through its target's label.
    expect(registry.getSortableFields("order")).toEqual(["note"]);
    expect(registry.getSortableReferences("order")).toEqual([
      { fieldName: "customerId", ...toCustomer },
    ]);
    expect(registry.getSortableReferences("nonexistent")).toEqual([]);
  });

  test("resolves a cross-feature sortable reference to its bare entity name", () => {
    const users = defineFeature("users", (r) => {
      r.entity(textEntity("user", ["email"], "Users"));
    });
    const crm = defineFeature("crm", (r) => {
      const ownerId = reference("users:user", { labelField: "email", sortable: true });
      r.entity(entityOf("ticket", { ownerId }));
    });

    expect(createRegistry([users, crm]).getSortableReferences("ticket")).toEqual([
      { fieldName: "ownerId", targetEntityName: "user", labelField: "email" },
    ]);
  });

  test("optionsQuery leaves searchable/sortable on the labelField column", () => {
    const feature = defineFeature("crm", (r) => {
      r.entity(customer);
      r.queryHandler(stubQuery("customer:options", { result: [] }));
      r.entity(
        createEntity({
          name: "order",
          table: "Orders",
          fields: {
            customerId: {
              type: "reference",
              entity: "customer",
              labelField: "name",
              optionsQuery: "crm:query:customer:options",
              searchable: true,
              sortable: true,
            },
          },
        }),
      );
    });

    const registry = createRegistry([feature]);
    const expected = [{ fieldName: "customerId", ...toCustomer }];
    expect(registry.getSortableReferences("order")).toEqual(expected);
    expect(registry.getSearchableReferences("order")).toEqual(expected);
  });
});

// --- Access ---

describe("hasAccess", () => {
  test.each([
    { userRoles: ["Admin"], requiredRoles: ["Admin"], expected: true },
    { userRoles: ["Admin"], requiredRoles: ["Admin", "SystemAdmin"], expected: true },
    { userRoles: ["Employee"], requiredRoles: ["Admin", "SystemAdmin"], expected: false },
    { userRoles: ["Admin", "Employee"], requiredRoles: ["Employee"], expected: true },
    { userRoles: [], requiredRoles: ["Admin"], expected: false },
    // Empty required-roles list denies everyone under default-deny.
    { userRoles: ["Admin"], requiredRoles: [], expected: false },
  ])("user $userRoles vs required $requiredRoles → $expected", (row) => {
    const user = createTestUser({ roles: row.userRoles });
    expect(hasAccess(user, { roles: row.requiredRoles })).toBe(row.expected);
  });

  // The casts simulate JSON/Designer input that doesn't match the static union.
  test.each<[string, string[], AccessRule | undefined, boolean]>([
    ["missing access rule (default-deny)", ["Employee"], undefined, false],
    ["openToAll, user with a role", ["Employee"], OPEN, true],
    ["openToAll, user with no roles", [], OPEN, true],
    [
      "malformed openToAll false",
      ["Employee"],
      { openToAll: false } as unknown as AccessRule,
      false,
    ],
    ["malformed openToAll {}", ["Employee"], { openToAll: {} } as unknown as AccessRule, false],
  ])("%s", (_name, roles, access, expected) => {
    expect(hasAccess(createTestUser({ roles }), access)).toBe(expected);
  });

  // Without the anonymous role, anySignedIn is not a public rule and widens nothing.
  test.each<[string, AccessRule, boolean]>([
    ["Hausmeister", { roles: ["anonymous"], anySignedIn: true }, true],
    ["anonymous", { roles: ["anonymous"], anySignedIn: true }, true],
    ["Hausmeister", { roles: ["Admin"], anySignedIn: true }, false],
    ["Hausmeister", { roles: ["anonymous"] }, false],
  ])("user %s vs %j → %p", (role, rule, expected) => {
    expect(hasAccess(createTestUser({ roles: [role] }), rule)).toBe(expected);
  });
});

// --- Entity options & sortable fields ---

describe("entity options", () => {
  test("softDelete defaults to false", () => {
    expect(createEntity({ name: "entity", table: "Users", fields: {} }).softDelete).toBe(false);
  });

  test("softDelete can be enabled", () => {
    const entity = createEntity({ name: "entity", table: "Users", fields: {}, softDelete: true });
    expect(entity.softDelete).toBe(true);
  });
});

describe("sortable fields", () => {
  test("createTextField supports sortable property", () => {
    expect(createTextField({ sortable: true, ...PLAIN }).sortable).toBe(true);
  });

  test("sortable defaults to false", () => {
    expect(createTextField(PLAIN).sortable).toBe(false);
  });

  test("registry returns sortable fields for entity", () => {
    const item = entityOf("item", {
      name: createTextField({ sortable: true, ...PLAIN }),
      email: createTextField(PLAIN),
      rank: createTextField({ sortable: true, ...PLAIN }),
    });

    const registry = createRegistry([withEntity(item)]);
    expect(registry.getSortableFields("item")).toEqual(["name", "rank"]);
    expect(registry.getSortableFields("nonexistent")).toEqual([]);
  });
});

// --- createApp ---

const eur = { defaultCurrency: "EUR" };
const literalCurrency = (code: string, kind = "literal") =>
  entityOf("invoice", { total: { type: "money", currency: { kind, code } } } as never, eur);

describe("createApp", () => {
  const writeFeature = (role: string) =>
    defineFeature("admin", (r) => {
      r.writeHandler(stubWrite("admin.action", { access: { roles: [role] }, data: null }));
    });
  const streamFeature = (role: string) =>
    defineFeature("admin", (r) => {
      r.streamHandler({
        name: "admin.tail",
        schema: z.object({}),
        handler: async function* () {},
        access: { roles: [role] },
      });
    });
  const userRoles = { roles: ["Admin", "User"] };

  test.each<[string, FeatureDefinition]>([
    ["write handler", writeFeature("SuperAdmin")],
    ["stream handler", streamFeature("SuperAdmin")],
  ])("rejects an unknown role on a %s", (_name, feature) => {
    expect(bootingApp(feature, userRoles)).toThrow(/unknown role.*SuperAdmin/i);
  });

  test.each<[string, FeatureDefinition]>([
    ["write handler", writeFeature("Admin")],
    ["stream handler", streamFeature("Admin")],
  ])("passes when %s roles are valid", (_name, feature) => {
    expect(bootingApp(feature, userRoles)).not.toThrow();
  });

  test("createApp returns registry", () => {
    const app = bootingApp(defineFeature("test", () => {}))();
    expect(app.registry.getFeature("test")?.name).toBe("test");
  });

  test("softDeleteDefault is true by default, configurable via softDelete", () => {
    const feature = withEntity(textEntity("item", ["name"], "Items"));
    expect(bootingApp(feature)().softDeleteDefault).toBe(true);
    expect(bootingApp(feature, { softDelete: false })().softDeleteDefault).toBe(false);
  });

  test("currencies includes defaults and custom additions", () => {
    const feature = defineFeature("test", () => {});
    const app = bootingApp(feature, { currencies: ["BHD", "SAR"] })();
    expect(app.currencies).toContain("EUR");
    expect(app.currencies).toContain("BHD");
    expect(app.currencies).toContain("SAR");
  });

  const requiredTotal = { total: createMoneyField({ required: true }) };
  const textSchema = { type: "text" as const, allowPlaintext: "fixture" };
  const doc = (fields: EntityDefinition["fields"]) => entityOf("doc", fields);
  const embedded = (...args: Parameters<typeof createEmbeddedField>) =>
    doc({ meta: createEmbeddedField(...args) });
  const lines = (...args: Parameters<typeof createEmbeddedListField>) =>
    doc({ lines: createEmbeddedListField(...args) });
  const matching = (
    fields: EntityDefinition["fields"],
    ...args: Parameters<typeof createEmbeddedListField>
  ) => entityOf("invoice", { ...fields, lines: createEmbeddedListField(...args) }, eur);
  const select = (options: readonly string[]) => createSelectField({ options });
  const withTransitions = (
    fields: EntityDefinition["fields"],
    transitions: EntityDefinition["transitions"],
  ) => entityOf("invoice", fields, { transitions });
  const title = { title: createTextField(PLAIN) };

  test.each<[string, EntityDefinition, string | RegExp]>([
    [
      "money field without defaultCurrency",
      entityOf("invoice", requiredTotal),
      "has money fields but no defaultCurrency",
    ],
    [
      "literal currency code outside the currencies list",
      literalCurrency("EURO"),
      /code: "EURO" \} which is not in the currencies list/,
    ],
    [
      "unknown currency kind",
      literalCurrency("CHF", "literall"),
      /unknown currency kind "literall"/,
    ],
    // hasMoneyField once saw only top-level fields; nested money then rendered as EUR.
    [
      "money only nested in an embedded list, no defaultCurrency",
      entityOf("invoice", {
        lines: createEmbeddedListField({ amount: { type: "money", required: true } }),
      }),
      "has money fields but no defaultCurrency",
    ],
    [
      "unknown defaultCurrency",
      entityOf("invoice", { total: createMoneyField() }, { defaultCurrency: "FAKE" }),
      'defaultCurrency "FAKE" which is not in the currencies list',
    ],
    ["embedded field with empty schema", embedded({} as never), "empty schema"],
    [
      "embedded sub-field with invalid type",
      embedded({ street: { type: "embedded" as never } }),
      'invalid type "embedded"',
    ],
    [
      "embedded sub-field with unknown type",
      embedded({ street: { type: "uuid" as never } }),
      'invalid type "uuid"',
    ],
    [
      "embedded select sub-field with empty options",
      lines({ status: { type: "select", options: [] } }),
      "has empty options",
    ],
    [
      "embedded-list minItems greater than maxItems",
      lines({ accountId: textSchema }, { minItems: 3, maxItems: 1 }),
      "greater than maxItems",
    ],
    [
      "embedded-list required:true with minItems:0",
      lines({ accountId: textSchema }, { required: true, minItems: 0 }),
      "required:true and minItems:0",
    ],
    [
      "derived cell reading an unknown sub-field",
      lines(
        { qty: { type: "number" }, price: { type: "number" }, total: { type: "number" } },
        { derived: { total: { op: "multiply", from: ["qty", "unknownField"] } } },
      ),
      'derived cell "total" reading unknown sub-field "unknownField"',
    ],
    [
      "totals naming a non-numeric sub-field",
      lines({ label: textSchema, amount: { type: "number" } }, { totals: ["label"] }),
      'lists "label" in totals, but it is not a number/money/decimal sub-field',
    ],
    [
      "labelled totals entry with an empty from",
      lines({ amount: { type: "number" } }, { totals: [{ label: "doc.net", from: [] }] }),
      'totals entry "doc.net" with an empty "from"',
    ],
    [
      "labelled totals entry naming an unknown sub-field",
      lines(
        { amount: { type: "number" } },
        { totals: [{ label: "doc.gross", from: ["amount", "vatAmount"] }] },
      ),
      'lists "vatAmount" in totals, but it is not a number/money/decimal sub-field',
    ],
    [
      "totalsMatch on a non-money sub-field",
      matching(requiredTotal, { qty: { type: "number" } }, { totalsMatch: { qty: "total" } }),
      'has a totalsMatch entry for "qty", which is not a money sub-field',
    ],
    [
      "totalsMatch onto a non-money sibling field",
      matching(title, { amount: { type: "money" } }, { totalsMatch: { amount: "title" } }),
      'mapping "amount" to sibling field "title", which is not a money field on entity "invoice"',
    ],
    [
      "totalsMatch onto a missing sibling field",
      matching({}, { amount: { type: "money" } }, { totalsMatch: { amount: "ghostTotal" } }),
      'mapping "amount" to sibling field "ghostTotal", which is not a money field on entity "invoice"',
    ],
    [
      "totalsMatch on a plain (non-list) embedded field",
      entityOf(
        "invoice",
        {
          ...requiredTotal,
          meta: createEmbeddedField(
            { amount: { type: "money" } },
            { totalsMatch: { amount: "total" } },
          ),
        },
        eur,
      ),
      "which is only valid on an embedded LIST field (multiple: true)",
    ],
    [
      "transitions on a non-select field",
      withTransitions(title, { title: { a: ["b"] } }),
      'type is "text" (must be "select")',
    ],
    [
      "transitions to an unknown state",
      withTransitions(
        { status: select(["draft", "sent", "paid"]) },
        { status: { draft: ["sent"], sent: ["paid"], paid: ["unknown_state"] } },
      ),
      '"unknown_state"',
    ],
    [
      "transitions for an unknown field",
      withTransitions(title, { nonExistent: { a: ["b"] } }),
      'unknown field "nonExistent"',
    ],
  ])("rejects %s", (_name, entity, message) => {
    expect(bootingApp(withEntity(entity))).toThrow(message);
  });

  test.each<[string, EntityDefinition, string[]]>([
    ["a literal currency code from the currencies list", literalCurrency("EUR"), []],
    [
      "currency kind 'tenant'",
      entityOf("invoice", { total: { type: "money", currency: { kind: "tenant" } } } as never, eur),
      [],
    ],
    ["a money field with valid defaultCurrency", entityOf("invoice", requiredTotal, eur), []],
    [
      "a custom currency added to app config",
      entityOf("invoice", { total: createMoneyField() }, { defaultCurrency: "BHD" }),
      ["BHD"],
    ],
    [
      "an embedded field with all sub-field types",
      entityOf(
        "doc",
        {
          meta: createEmbeddedField({
            label: { ...textSchema, required: true },
            count: { type: "number" },
            active: { type: "boolean" },
            created: { type: "date" },
            amount: { type: "money" },
            qty: { type: "decimal", scale: 3 },
          }),
        },
        // meta.amount is nested money, so it needs a defaultCurrency like a top-level one.
        eur,
      ),
      [],
    ],
    [
      "a valid totalsMatch entry",
      matching(requiredTotal, { amount: { type: "money" } }, { totalsMatch: { amount: "total" } }),
      [],
    ],
    [
      "transitions matching the select options",
      withTransitions(
        { status: select(["draft", "sent", "paid", "cancelled"]) },
        { status: { draft: ["sent"], sent: ["paid", "cancelled"], paid: [], cancelled: [] } },
      ),
      [],
    ],
  ])("accepts %s", (_name, entity, currencies) => {
    expect(bootingApp(withEntity(entity), { currencies })).not.toThrow();
  });

  test("rejects an unknown literal code on an actionForm screen field too", () => {
    const feature = defineFeature("test", (r) => {
      r.writeHandler(stubWrite("invoice:pay", { schema: { _type: "stub" } as never }));
      r.screen({
        id: "invoice-pay",
        type: "actionForm",
        handler: "test:write:invoice:pay",
        fields: { amount: { type: "money", currency: { kind: "literal", code: "EURO" } } } as never,
        layout: { sections: [{ title: "Pay", fields: ["amount"] }] } as never,
      });
    });
    expect(bootingApp(feature)).toThrow(
      /Screen "invoice-pay" in feature "test", money field "amount"/,
    );
  });

  test("rejects decimal sub-field with invalid scale", () => {
    const withScale = (scale: number) =>
      bootingApp(withEntity(embedded({ qty: { type: "decimal", scale } })));
    for (const scale of [-1, 1.5, 16]) {
      expect(withScale(scale)).toThrow(`invalid scale ${scale}`);
    }
    expect(withScale(3)).not.toThrow();
  });
});

// --- r.requires() ---

const requiring = (featureName: string, features: string[]) =>
  defineFeature(featureName, (r) => {
    r.requires({ features });
  });

describe("r.requires()", () => {
  const config = defineFeature("config", () => {});

  test("feature with satisfied dependency boots fine", () => {
    expect(registryOf(config, requiring("invoicing", ["config"]))).not.toThrow();
  });

  test.each<[string, FeatureDefinition[], RegExp]>([
    [
      "missing dependency",
      [requiring("invoicing", ["config"])],
      /feature "invoicing" requires feature "config" which is not registered/i,
    ],
    [
      "one of multiple requires missing",
      [config, requiring("invoicing", ["config", "files"])],
      /feature "invoicing" requires feature "files" which is not registered/i,
    ],
    ["missing required feature", [requiring("a", ["nonexistent"])], /requires.*nonexistent/i],
  ])("%s fails at boot", (_name, features, message) => {
    expect(registryOf(...features)).toThrow(message);
  });

  test("requires stores dependency names on feature", () => {
    expect(requiring("invoicing", ["config", "files"]).requires).toEqual(["config", "files"]);
  });

  test("optionalRequires stores optional dependency names", () => {
    const feature = defineFeature("invoicing", (r) => {
      r.requires({ features: ["config"] });
      r.optionalRequires({ features: ["tags", "customFields"] });
    });

    expect(feature.requires).toEqual(["config"]);
    expect(feature.optionalRequires).toEqual(["tags", "customFields"]);
  });

  test("missing optionalRequires does not throw in registry", () => {
    const feature = defineFeature("a", (r) => {
      r.optionalRequires({ features: ["nonexistent"] });
    });
    expect(registryOf(feature)).not.toThrow();
  });
});

// --- r.config() ---

const tenantNumber = (write: string) => ({
  type: "number" as const,
  default: 19,
  scope: "tenant" as const,
  access: { write: [write], read: ["all"] },
});
const userBoolean = {
  type: "boolean" as const,
  default: true,
  scope: "user" as const,
  access: { write: ["all"], read: ["all"] },
};
const configured = (featureName: string, keys: Record<string, ReturnType<typeof tenantNumber>>) =>
  defineFeature(featureName, (r) => {
    r.config({ keys });
  });

describe("r.config()", () => {
  test("registers config keys on feature", () => {
    const feature = configured("invoicing", { defaultVat: tenantNumber("Admin") });
    expect(feature.configKeys["defaultVat"]).toMatchObject({ type: "number", scope: "tenant" });
  });

  test("registry stores config keys with feature prefix", () => {
    const feature = defineFeature("invoicing", (r) => {
      r.config({ keys: { defaultVat: tenantNumber("Admin"), showNetPrices: userBoolean } });
    });

    const registry = createRegistry([feature]);
    expect(registry.getConfigKey("invoicing:config:default-vat")?.type).toBe("number");
    expect(registry.getConfigKey("invoicing:config:show-net-prices")?.scope).toBe("user");
    expect(registry.getConfigKey("nonexistent:config:key")).toBeUndefined();
  });

  test("getAllConfigKeys returns all keys across features", () => {
    const notifications = defineFeature("notifications", (r) => {
      r.config({ keys: { push: userBoolean } });
    });
    const invoicing = configured("invoicing", { vat: tenantNumber("Admin") });

    const all = createRegistry([invoicing, notifications]).getAllConfigKeys();
    expect(all.size).toBe(2);
    expect(all.has("invoicing:config:vat")).toBe(true);
    expect(all.has("notifications:config:push")).toBe(true);
  });

  // The feature-name prefix makes cross-feature key clashes impossible, only duplicates of it.
  test("throws on duplicate config key via a duplicate feature", () => {
    const feature = () => configured("a", { key1: tenantNumber("Admin") });
    expect(registryOf(feature(), feature())).toThrow(/duplicate feature/i);
  });

  test("encrypted config key is stored", () => {
    const feature = defineFeature("integration", (r) => {
      r.config({
        keys: {
          apiSecret: {
            type: "text",
            scope: "tenant",
            encrypted: true,
            access: { write: ["SystemAdmin"], read: ["SystemAdmin"] },
          },
        },
      });
    });

    const registry = createRegistry([feature]);
    expect(registry.getConfigKey("integration:config:api-secret")?.encrypted).toBe(true);
  });

  test("returns typed handles with qualified names", () => {
    // Captured inside the setup closure, where the generic resolves to the literal key shape.
    let handles!: {
      readonly defaultVat: { readonly name: string; readonly type: "number" };
      readonly showNetPrices: { readonly name: string; readonly type: "boolean" };
    };
    defineFeature("invoicing", (r) => {
      handles = r.config({
        keys: {
          defaultVat: createTenantConfig("number", { default: 19 }),
          showNetPrices: createUserConfig("boolean", { default: true }),
        },
      });
    });

    expect(handles.defaultVat).toMatchObject({
      name: "invoicing:config:default-vat",
      type: "number",
    });
    expect(handles.showNetPrices).toMatchObject({
      name: "invoicing:config:show-net-prices",
      type: "boolean",
    });
  });

  test("camelCase feature + key are kebab-cased in the handle name", () => {
    let handles!: { readonly monthlyTotalCents: { readonly name: string } };
    defineFeature("billingCore", (r) => {
      handles = r.config({
        keys: { monthlyTotalCents: createSystemConfig("number", { default: 0 }) },
      });
    });
    expect(handles.monthlyTotalCents.name).toBe("billing-core:config:monthly-total-cents");
  });

  test("createApp validates config key roles", () => {
    const feature = configured("invoicing", { vat: tenantNumber("FakeRole") });
    expect(bootingApp(feature)).toThrow(/unknown role.*FakeRole/i);
  });

  test("createApp allows 'all' and 'system' as special roles", () => {
    const feature = configured("invoicing", { vat: tenantNumber("system") });
    expect(bootingApp(feature)).not.toThrow();
  });
});

describe("r.config() single-key overload", () => {
  test("returns a bare handle with the qualified name the multi-key form would produce", () => {
    let viaSingleKey!: { readonly name: string; readonly type: "boolean" };
    let viaMultiKey!: { readonly defaultVat: { readonly name: string; readonly type: "number" } };
    defineFeature("invoicing", (r) => {
      viaSingleKey = r.config({
        keys: { enabled: createTenantConfig("boolean", { default: false }) },
      }).enabled;
    });
    defineFeature("invoicing2", (r) => {
      viaMultiKey = r.config({
        keys: { defaultVat: createTenantConfig("number", { default: 19 }) },
      });
    });

    expect(viaSingleKey.name).toBe("invoicing:config:enabled");
    expect(viaSingleKey.type).toBe("boolean");
    expect(viaMultiKey.defaultVat.name).toBe("invoicing2:config:default-vat");
  });

  test("registers the key on the feature exactly like the multi-key form would", () => {
    const feature = defineFeature("shop", (r) => {
      r.config({ keys: { maxItems: createTenantConfig("number", { default: 10 }) } }).maxItems;
    });
    expect(feature.configKeys["maxItems"]).toMatchObject({ type: "number", scope: "tenant" });
    expect(createRegistry([feature]).getConfigKey("shop:config:max-items")).toBeDefined();
  });

  test("camelCase feature + key are kebab-cased in the handle name", () => {
    let handle!: { readonly name: string };
    defineFeature("billingCore", (r) => {
      handle = r.config({
        keys: { monthlyTotalCents: createSystemConfig("number", { default: 0 }) },
      }).monthlyTotalCents;
    });
    expect(handle.name).toBe("billing-core:config:monthly-total-cents");
  });
});

// --- Relations ---

const bare = (name: string, table: string) => createEntity({ name, table, fields: {} });
const manyToMany = (table: string) => ({
  entity: "user",
  name: "roles",
  type: "manyToMany" as const,
  target: "role",
  through: { table, sourceKey: "userId", targetKey: "roleId" },
});

describe("r.relation()", () => {
  test("registers belongsTo relation", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(textEntity("user", ["departmentId"], "Users"));
      r.entity(textEntity("department", ["name"], "Departments"));
      r.relation({
        entity: "user",
        name: "department",
        type: "belongsTo",
        target: "department",
        foreignKey: "departmentId",
      });
    });

    expect(feature.relations["user"]?.["department"]?.type).toBe("belongsTo");
  });

  test("registers manyToMany relation", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(bare("user", "Users"));
      r.entity(textEntity("role", ["name"], "Roles"));
      r.relation(manyToMany("UserRoles"));
    });

    expect(feature.relations["user"]?.["roles"]).toMatchObject({
      type: "manyToMany",
      through: { table: "UserRoles" },
    });
  });

  test("registers hasMany relation", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(bare("department", "Departments"));
      r.entity(bare("user", "Users"));
      r.relation({
        entity: "department",
        name: "users",
        type: "hasMany",
        target: "user",
        foreignKey: "departmentId",
      });
    });

    expect(feature.relations["department"]?.["users"]?.type).toBe("hasMany");
  });
});

describe("registry relations", () => {
  test("getRelations returns relations within same feature", () => {
    const feature = defineFeature("users", (r) => {
      r.entity(bare("user", "Users"));
      r.entity(textEntity("role", ["name"], "Roles"));
      r.relation(manyToMany("UserRoles"));
    });

    const relations = createRegistry([feature]).getRelations("user");
    expect(relations["roles"]).toMatchObject({ type: "manyToMany", target: "role" });
  });

  test("throws on relation to non-existent entity", () => {
    const setup: Setup = (r) => {
      r.entity(bare("user", "Users"));
      r.relation({
        entity: "user",
        name: "ghost",
        type: "belongsTo",
        target: "nonexistent",
        foreignKey: "ghostId",
      });
    };
    expect(registering(setup)).toThrow(/nonexistent.*does not exist/i);
  });

  test("a second relation with the same name on the same entity wins", () => {
    const feature = defineFeature("a", (r) => {
      r.entity(bare("user", "Users"));
      r.entity(bare("role", "Roles"));
      r.relation(manyToMany("UR1"));
      r.relation(manyToMany("UR2"));
    });

    const relations = createRegistry([feature]).getRelations("user");
    expect(relations["roles"]).toMatchObject({ through: { table: "UR2" } });
  });

  test("getRelations aggregates relations on one entity from two features", () => {
    const core = defineFeature("core", (r) => {
      r.entity(bare("user", "Users"));
      r.entity(bare("role", "Roles"));
      r.relation(manyToMany("UserRoles"));
    });
    const billing = defineFeature("billing", (r) => {
      r.entity(bare("invoice", "Invoices"));
      r.relation({
        entity: "user",
        name: "invoices",
        type: "hasMany",
        target: "invoice",
        foreignKey: "userId",
      });
    });

    const relations = createRegistry([core, billing]).getRelations("user");
    expect(Object.keys(relations).sort()).toEqual(["invoices", "roles"]);
  });
});

// --- Global Search (tenant-based API) ---

describe("global search", () => {
  const tenantId = "00000000-0000-4000-8000-000000000001";

  async function searchIndex(
    searchableFields: string[],
    documents: [string, number, number, Record<string, string>][],
  ) {
    const { createInMemorySearchAdapter } = await import("../../search/index.ts");
    const adapter = createInMemorySearchAdapter();
    await adapter.configure(tenantId, { searchableFields });
    for (const [entityType, entityId, weight, fields] of documents) {
      await adapter.index(tenantId, { entityType, entityId, weight, fields });
    }
    return adapter;
  }

  test("searches across entity types in same tenant, higher weight first", async () => {
    const adapter = await searchIndex(
      ["email", "name", "title"],
      [
        ["user", 1, 10, { email: "marc@test.de", name: "Marc" }],
        ["project", 10, 5, { title: "Marc's Project" }],
      ],
    );

    const results = await adapter.search(tenantId, "marc");
    expect(results).toHaveLength(2);
    expect(results[0]?.entityType).toBe("user");
    expect(results[1]?.entityType).toBe("project");
  });

  test("no filter = all types, filterType = one type", async () => {
    const adapter = await searchIndex(
      ["name"],
      [
        ["user", 1, 1, { name: "Marc" }],
        ["project", 10, 1, { name: "Kumiko" }],
      ],
    );

    const all = await adapter.search(tenantId, "marc");
    expect(all).toHaveLength(1);
    expect(all[0]?.entityType).toBe("user");

    const projects = await adapter.search(tenantId, "kumiko", { filterType: "project" });
    expect(projects).toHaveLength(1);
    expect(projects[0]?.entityType).toBe("project");
  });
});

// --- Boot Validation: dangling references ---

describe("registry boot validation", () => {
  const cancelAndCreate: Setup = (r) => {
    r.entity(bare("order", "Orders"));
    r.writeHandler(stubWrite("order:create", { data: null }));
    r.writeHandler(stubWrite("order:cancel", { data: null }));
  };

  test.each<[string, Setup, RegExp]>([
    [
      "lifecycle hook targeting a non-existent handler",
      (r) => {
        r.hook({ type: "postSave", target: "nonexistent.handler", handler: async () => {} });
      },
      /postSave.*nonexistent.*never fire/i,
    ],
    [
      "job event trigger targeting a non-existent handler",
      (r) => {
        r.job({ name: "myJob", trigger: { on: "ghost-handler" }, handler: async () => {} });
      },
      /my-job.*ghost-handler.*no event/i,
    ],
    [
      // order.created is an entity event; ghost.created names no entity.
      "multi-trigger job with one missing target",
      (r) => {
        r.entity(bare("order", "Orders"));
        r.writeHandler(stubWrite("order:create", { data: null }));
        r.job({
          name: "fanout",
          trigger: { on: ["order.created", "ghost.created"] },
          handler: async () => {},
        });
      },
      /fanout.*ghost.*no event/i,
    ],
    [
      "extension usage referencing a non-existent extension",
      (r) => {
        r.applyExtension({ name: "nonexistent", entity: "user" });
      },
      /nonexistent.*does not exist/i,
    ],
    // TS excludes "both" already; the runtime guard covers config-driven or cast-through paths.
    [
      "job with runIn='both' (lane queue would over-dispatch)",
      (r) => {
        r.job({
          name: "bad",
          trigger: { manual: true },
          runIn: "both" as unknown as "api" | "worker",
          handler: async () => {},
        });
      },
      /runIn "both".*must be pinned to a single lane/i,
    ],
    [
      "MSP runIn with an unknown literal",
      (r) => {
        r.multiStreamProjection({
          name: "msp",
          runIn: "everywhere" as unknown as "api",
          // defineFeature refuses an empty apply-map.
          apply: { "some:event": async () => {} },
        });
      },
      /invalid runIn "everywhere"/i,
    ],
  ])("throws for %s", (_name, setup, message) => {
    expect(registering(setup)).toThrow(message);
  });

  test("multi-trigger: r.job accepts an array of trigger refs", () => {
    const feature = defineFeature("shop", (r) => {
      cancelAndCreate(r);
      r.job({
        name: "fanout",
        trigger: { on: ["order.created", "order.deleted"] },
        handler: async () => {},
      });
    });
    const job = createRegistry([feature]).getJob("shop:job:fanout");
    expect(job).toBeDefined();
    if (job && "on" in job.trigger) {
      expect(job.trigger.on).toEqual(["order.created", "order.deleted"]);
    }
  });

  test("allows valid hook targets", () => {
    const setup: Setup = (r) => {
      r.entity(bare("item", "Items"));
      r.writeHandler(stubWrite("item.create", { data: null }));
      r.hook({ type: "postSave", target: "item.create", handler: async () => {} });
    };
    expect(registering(setup)).not.toThrow();
  });

  test("allows cron and manual job triggers (no handler reference)", () => {
    const setup: Setup = (r) => {
      r.job({ name: "cleanup", trigger: { cron: "0 * * * *" }, handler: async () => {} });
      r.job({ name: "sync", trigger: { manual: true }, handler: async () => {} });
    };
    expect(registering(setup)).not.toThrow();
  });

  test("runIn flows through r.job into the registry", () => {
    const manual = { trigger: { manual: true as const }, handler: async () => {} };
    const feature = defineFeature("test", (r) => {
      r.job({ ...manual, name: "cleanup-api", runIn: "api" });
      r.job({ ...manual, name: "cleanup-worker", runIn: "worker" });
      r.job({ ...manual, name: "cleanup-default" });
    });

    const jobs = createRegistry([feature]).getAllJobs();
    expect(jobs.get("test:job:cleanup-api")?.runIn).toBe("api");
    expect(jobs.get("test:job:cleanup-worker")?.runIn).toBe("worker");
    // Stays undefined here; JobRunner resolves the "worker" default at dispatch time.
    expect(jobs.get("test:job:cleanup-default")?.runIn).toBeUndefined();
  });
});
